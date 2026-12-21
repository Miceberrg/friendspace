// Checkers (English draughts, 8x8) rules. Used by the app AND by the "games" Edge Function
// (copied next to it when deploying — keep the two identical, see CLAUDE.md).
//
// The board is a 32-character string: one character per dark square, top-left to bottom-right.
//   'b' = black man, 'B' = black king (black = seat 0, moves first, starts at the top, moves down)
//   'w' = white man, 'W' = white king (white = seat 1, starts at the bottom, moves up)
//   '.' = empty
// A move is { path: [from, to, ...], caps: [captured squares] } (square numbers 0–31).
// Rules: men move/capture diagonally forward; kings one square in any diagonal direction;
// capturing is compulsory and a capture must be continued while possible; a man that reaches the
// far row becomes a king and the move ends there. No legal move = lost. 80 plies with no capture
// and no man moved = draw.

export const START = 'bbbbbbbbbbbb........wwwwwwwwwwww';

export const rc = (i) => {
  const r = Math.floor(i / 4);
  return [r, (i % 4) * 2 + (r % 2 === 0 ? 1 : 0)];
};
export const idx = (r, c) => {
  if (r < 0 || r > 7 || c < 0 || c > 7) return -1;
  if ((r + c) % 2 === 0) return -1; // light square
  return r * 4 + Math.floor(c / 2);
};

const colorOf = (p) => (p === 'b' || p === 'B' ? 0 : p === 'w' || p === 'W' ? 1 : -1);
const isKing = (p) => p === 'B' || p === 'W';
const dirsFor = (p) => {
  if (isKing(p)) return [[1, -1], [1, 1], [-1, -1], [-1, 1]];
  return colorOf(p) === 0 ? [[1, -1], [1, 1]] : [[-1, -1], [-1, 1]];
};
const lastRow = (seat) => (seat === 0 ? 7 : 0);

function jumpsFrom(board, start, piece) {
  const seat = colorOf(piece);
  const out = [];
  const walk = (at, path, caps, b) => {
    const [r, c] = rc(at);
    let extended = false;
    for (const [dr, dc] of dirsFor(piece)) {
      const mid = idx(r + dr, c + dc);
      const land = idx(r + 2 * dr, c + 2 * dc);
      if (mid < 0 || land < 0) continue;
      if (colorOf(b[mid]) !== 1 - seat || caps.includes(mid) || b[land] !== '.') continue;
      extended = true;
      const nb = b.slice();
      nb[at] = '.';
      nb[land] = piece;
      // A man that reaches the far row is crowned and must stop.
      if (!isKing(piece) && rc(land)[0] === lastRow(seat)) out.push({ path: [...path, land], caps: [...caps, mid] });
      else walk(land, [...path, land], [...caps, mid], nb);
    }
    if (!extended && caps.length) out.push({ path, caps });
  };
  const b = board.split('');
  walk(start, [start], [], b);
  return out;
}

export function legalMoves(board, seat) {
  const caps = [];
  const steps = [];
  for (let i = 0; i < 32; i++) {
    const p = board[i];
    if (colorOf(p) !== seat) continue;
    caps.push(...jumpsFrom(board, i, p));
    if (caps.length) continue;
    const [r, c] = rc(i);
    for (const [dr, dc] of dirsFor(p)) {
      const to = idx(r + dr, c + dc);
      if (to >= 0 && board[to] === '.') steps.push({ path: [i, to], caps: [] });
    }
  }
  return caps.length ? caps : steps;
}

// Applies a move; returns { board, quietReset } or null when the move isn't legal.
export function applyMove(board, seat, move) {
  const legal = legalMoves(board, seat).find((m) =>
    m.path.length === move.path?.length && m.path.every((v, i) => v === move.path[i]));
  if (!legal) return null;
  const b = board.split('');
  const from = legal.path[0];
  const to = legal.path[legal.path.length - 1];
  let piece = b[from];
  const wasMan = !isKing(piece);
  b[from] = '.';
  for (const c of legal.caps) b[c] = '.';
  if (wasMan && rc(to)[0] === lastRow(seat)) piece = piece.toUpperCase();
  b[to] = piece;
  return { board: b.join(''), move: legal, quietReset: wasMan || legal.caps.length > 0 };
}

export function notation(move) {
  return move.path.map((s) => s + 1).join(move.caps.length ? 'x' : '-');
}

export function count(board) {
  let b = 0, w = 0;
  for (const p of board) { if (colorOf(p) === 0) b++; else if (colorOf(p) === 1) w++; }
  return [b, w];
}
