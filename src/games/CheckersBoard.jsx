import { useMemo, useState } from 'react';
import { legalMoves, rc } from './checkers.js';

// Checkers board. Tap a piece, then where it goes. For double jumps tap each landing square
// in turn (the move is sent once the jump can't continue). Captures are compulsory, so when one
// is possible only the pieces that can capture light up.
//   board     32-char string (see checkers.js)   seat  0 = black (top), 1 = white (bottom)
//   flip      true = black at the bottom          canMove  seat that may move now, or null
//   lastMove  { path, caps }                      onMove   ({ path }) => void

export default function CheckersBoard({ board, flip = false, canMove = null, lastMove = null, onMove }) {
  const [partial, setPartial] = useState([]);
  const [lastBoard, setLastBoard] = useState(board);
  if (lastBoard !== board) { setLastBoard(board); setPartial([]); }

  const moves = useMemo(() => (canMove == null ? [] : legalMoves(board, canMove)), [board, canMove]);
  const candidates = moves.filter((m) => partial.every((v, i) => m.path[i] === v));
  const movable = new Set(moves.map((m) => m.path[0]));
  const targets = new Set(partial.length ? candidates.map((m) => m.path[partial.length]).filter((v) => v != null) : []);
  const passed = new Set(partial);

  const tap = (i) => {
    if (canMove == null) return;
    if (partial.length && targets.has(i)) {
      const next = [...partial, i];
      const done = candidates.find((m) => m.path.length === next.length && m.path.every((v, k) => v === next[k]));
      if (done) { onMove?.({ path: done.path }); setPartial([]); } else setPartial(next);
      return;
    }
    setPartial(movable.has(i) && partial[0] !== i ? [i] : []);
  };

  const cells = [];
  for (let vr = 0; vr < 8; vr++) {
    for (let vc = 0; vc < 8; vc++) {
      const r = flip ? 7 - vr : vr;
      const c = flip ? 7 - vc : vc;
      const dark = (r + c) % 2 === 1;
      if (!dark) { cells.push(<div key={`${vr}-${vc}`} className="sq light" />); continue; }
      const i = r * 4 + Math.floor(c / 2);
      const p = board[i];
      const cls = ['sq', 'dark',
        partial[0] === i && 'sel', passed.has(i) && partial[0] !== i && 'hop',
        lastMove?.path?.includes(i) && 'last', targets.has(i) && 'dot',
        !partial.length && movable.has(i) && 'can'].filter(Boolean).join(' ');
      cells.push(
        <button key={i} type="button" className={cls} onClick={() => tap(i)} aria-label={`square ${i + 1}`}>
          {p !== '.' && (
            <span className={`ck ${p.toLowerCase() === 'b' ? 'ck-b' : 'ck-w'}`}>{p === 'B' || p === 'W' ? '♛\uFE0E' : ''}</span>
          )}
        </button>,
      );
    }
  }
  return <div className="board checkers-board" aria-label="Checkers board">{cells}</div>;
}

export { rc };
