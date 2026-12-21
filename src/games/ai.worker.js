// The computer player. Runs in a Web Worker so thinking never freezes the screen.
// in:  { kind: 'chess', fen, level }  or  { kind: 'checkers', board, seat, level }   (level 1–3)
// out: { move }   chess: { from, to, promotion }   checkers: { path }
import { Chess } from 'chess.js';
import { applyMove, legalMoves } from './checkers.js';

// ---------- chess ----------
const VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
// Small bonus for central squares / pushed pawns (from white's side; mirrored for black).
const CENTER = [0, 1, 2, 3, 3, 2, 1, 0];
function evalChess(ch) {
  let s = 0;
  const b = ch.board();
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const p = b[r][f];
      if (!p) continue;
      let v = VAL[p.type];
      if (p.type === 'n' || p.type === 'b') v += (CENTER[r] + CENTER[f]) * 4;
      if (p.type === 'p') v += (p.color === 'w' ? 6 - r : r - 1) * 6 + (f > 1 && f < 6 ? 6 : 0);
      if (p.type === 'q') v += (CENTER[r] + CENTER[f]) * 1;
      s += p.color === 'w' ? v : -v;
    }
  }
  return ch.turn() === 'w' ? s : -s;
}
function orderChess(moves) {
  return moves.sort((a, b) => (b.captured ? VAL[b.captured] * 10 - VAL[b.piece] : 0) - (a.captured ? VAL[a.captured] * 10 - VAL[a.piece] : 0));
}
let deadline = Infinity;
const TIMEOUT = {};
function negamaxChess(ch, depth, alpha, beta) {
  if (Date.now() > deadline) throw TIMEOUT;
  if (ch.isCheckmate()) return -100000 - depth;
  if (ch.isDraw() || ch.isStalemate()) return 0;
  if (depth === 0) return evalChess(ch);
  let best = -Infinity;
  for (const m of orderChess(ch.moves({ verbose: true }))) {
    ch.move(m);
    const v = -negamaxChess(ch, depth - 1, -beta, -alpha);
    ch.undo();
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}
function searchChess(ch, depth, noise) {
  let best = null;
  let bestV = -Infinity;
  for (const m of orderChess(ch.moves({ verbose: true }))) {
    ch.move(m);
    try {
      const v = -negamaxChess(ch, depth - 1, -Infinity, Infinity) + Math.random() * noise;
      if (v > bestV) { bestV = v; best = m; }
    } finally {
      ch.undo();
    }
  }
  return best;
}
function chessMove(fen, level) {
  const ch = new Chess(fen);
  const noise = level === 1 ? 120 : level === 2 ? 25 : 0;
  deadline = Infinity;
  let best = searchChess(ch, level === 1 ? 1 : 2, noise);
  if (level >= 3) {
    // Look one move deeper, but give up after 2.5 s and keep the 2-move answer (phones are slower).
    deadline = Date.now() + 2500;
    try { best = searchChess(ch, 3, 0) ?? best; } catch (e) { if (e !== TIMEOUT) throw e; }
    deadline = Infinity;
  }
  return best && { from: best.from, to: best.to, promotion: best.promotion };
}

// ---------- checkers ----------
function evalCheckers(board, seat) {
  let s = 0;
  for (let i = 0; i < 32; i++) {
    const p = board[i];
    if (p === '.') continue;
    const row = Math.floor(i / 4);
    const mine = (p.toLowerCase() === 'b') === (seat === 0);
    const v = p === 'B' || p === 'W' ? 170 : 100 + (p === 'b' ? row : 7 - row) * 4;
    s += mine ? v : -v;
  }
  return s;
}
function negamaxCheckers(board, seat, depth, alpha, beta) {
  const moves = legalMoves(board, seat);
  if (!moves.length) return -100000 - depth;
  if (depth === 0) return evalCheckers(board, seat);
  let best = -Infinity;
  for (const m of moves) {
    const v = -negamaxCheckers(applyMove(board, seat, m).board, 1 - seat, depth - 1, -beta, -alpha);
    if (v > best) best = v;
    if (v > alpha) alpha = v;
    if (alpha >= beta) break;
  }
  return best;
}
function checkersMove(board, seat, level) {
  const depth = level >= 3 ? 7 : level === 2 ? 4 : 2;
  const noise = level === 1 ? 80 : level === 2 ? 15 : 0;
  let best = null;
  let bestV = -Infinity;
  for (const m of legalMoves(board, seat)) {
    const v = -negamaxCheckers(applyMove(board, seat, m).board, 1 - seat, depth - 1, -Infinity, Infinity) + Math.random() * noise;
    if (v > bestV) { bestV = v; best = m; }
  }
  return best && { path: best.path };
}

self.onmessage = (e) => {
  const d = e.data;
  const move = d.kind === 'chess' ? chessMove(d.fen, d.level) : checkersMove(d.board, d.seat, d.level);
  self.postMessage({ move });
};
