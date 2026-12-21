import { useMemo, useState } from 'react';
import { Chess } from 'chess.js';

// Chess board: tap a piece, then a highlighted square (dots = legal moves, rings = captures).
// Shows the last move and a red king when in check. Pawns reaching the end ask which piece to become.
//   fen           position
//   flip          true = black at the bottom
//   canMove       'w' | 'b' | null — which side this person may move right now
//   lastMove      { from, to }
//   onMove        ({ from, to, promotion }) => void

const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
const FILES = 'abcdefgh';

export function Piece({ p }) {
  // \uFE0E keeps phones from drawing the pieces as colourful emoji.
  return <span className={`cp ${p.color === 'w' ? 'cw' : 'cb'}`}>{GLYPH[p.type]}{'\uFE0E'}</span>;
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
