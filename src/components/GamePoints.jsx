import { useEffect, useState } from 'react';
import { GAME_ICONS, GAME_NAMES, POINT_KINDS, fmtPoints, pointsOf } from '../lib/games';
import { useRoom } from '../lib/rooms';

// "1,230 Game Points" on profiles (in the current room — every room has its own); tap for each game.
export default function GamePoints({ userId }) {
  const [pts, setPts] = useState(null);
  const [open, setOpen] = useState(false);
  const { rooms, room } = useRoom();
  useEffect(() => { setPts(null); setOpen(false); pointsOf(userId).then(setPts).catch(() => {}); }, [userId]);
  if (!pts) return null;
  return (
    <div className="game-points">
      <button type="button" className="gp-pill" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        🎮 {fmtPoints(pts.total)} Game Points <span aria-hidden>{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <ul className="gp-breakdown card">
          {rooms?.length > 1 && <li className="muted small">Points in {room?.name}</li>}
          {POINT_KINDS.map((k) => {
            const r = pts.byKind[k];
            return (
              <li key={k}>
                <span>{GAME_ICONS[k]} {GAME_NAMES[k]}</span>
                <span className="muted small">{r ? `${r.games} ${r.games === 1 ? "game" : "games"} · ${r.wins} W · ${r.losses} L${r.draws ? ` · ${r.draws} D` : ''}` : 'Not played yet'}</span>
                <strong>{fmtPoints(r?.points ?? 0)}</strong>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
