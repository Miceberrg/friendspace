// Edge Function: games
// Checks and saves chess / checkers moves so nobody can make an illegal move or move out of turn.
//   { action: "move", game_id, ply, move }
//     chess:    move = { from: "e2", to: "e4", promotion?: "q" }
//     checkers: move = { path: [from, to, ...] }   (squares 0–31, see checkers.js)
//   ply = how many moves the caller has seen (stops two moves landing at once).
// Everything else (challenges, resign, draws, game rooms, impostor) is database RPCs (migration 012).
// checkers.js is a copy of src/games/checkers.js — keep them identical.
import { createClient } from "npm:@supabase/supabase-js@2";
import { Chess } from "npm:chess.js@1.4.0";
import * as Checkers from "./checkers.js";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: userData, error: userErr } = await db.auth.getUser(token);
  if (userErr || !userData?.user) return reply(401, { error: "Please log in again" });
  const me = userData.user.id;

  const body = await req.json().catch(() => ({}));
  if (body.action !== "move") return reply(400, { error: "Unknown action" });

  const { data: g } = await db.from("games").select("*").eq("id", body.game_id).maybeSingle();
  if (!g) return reply(404, { error: "Game not found" });
  if (g.status !== "active" || !["chess", "checkers"].includes(g.kind)) return reply(400, { error: "This game is over" });
  if (body.ply !== g.ply) return reply(409, { error: "The board changed — try again" });
  const { data: players } = await db.from("game_players").select("user_id, seat").eq("game_id", g.id);
  const mySeat = players?.find((p) => p.user_id === me)?.seat;
  if (mySeat === undefined) return reply(403, { error: "You're watching this game" });
  if (mySeat !== g.turn) return reply(400, { error: "Not your turn" });
  const other = players!.find((p) => p.seat !== mySeat)!.user_id;

  // ----- clock (only counts once both players have made their first move) -----
  const now = Date.now();
  let clocks: number[] | null = g.clocks ? [...g.clocks] : null;
  if (clocks && g.ply >= 2 && g.turn_started_at) {
    const left = clocks[mySeat] - (now - new Date(g.turn_started_at).getTime());
    if (left <= 0) {
      await db.rpc("_finish_game", { p_game: g.id, p_result: mySeat === 0 ? "0-1" : "1-0", p_winner: other, p_reason: "time" });
      return reply(400, { error: "Your time ran out" });
    }
    clocks[mySeat] = Math.min(left + g.increment_ms, 2147483647);
  }

  // ----- the move -----
  let state = g.state;
  let over: { result: string; winner: string | null; reason: string } | null = null;
  if (g.kind === "chess") {
    // Replay the game so far (needed to spot threefold repetition).
    const chess = new Chess();
    try {
      for (const m of state.moves ?? []) chess.move(m.san);
    } catch {
      chess.load(state.fen);
    }
    let mv;
    try {
      mv = chess.move({ from: String(body.move?.from), to: String(body.move?.to), promotion: body.move?.promotion || "q" });
    } catch {
      return reply(400, { error: "That move isn't allowed" });
    }
    state = { fen: chess.fen(), moves: [...(state.moves ?? []), { san: mv.san, from: mv.from, to: mv.to }] };
    if (chess.isCheckmate()) over = { result: mySeat === 0 ? "1-0" : "0-1", winner: me, reason: "checkmate" };
    else if (chess.isStalemate()) over = { result: "1/2", winner: null, reason: "stalemate" };
    else if (chess.isInsufficientMaterial()) over = { result: "1/2", winner: null, reason: "insufficient material" };
    else if (chess.isThreefoldRepetition()) over = { result: "1/2", winner: null, reason: "repetition" };
    else if (chess.isDraw()) over = { result: "1/2", winner: null, reason: "50-move rule" };
  } else {
    const res = Checkers.applyMove(state.board, mySeat, body.move ?? {});
    if (!res) return reply(400, { error: "That move isn't allowed" });
    const quiet = res.quietReset ? 0 : (state.quiet ?? 0) + 1;
    state = {
      board: res.board, quiet,
      moves: [...(state.moves ?? []), { n: Checkers.notation(res.move), path: res.move.path, caps: res.move.caps }],
    };
    if (Checkers.legalMoves(res.board, 1 - mySeat).length === 0) {
      over = { result: mySeat === 0 ? "1-0" : "0-1", winner: me, reason: "no moves left" };
    } else if (quiet >= 80) {
      over = { result: "1/2", winner: null, reason: "40 moves without progress" };
    }
  }

  const { data: saved, error } = await db.from("games").update({
    state, ply: g.ply + 1, turn: 1 - mySeat, clocks, turn_started_at: new Date(now).toISOString(),
    updated_at: new Date(now).toISOString(),
    // A draw offer lapses once the player it was made to moves.
    draw_offer_by: g.draw_offer_by && g.draw_offer_by !== me ? null : g.draw_offer_by,
  }).eq("id", g.id).eq("ply", g.ply).eq("status", "active").select("id");
  if (error) return reply(500, { error: error.message });
  if (!saved?.length) return reply(409, { error: "The board changed — try again" });

  if (over) {
    await db.rpc("_finish_game", { p_game: g.id, p_result: over.result, p_winner: over.winner, p_reason: over.reason });
  } else if (!g.clock_ms) {
    // Slow game: tell the other player it's their move.
    await db.rpc("_notify_game", { p_user: other, p_actor: me, p_kind: "game_turn", p_game: g.id, p_snippet: g.kind });
  }
  return reply(200, { ok: true, over });
});
