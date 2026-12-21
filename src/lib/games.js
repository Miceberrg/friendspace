import { useEffect, useState } from 'react';
import { supabase, callFunction } from './supabase';
import { roomId } from './rooms';

// Games: chess + checkers (1-on-1, live with a clock or slow without one), Impostor (game rooms).
// Moves go through the "games" Edge Function; everything else is an RPC (migration 012).

export const GAME_NAMES = { chess: 'Chess', checkers: 'Checkers', impostor: 'Impostor' };
export const GAME_ICONS = { chess: '♞', checkers: '⛀', impostor: '🕵️' };

// Time controls: [label, minutes per player, seconds added per move]. null = no clock.
export const TIME_CONTROLS = [
  { id: '3+2', label: '3 min +2s', ms: 180000, inc: 2000, group: 'Blitz' },
  { id: '5+0', label: '5 min', ms: 300000, inc: 0, group: 'Blitz' },
  { id: '10+0', label: '10 min', ms: 600000, inc: 0, group: 'Rapid' },
  { id: '15+10', label: '15 min +10s', ms: 900000, inc: 10000, group: 'Rapid' },
  { id: '30+0', label: '30 min', ms: 1800000, inc: 0, group: 'Classical' },
  { id: 'slow', label: 'No clock', ms: null, inc: 0, group: 'Slow — move any time' },
];
export const timeLabel = (g) => {
  if (!g?.clock_ms) return 'No clock';
  const m = Math.round(g.clock_ms / 60000);
  return g.increment_ms ? `${m} min +${g.increment_ms / 1000}s` : `${m} min`;
};

const PLAYER_SELECT = 'user_id, seat, rating_before, rating_after, profile:profiles(id, username, display_name, avatar_path)';
export const GAME_SELECT = `*, players:game_players(${PLAYER_SELECT})`;

const sortPlayers = (g) => (g ? { ...g, players: [...(g.players ?? [])].sort((a, b) => a.seat - b.seat) } : g);

export async function fetchGame(id) {
  const { data, error } = await supabase.from('games').select(GAME_SELECT).eq('id', id).maybeSingle();
  if (error) throw error;
  return sortPlayers(data);
}

// Keeps one game up to date live (moves, clocks, results).
export function useGame(id) {
  const [game, setGame] = useState(undefined); // undefined = loading, null = not found
  useEffect(() => {
    if (!id) return undefined;
    let alive = true;
    const load = () => fetchGame(id).then((g) => alive && setGame(g)).catch(() => alive && setGame(null));
    load();
    const ch = supabase.channel(`game:${id}`)
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'games', filter: `id=eq.${id}` }, ({ new: row }) => {
        setGame((cur) => (cur && row.updated_at >= cur.updated_at ? { ...cur, ...row } : cur));
        // Ratings are written to game_players when a game ends.
        if (row.status === 'finished') load();
      })
      .subscribe();
    // Phones pause background tabs: catch up when the app comes back.
    const onVisible = () => !document.hidden && load();
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; supabase.removeChannel(ch); document.removeEventListener('visibilitychange', onVisible); };
  }, [id]);
  return [game, setGame];
}

// Difference between the server's clock and this device's, so game clocks agree.
let offset = 0;
let offsetLoaded = null;
export function serverOffset() {
  if (!offsetLoaded) {
    const t0 = Date.now();
    offsetLoaded = supabase.rpc('server_now').then(({ data }) => {
      if (data) offset = new Date(data).getTime() - (t0 + Date.now()) / 2;
    });
  }
  return offset;
}
export const serverNow = () => Date.now() + offset;

// Time left (ms) for each seat right now.
export function clocksNow(g) {
  if (!g?.clocks) return null;
  const c = [...g.clocks];
  if (g.status === 'active' && g.ply >= 2 && g.turn_started_at) {
    c[g.turn] = Math.max(0, c[g.turn] - (serverNow() - new Date(g.turn_started_at).getTime()));
  }
  return c;
}
export function fmtClock(ms) {
  if (ms == null) return '';
  const s = Math.ceil(ms / 1000);
  if (ms < 10000) return `0:${(ms / 1000).toFixed(1).padStart(4, '0')}`;
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const rpc = async (name, args) => {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
};

export const sendMove = (game, move) => callFunction('games', { action: 'move', game_id: game.id, ply: game.ply, move });
export const createChallenge = ({ kind, opponent, clock, color, rated = true }) =>
  rpc('create_challenge', {
    p_kind: kind, p_opponent: opponent, p_clock_ms: clock.ms, p_increment_ms: clock.inc,
    p_color: color, p_room: roomId(), p_rated: rated,
  });
export const respondChallenge = (id, accept) => rpc('respond_challenge', { p_game: id, p_accept: accept });
export const resign = (id) => rpc('game_resign', { p_game: id });
export const abortGame = (id) => rpc('game_abort', { p_game: id });
export const offerDraw = (id) => rpc('game_offer_draw', { p_game: id });
export const answerDraw = (id, accept) => rpc('game_answer_draw', { p_game: id, p_accept: accept });
export const checkTime = (id) => rpc('game_check_time', { p_game: id });

export const createGameRoom = (name) => rpc('create_game_room', { p_name: name, p_room: roomId() });
export const gameRoomForChat = (convId) => rpc('game_room_for_chat', { p_conv: convId });
export const joinGameRoom = (id) => rpc('join_game_room', { p_gr: id });
export const leaveGameRoom = (id) => rpc('leave_game_room', { p_gr: id });
export const gameRoomMembers = (id) => rpc('game_room_members', { p_gr: id });
export const startRoomGame = (gr, { kind, players, clock, category }) =>
  rpc('game_room_start', {
    p_gr: gr, p_kind: kind, p_players: players, p_clock_ms: clock?.ms ?? null,
    p_increment_ms: clock?.inc ?? 0, p_category: category || null,
  });
export const endRoomGame = (gr) => rpc('game_room_end_game', { p_gr: gr });
export const impostorCategories = () => rpc('impostor_categories', {});
export const impostorClue = (g, text) => rpc('impostor_clue', { p_game: g, p_text: text });
export const impostorVote = (g, target) => rpc('impostor_vote', { p_game: g, p_target: target });
export const impostorGuess = (g, word) => rpc('impostor_guess', { p_game: g, p_word: word });
export const impostorSkip = (g) => rpc('impostor_host_skip', { p_game: g });
export const leaderboard = (kind) => rpc('game_leaderboard', { p_kind: kind, p_room: roomId() });

// My challenges + games in progress (this room or any room I'm a player in).
export async function myGames(userId) {
  const { data: mine, error } = await supabase.from('game_players').select('game_id').eq('user_id', userId);
  if (error) throw error;
  const ids = (mine ?? []).map((r) => r.game_id);
  if (!ids.length) return [];
  const { data } = await supabase.from('games').select(GAME_SELECT).in('id', ids.slice(-300))
    .in('status', ['invited', 'active']).neq('kind', 'impostor').order('updated_at', { ascending: false });
  return (data ?? []).map(sortPlayers);
}

// Finished games of one person (for history on profiles).
export async function gameHistory(userId, limit = 50) {
  const { data: mine } = await supabase.from('game_players').select('game_id').eq('user_id', userId);
  const ids = (mine ?? []).map((r) => r.game_id);
  if (!ids.length) return [];
  const { data } = await supabase.from('games').select(GAME_SELECT).in('id', ids.slice(-500))
    .eq('status', 'finished').order('finished_at', { ascending: false }).limit(limit);
  return (data ?? []).map(sortPlayers);
}

export async function openGameRooms() {
  const since = new Date(Date.now() - 24 * 3600e3).toISOString();
  const { data } = await supabase.from('game_rooms').select('id, name, host_id, current_game_id, last_active_at, game:games!game_rooms_current_game(kind, status)')
    .eq('room_id', roomId()).gt('last_active_at', since).order('last_active_at', { ascending: false });
  return data ?? [];
}

// From one player's point of view: 'win' | 'loss' | 'draw' (chess/checkers) or impostor results.
export function outcomeFor(g, userId) {
  if (g.status !== 'finished') return null;
  if (g.kind === 'impostor') {
    const imp = g.state?.impostor === userId;
    return (g.result === 'impostor') === imp ? 'win' : 'loss';
  }
  if (g.result === '1/2') return 'draw';
  const seat = g.players.find((p) => p.user_id === userId)?.seat;
  if (seat == null) return null;
  return (g.result === '1-0') === (seat === 0) ? 'win' : 'loss';
}

export const REASONS = {
  checkmate: 'by checkmate', resign: 'by resignation', time: 'on time', stalemate: 'stalemate',
  'insufficient material': 'insufficient material', repetition: 'by repetition', '50-move rule': '50-move rule',
  agreement: 'by agreement', 'no moves left': 'no moves left', '40 moves without progress': '40 moves without progress',
};

export const pname = (p) => p?.display_name || p?.username || 'Someone';
