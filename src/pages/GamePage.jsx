import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useGame } from '../lib/games';
import BoardGame from '../games/BoardGame';
import Impostor from '../games/Impostor';
import { BackIcon } from '../components/Icons';

// One chess / checkers game (a challenge), or a finished game from someone's history.
export default function GamePage() {
  const { id } = useParams();
  const { profile: me } = useAuth();
  const [game, setGame] = useGame(id);

  return (
    <div className="page narrow game-page">
      <div className="page-head">
        <button type="button" className="icon-btn" onClick={() => (window.history.length > 1 ? window.history.back() : (window.location.href = "/games"))} aria-label="Back"><BackIcon /></button>
        <h2>{game?.kind === 'checkers' ? 'Checkers' : game?.kind === 'impostor' ? 'Impostor' : 'Chess'}</h2>
        {game?.game_room_id ? <Link className="btn small" to={`/games/room/${game.game_room_id}`}>Game room</Link> : <span />}
      </div>
      {game === undefined ? <div className="spinner" />
        : game === null ? <p className="muted center">This game isn&apos;t available.</p>
          : game.kind === 'impostor' ? <Impostor game={game} setGame={setGame} me={me} isHost={false} />
            : <BoardGame game={game} setGame={setGame} me={me} />}
    </div>
  );
}
