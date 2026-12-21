import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Chess } from 'chess.js';
import ChessBoard from '../games/ChessBoard';
import CheckersBoard from '../games/CheckersBoard';
import { START, applyMove, legalMoves } from '../games/checkers';
import { BackIcon } from '../components/Icons';

// Practice against the computer. Only on this device: not saved, not rated.
// URL: /games/computer?kind=chess|checkers&level=1|2|3&seat=0|1   (seat 0 = moves first)
const LEVELS = { 1: 'Easy', 2: 'Medium', 3: 'Hard' };

function start(kind) {
  return kind === 'chess'
    ? { history: [new Chess().fen()], last: [null] }
    : { history: [START], last: [null] };
}

export default function ComputerGame() {
  const [params] = useSearchParams();
  const kind = params.get('kind') === 'checkers' ? 'checkers' : 'chess';
  const level = Number(params.get('level')) || 2;
  const seat = params.get('seat') === '1' ? 1 : 0;
  const [g, setG] = useState(() => start(kind));
  const [thinking, setThinking] = useState(false);
  const worker = useRef(null);

  const pos = g.history[g.history.length - 1];
  const ply = g.history.length - 1;
  const turn = kind === 'chess' ? (new Chess(pos).turn() === 'w' ? 0 : 1) : ply % 2;

  let over = '';
  if (kind === 'chess') {
    const ch = new Chess(pos);
    if (ch.isCheckmate()) over = turn === seat ? 'Checkmate — the computer wins' : 'Checkmate — you win! 🎉';
    else if (ch.isDraw() || ch.isStalemate()) over = 'Draw';
  } else if (legalMoves(pos, turn).length === 0) {
    over = turn === seat ? 'No moves left — the computer wins' : 'You win! 🎉';
  }

  const play = (move) => {
    setG((cur) => {
      const p = cur.history[cur.history.length - 1];
      let next;
      let last;
      if (kind === 'chess') {
        const ch = new Chess(p);
        try { const m = ch.move(move); last = { from: m.from, to: m.to }; } catch { return cur; }
        next = ch.fen();
      } else {
        const r = applyMove(p, (cur.history.length - 1) % 2, move);
        if (!r) return cur;
        next = r.board;
        last = { path: r.move.path };
      }
      return { history: [...cur.history, next], last: [...cur.last, last] };
    });
  };

  useEffect(() => {
    worker.current = new Worker(new URL('../games/ai.worker.js', import.meta.url), { type: 'module' });
    return () => worker.current?.terminate();
  }, []);

  useEffect(() => {
    if (over || turn === seat || !worker.current) return undefined;
    setThinking(true);
    const w = worker.current;
    let cancelled = false;
    const startedAt = Date.now();
    w.onmessage = (e) => {
      // A short pause so the computer's move doesn't appear instantly.
      setTimeout(() => {
        if (cancelled) return;
        setThinking(false);
        if (e.data.move) play(e.data.move);
      }, Math.max(0, 400 - (Date.now() - startedAt)));
    };
    w.postMessage(kind === 'chess' ? { kind, fen: pos, level } : { kind, board: pos, seat: 1 - seat, level });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pos, turn, seat, over]);

  const undo = () => {
    // Take back my last move (and the computer's reply).
    setG((cur) => {
      // Position n has seat n % 2 to move: go back to the previous one where it's my turn.
      let n = cur.history.length - 1;
      if (n === 0) return cur;
      do { n -= 1; } while (n > 0 && n % 2 !== seat);
      return { history: cur.history.slice(0, n + 1), last: cur.last.slice(0, n + 1) };
    });
  };

  const myTurn = !over && !thinking && turn === seat;
  const lastMove = g.last[g.last.length - 1];
  const name = kind === 'chess' ? 'Chess' : 'Checkers';

  return (
    <div className="page narrow game-page">
      <div className="page-head">
        <Link to="/games" className="icon-btn" aria-label="Back to games"><BackIcon /></Link>
        <h2>{name} vs computer</h2>
        <span className="muted small">{LEVELS[level]}</span>
      </div>
      <div className="gp-bar"><span className="cpu-face" aria-hidden>🤖</span><span className="gp-name"><strong>Computer</strong>
        <span className="muted small">{thinking ? 'thinking…' : LEVELS[level]}</span></span></div>
      {kind === 'chess'
        ? <ChessBoard fen={pos} flip={seat === 1} canMove={myTurn ? (seat === 0 ? 'w' : 'b') : null} lastMove={lastMove} onMove={play} />
        : <CheckersBoard board={pos} flip={seat === 0} canMove={myTurn ? seat : null} lastMove={lastMove} onMove={play} />}
      <p className="gp-status center">{over ? <strong>{over}</strong> : myTurn ? <strong>Your move</strong> : 'Computer is thinking…'}</p>
      <div className="row-buttons gp-actions">
        <button className="btn small" onClick={undo} disabled={thinking || ply === 0}>↶ Take back</button>
        <button className="btn small" onClick={() => setG(start(kind))} disabled={thinking}>New game</button>
      </div>
      <p className="muted small center">Practice only — not rated and not saved.</p>
    </div>
  );
}
