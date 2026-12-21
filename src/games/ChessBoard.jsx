import { useMemo, useState } from 'react';
import { Chess } from 'chess.js';

// Chess board: tap a piece, then a highlighted square (dots = legal moves, rings = captures).
// Shows the last move and a red king when in check. Pawns reaching the end ask which piece to become.
//   fen           position
//   flip          true = black at the bottom
//   canMove       'w' | 'b' | null — which side this person may move right now
//   lastMove      { from, to }
//   onMove        ({ from, to, promotion }) => void

// Pieces are drawn as shapes, not text: phones draw the ♟ symbol as a black emoji
// no matter which colour we ask for, which made white pawns look black.
const BASE = <rect x="11" y="35" width="23" height="5" rx="1.5" />;
const SHAPES = {
  p: <>{BASE}<path d="M17 35 L19 22 H26 L28 35 Z" /><circle cx="22.5" cy="15.5" r="6" /></>,
  r: <>{BASE}<path d="M14 35 L15.5 17 H29.5 L31 35 Z" /><path d="M12.5 17 V8 H17 V11.5 H20.5 V8 H24.5 V11.5 H28 V8 H32.5 V17 Z" /></>,
  n: <>{BASE}<path d="M14 35 C14 28 18 24 20.5 20.5 C17 21 13.5 23 11.5 21 C9.5 19 11.5 14 16 10.5 C18 9 19.5 7 21 5.5 L23 8.5 C30 9 34.5 16 33.5 24 C33 29 31.5 33 31 35 Z" /><circle className="cp-eye" cx="19.5" cy="13" r="1.3" /></>,
  b: <>{BASE}<path d="M15 35 C15 30 18 27.5 19 25 H26 C27 27.5 30 30 30 35 Z" /><rect x="17" y="21.5" width="11" height="3.5" rx="1" /><path d="M22.5 7.5 C17 12 15 17 17.5 21.5 H27.5 C30 17 28 12 22.5 7.5 Z" /><circle cx="22.5" cy="6" r="2.3" /><path className="cp-line" d="M22.5 12 V18 M19.5 15 H25.5" /></>,
  q: <>{BASE}<path d="M14 35 L16 22 H29 L31 35 Z" /><path d="M13 22 L10 11 L15 18 L16 9 L19.5 16 L22.5 7 L25.5 16 L29 9 L30 18 L35 11 L32 22 Z" />{[[10, 11], [16, 9], [22.5, 7], [29, 9], [35, 11]].map(([x, y]) => <circle key={x} cx={x} cy={y} r="2" />)}</>,
  k: <>{BASE}<path d="M14 35 L16 22 H29 L31 35 Z" /><path d="M15 22 C13 15 18 12 22.5 15.5 C27 12 32 15 30 22 Z" /><path d="M21 3.5 H24 V7 H27.5 V10 H24 V14 H21 V10 H17.5 V7 H21 Z" /></>,
};

export function Piece({ p }) {
  return (
    <svg className={`cp ${p.color === 'w' ? 'cw' : 'cb'}`} viewBox="0 0 45 45" aria-label={(p.color === 'w' ? 'white ' : 'black ') + p.type}>
      {SHAPES[p.type]}
    </svg>
  );
}

export default function ChessBoard({ fen, flip = false, canMove = null, lastMove = null, onMove }) {
  const chess = useMemo(() => new Chess(fen), [fen]);
  const [sel, setSel] = useState(null);
  const [promo, setPromo] = useState(null); // { from, to }
  const [lastFen, setLastFen] = useState(fen);
  if (lastFen !== fen) { setLastFen(fen); setSel(null); setPromo(null); }

  const myTurn = canMove && chess.turn() === canMove;
  const targets = useMemo(() => {
    if (!sel || !myTurn) return new Map();
    return new Map(chess.moves({ square: sel, verbose: true }).map((m) => [m.to, m]));
  }, [chess, sel, myTurn]);

  let checkSq = null;
  if (chess.inCheck()) {
    for (const row of chess.board()) for (const sq of row) if (sq?.type === 'k' && sq.color === chess.turn()) checkSq = sq.square;
  }

  const tap = (sq) => {
    if (promo) return;
    const piece = chess.get(sq);
    if (sel && targets.has(sq)) {
      const m = targets.get(sq);
      if (m.promotion) setPromo({ from: sel, to: sq });
      else onMove?.({ from: sel, to: sq });
      setSel(null);
      return;
    }
    if (myTurn && piece && piece.color === canMove) setSel(sq === sel ? null : sq);
    else setSel(null);
  };

  const ranks = flip ? [1, 2, 3, 4, 5, 6, 7, 8] : [8, 7, 6, 5, 4, 3, 2, 1];
  const files = flip ? [...FILES].reverse() : [...FILES];

  return (
    <div className="board chess-board" role="grid" aria-label="Chess board">
      {ranks.map((r, ri) => files.map((f, fi) => {
        const sq = `${f}${r}`;
        const piece = chess.get(sq);
        const dark = (FILES.indexOf(f) + r) % 2 === 0;
        const t = targets.get(sq);
        const cls = ['sq', dark ? 'dark' : 'light',
          sel === sq && 'sel', lastMove && (lastMove.from === sq || lastMove.to === sq) && 'last',
          checkSq === sq && 'check', t && (t.captured ? 'cap' : 'dot')].filter(Boolean).join(' ');
        return (
          <button key={sq} type="button" className={cls} onClick={() => tap(sq)}
            aria-label={`${sq}${piece ? ` ${piece.color === 'w' ? 'white' : 'black'} ${piece.type}` : ''}`}>
            {piece && <Piece p={piece} />}
            {fi === 0 && <span className="coord rank">{r}</span>}
            {ri === 7 && <span className="coord file">{f}</span>}
          </button>
        );
      }))}
      {promo && (
        <div className="promo" role="dialog" aria-label="Choose a piece">
          {['q', 'r', 'b', 'n'].map((p) => (
            <button key={p} type="button" onClick={() => { onMove?.({ ...promo, promotion: p }); setPromo(null); }}>
              <Piece p={{ type: p, color: canMove }} />
            </button>
          ))}
          <button type="button" className="promo-x" onClick={() => setPromo(null)} aria-label="Cancel">✕</button>
        </div>
      )}
    </div>
  );
}
