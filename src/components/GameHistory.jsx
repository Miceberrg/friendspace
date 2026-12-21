import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { timeAgo } from '../lib/format';
import { GAME_ICONS, GAME_NAMES, gameHistory, outcomeFor, pname } from '../lib/games';

// Someone's finished games (on the Games page and on profiles). Tap one to replay it.
export default function GameHistory({ userId }) {
  const [games, setGames] = useState(null);
  useEffect(() => { gameHistory(userId).then(setGames).catch(() => setGames([])); }, [userId]);
  if (games === null) return <div className="spinner" />;
  if (!games.length) return <p className="muted small center">No finished games yet.</p>;
  return (
    <ul className="list game-history">
      {games.map((g) => {
        const o = outcomeFor(g, userId);
        const others = g.players.filter((p) => p.user_id !== userId);
        const me = g.players.find((p) => p.user_id === userId);
        const diff = me?.points ?? null;
        return (
          <li key={g.id}>
            <Link className="list-row" to={`/games/${g.id}`}>
              <span className={`gh-result ${o}`}>{o === 'win' ? 'W' : o === 'loss' ? 'L' : '½'}</span>
              <span className="list-text">
                <strong>{GAME_ICONS[g.kind]} {GAME_NAMES[g.kind]}{g.kind === 'impostor'
                  ? ` · ${g.state?.impostor === userId ? 'was the impostor' : `${g.players.length} players`}`
                  : ` vs ${pname(others[0]?.profile)}`}</strong>
                <span className="muted small">{timeAgo(g.finished_at)}{g.state?.moves?.length ? ` · ${Math.ceil(g.state.moves.length / 2)} moves` : ''}{g.tournament_id ? ' · 🏆 tournament' : ''}{!g.rated ? ' · casual' : ''}</span>
              </span>
              {diff != null && <span className={`gh-diff ${diff >= 0 ? 'up' : 'down'}`}>{diff >= 0 ? '+' : ''}{diff}</span>}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
