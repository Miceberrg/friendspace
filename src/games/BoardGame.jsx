import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Chess } from 'chess.js';
import Avatar from '../components/Avatar';
import ChessBoard from './ChessBoard';
import CheckersBoard from './CheckersBoard';
import { applyMove, START, count } from './checkers.js';
import {
  REASONS, abortGame, answerDraw, checkTime, clocksNow, fetchGame, fmtClock, offerDraw, pname,
  resign, respondChallenge, sendMove, serverNow, serverOffset, timeLabel,
} from '../lib/games';

// Every position of a game, from the start (for replaying finished games).
function positions(game) {
  const moves = game.state?.moves ?? [];
  if (game.kind === 'chess') {
    const ch = new Chess();
    const out = [{ fen: ch.fen(), last: null }];
    for (const m of moves) {
      try { ch.move(m.san); } catch { break; }
      out.push({ fen: ch.fen(), last: { from: m.from, to: m.to } });
    }
    return out;
  }
  let board = START;
  const out = [{ board, last: null }];
  moves.forEach((m, i) => {
    const r = applyMove(board, i % 2, { path: m.path });
    if (!r) return;
    board = r.board;
    out.push({ board, last: { path: m.path, caps: m.caps } });
  });
  return out;
}

// Re-render a few times a second while a clock is running.
function useTicker(on) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return undefined;
    const t = setInterval(() => set((n) => n + 1), 200);
    return () => clearInterval(t);
  }, [on]);
}

function PlayerBar({ player, side, clock, active, diff }) {
  const p = player?.profile;
  return (
    <div className={`gp-bar${active ? ' active' : ''}`}>
      {p ? <Link to={`/u/${p.username}`}><Avatar profile={p} size={34} /></Link> : <Avatar size={34} />}
      <span className="gp-name">
        <strong>{pname(p)}</strong>
        <span className="muted small">{side}
          {diff != null && <b className={diff >= 0 ? 'up' : 'down'}> {diff >= 0 ? '+' : ''}{diff}</b>}
        </span>
      </span>
      {clock != null && <span className={`gp-clock${active ? ' on' : ''}${clock < 20000 ? ' low' : ''}`}>{fmtClock(clock)}</span>}
    </div>
  );
}

export function resultText(game, mySeat) {
  if (game.status === 'declined') return 'Challenge declined';
  if (game.status === 'cancelled') return game.end_reason === 'aborted' ? 'Game aborted' : game.end_reason === 'ended by host' ? 'Game ended by the host' : game.end_reason === 'decided by organiser' ? 'Match decided by the tournament organiser' : game.end_reason === 'tournament cancelled' ? 'Tournament cancelled' : 'Challenge cancelled';
  if (game.status !== 'finished') return '';
  const why = REASONS[game.end_reason] ?? game.end_reason ?? '';
  if (game.result === '1/2') return `Draw${why ? ` — ${why}` : ''}`;
  const winSeat = game.result === '1-0' ? 0 : 1;
  const winner = game.players.find((p) => p.seat === winSeat);
  if (mySeat === winSeat) return `You won ${why} 🎉`;
  if (mySeat === 1 - winSeat) return `You lost ${why}`;
  return `${pname(winner?.profile)} won ${why}`;
}

export default function BoardGame({ game, setGame, me }) {
  const mine = game.players.find((p) => p.user_id === me.id);
  const mySeat = mine?.seat ?? null;
  const live = game.status === 'active';
  const timed = !!game.clocks;
  useTicker(live && timed);
  useEffect(() => { serverOffset(); }, []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [view, setView] = useState(null); // replay index (null = latest)

  const all = useMemo(() => positions(game), [game]);
  const shown = view == null ? all[all.length - 1] : all[Math.min(view, all.length - 1)];
  const sideNames = game.kind === 'chess' ? ['White', 'Black'] : ['Dark', 'Light'];
  // My pieces at the bottom. Watchers see the first player at the bottom.
  const bottomSeat = mySeat ?? (game.kind === 'chess' ? 0 : 1);
  const flip = game.kind === 'chess' ? bottomSeat === 1 : bottomSeat === 0;
  const clocks = timed ? clocksNow(game) : null;

  // When someone's clock runs out, ask the server to end the game.
  const flagged = useRef(false);
  useEffect(() => {
    if (!live || !clocks || game.ply < 2 || flagged.current) return;
    if (clocks[game.turn] <= 0) {
      flagged.current = true;
      checkTime(game.id).then(() => fetchGame(game.id).then(setGame)).catch(() => {}).finally(() => { flagged.current = false; });
    }
  });

  const act = async (fn) => {
    setErr('');
    setBusy(true);
    try {
      await fn();
      setGame(await fetchGame(game.id));
    } catch (e) {
      setErr(e.message);
      fetchGame(game.id).then(setGame).catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const canMove = live && mySeat === game.turn && view == null && !busy;
  // Show my move straight away; the server checks it and the real game replaces this.
  const onMove = (move) => {
    const sent = game;
    try {
      let state;
      if (game.kind === 'chess') {
        const ch = new Chess(game.state.fen);
        const m = ch.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' });
        state = { ...game.state, fen: ch.fen(), moves: [...(game.state.moves ?? []), { san: m.san, from: m.from, to: m.to }] };
      } else {
        const r = applyMove(game.state.board, mySeat, move);
        if (!r) return;
        state = { ...game.state, board: r.board, moves: [...(game.state.moves ?? []), { n: '…', path: r.move.path, caps: r.move.caps }] };
      }
      setGame({ ...game, state, ply: game.ply + 1, turn: 1 - mySeat, turn_started_at: new Date(serverNow()).toISOString() });
    } catch {
      return;
    }
    act(() => sendMove(sent, move));
  };

  const top = game.players.find((p) => p.seat === 1 - bottomSeat);
  const bottom = game.players.find((p) => p.seat === bottomSeat);
  const diff = (p) => p?.points ?? null;
  const turnOf = (p) => live && p?.seat === game.turn;
  const caught = game.kind === 'checkers' && shown.board ? count(shown.board) : null;

  const moves = game.state?.moves ?? [];
  const result = resultText(game, mySeat);
  const drawOffered = live && game.draw_offer_by;

  return (
    <div className="board-game">
      <div className="gp-meta muted small">
        {game.kind === 'chess' ? '♞ Chess' : '⛀ Checkers'} · {timeLabel(game)}{!game.rated && ' · casual'}{game.tournament_id && <> · <Link to={`/games/t/${game.tournament_id}`}>🏆 tournament</Link></>}
        {caught && ` · ${caught[0]} dark / ${caught[1]} light pieces`}
      </div>

      {game.status === 'invited' && (
        <div className="card gp-invite">
          {game.created_by === me.id ? (
            <>
              <p>Waiting for {pname(top?.profile ?? bottom?.profile)} to accept…</p>
              <button className="btn" disabled={busy} onClick={() => act(() => respondChallenge(game.id, false))}>Cancel challenge</button>
            </>
          ) : mySeat != null ? (
            <>
              <p><strong>{pname(game.players.find((p) => p.user_id === game.created_by)?.profile)}</strong> challenged you
                ({timeLabel(game)}, you play {sideNames[mySeat]}).</p>
              <div className="row-buttons">
                <button className="btn primary" disabled={busy} onClick={() => act(() => respondChallenge(game.id, true))}>Accept</button>
                <button className="btn" disabled={busy} onClick={() => act(() => respondChallenge(game.id, false))}>Decline</button>
              </div>
            </>
          ) : <p>Waiting for the challenge to be accepted…</p>}
        </div>
      )}

      <PlayerBar player={top} side={sideNames[top?.seat ?? 1]} clock={clocks?.[top?.seat]} active={turnOf(top)} diff={diff(top)} />
      {game.kind === 'chess'
        ? <ChessBoard fen={shown.fen} flip={flip} canMove={canMove ? (mySeat === 0 ? 'w' : 'b') : null} lastMove={shown.last} onMove={onMove} />
        : <CheckersBoard board={shown.board} flip={flip} canMove={canMove ? mySeat : null} lastMove={shown.last} onMove={onMove} />}
      <PlayerBar player={bottom} side={sideNames[bottom?.seat ?? 0]} clock={clocks?.[bottom?.seat]} active={turnOf(bottom)} diff={diff(bottom)} />

      {live && (
        <p className="gp-status center">
          {mySeat == null ? `${pname(game.players.find((p) => p.seat === game.turn)?.profile)} to move`
            : mySeat === game.turn ? <strong>Your move</strong> : 'Waiting for their move…'}
          {live && timed && game.ply < 2 && <span className="muted small"> · clocks start after the first two moves</span>}
        </p>
      )}
      {result && <p className="gp-result center">{result}</p>}
      {err && <p className="error center small">{err}</p>}

      {drawOffered && mySeat != null && (
        <div className="alert gp-draw">
          {game.draw_offer_by === me.id ? 'You offered a draw.' : (
            <>
              <span>Draw offered.</span>
              <button className="btn small primary" disabled={busy} onClick={() => act(() => answerDraw(game.id, true))}>Accept draw</button>
              <button className="btn small" disabled={busy} onClick={() => act(() => answerDraw(game.id, false))}>No</button>
            </>
          )}
        </div>
      )}

      {live && mySeat != null && (
        <div className="row-buttons gp-actions">
          {game.ply < 2 && !game.tournament_id ? (
            <button className="btn small" disabled={busy} onClick={() => act(() => abortGame(game.id))}>Abort</button>
          ) : (
            <>
              {!drawOffered && <button className="btn small" disabled={busy} onClick={() => act(() => offerDraw(game.id))}>½ Offer draw</button>}
              <button className="btn small danger" disabled={busy}
                onClick={() => window.confirm('Resign this game?') && act(() => resign(game.id))}>🏳 Resign</button>
            </>
          )}
        </div>
      )}

      {moves.length > 0 && (
        <div className="gp-moves">
          {!live && (
            <div className="gp-replay">
              <button className="btn small" onClick={() => setView(0)} aria-label="Start">⏮</button>
              <button className="btn small" onClick={() => setView(Math.max(0, (view ?? all.length - 1) - 1))} aria-label="Back">◀</button>
              <span className="muted small">{view ?? all.length - 1} / {all.length - 1}</span>
              <button className="btn small" onClick={() => setView(Math.min(all.length - 1, (view ?? all.length - 1) + 1))} aria-label="Forward">▶</button>
              <button className="btn small" onClick={() => setView(null)} aria-label="End">⏭</button>
            </div>
          )}
          <ol className="move-list">
            {moves.map((m, i) => (i % 2 === 0 ? (
              <li key={i}>
                <button type="button" className={(view ?? all.length - 1) === i + 1 ? 'on' : ''} onClick={() => !live && setView(i + 1)}>{m.san ?? m.n}</button>
                {moves[i + 1] && (
                  <button type="button" className={(view ?? all.length - 1) === i + 2 ? 'on' : ''} onClick={() => !live && setView(i + 2)}>{moves[i + 1].san ?? moves[i + 1].n}</button>
                )}
              </li>
            ) : null))}
          </ol>
        </div>
      )}
    </div>
  );
}
