import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { roomProfiles } from '../lib/rooms';
import { timeAgo } from '../lib/format';
import Avatar from '../components/Avatar';
import GameHistory from '../components/GameHistory';
import {
  GAME_ICONS, GAME_NAMES, TIME_CONTROLS, createChallenge, createGameRoom, createTournament, fmtPoints, leaderboard,
  myGames, openGameRooms, pname, pointsOf, roomTournaments, timeLabel,
} from '../lib/games';

// Games home: your games in progress + 4 sections (Challenge, Create a Room, Tournament, Leaderboard).
const SECTIONS = [
  ['challenge', '⚔️', 'Challenge', 'Chess or checkers, 1-on-1'],
  ['rooms', '🎲', 'Create a Room', 'Chess, checkers or Impostor with a group'],
  ['tournaments', '🏆', 'Tournament', 'Knockout cup for chess or checkers'],
  ['top', '📊', 'Leaderboard', 'Game Points for every game'],
];

export default function Games() {
  const [params, setParams] = useSearchParams();
  const s = params.get('s');
  const section = SECTIONS.find(([k]) => k === s) ?? (s === 'history' ? ['history', '🕘', 'History'] : null);
  const go = (k) => setParams(k ? { s: k } : {}, { replace: false });

  if (!section) return <Home go={go} />;
  return (
    <div className="page narrow games-page">
      <div className="page-head">
        <button type="button" className="icon-btn" onClick={() => go(null)} aria-label="Back to games">←</button>
        <h2>{section[1]} {section[2]}</h2>
      </div>
      {section[0] === 'challenge' && <Challenge />}
      {section[0] === 'rooms' && <Rooms />}
      {section[0] === 'tournaments' && <Tournaments />}
      {section[0] === 'top' && <Leaderboard />}
      {section[0] === 'history' && <MyHistory />}
    </div>
  );
}

function Home({ go }) {
  const { profile: me } = useAuth();
  const [points, setPoints] = useState(null);
  useEffect(() => { pointsOf(me.id).then((p) => setPoints(p.total)); }, [me.id]);
  return (
    <div className="page narrow games-page">
      <div className="page-head">
        <h2>🎮 Games</h2>
        <button type="button" className="gp-pill" onClick={() => go('top')}>{points === null ? '…' : fmtPoints(points)} Game Points</button>
      </div>
      <MyGames />
      <div className="games-sections">
        {SECTIONS.map(([k, icon, title, sub]) => (
          <button key={k} type="button" className="games-section card" onClick={() => go(k)}>
            <span className="gs-icon" aria-hidden>{icon}</span>
            <strong>{title}</strong>
            <span className="muted small">{sub}</span>
          </button>
        ))}
      </div>
      <p className="center"><button type="button" className="link-btn small" onClick={() => go('history')}>🕘 My finished games</button></p>
    </div>
  );
}

// ---------- Games in progress (challenges, tournament matches) ----------
function MyGames() {
  const { profile: me } = useAuth();
  const [games, setGames] = useState(null);
  const load = useCallback(() => myGames(me.id).then(setGames).catch(() => setGames([])), [me.id]);
  useEffect(() => {
    load();
    const ch = supabase.channel(`my-games:${me.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'games' }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [me.id, load]);
  if (!games?.length) return null;
  return (
    <section>
      <h3>Your games</h3>
      <ul className="list">
        {games.map((g) => {
          const other = g.players.find((p) => p.user_id !== me.id);
          const mineSeat = g.players.find((p) => p.user_id === me.id)?.seat;
          const label = g.status === 'invited'
            ? (g.created_by === me.id ? 'Waiting for them to accept' : <b className="accent">Challenged you — tap to answer</b>)
            : g.turn === mineSeat ? <b className="accent">Your move</b> : 'Their move';
          return (
            <li key={g.id}>
              <Link className="list-row" to={`/games/${g.id}`}>
                <Avatar profile={other?.profile} size={44} />
                <span className="list-text">
                  <strong>{g.tournament_id ? '🏆 ' : ''}{GAME_ICONS[g.kind]} {GAME_NAMES[g.kind]} vs {pname(other?.profile)}</strong>
                  <span className="small">{label} <span className="muted">· {timeLabel(g)} · {timeAgo(g.updated_at)}</span></span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// ---------- Challenge: pick a game, then who to play ----------
function Challenge() {
  const [kind, setKind] = useState(null);
  if (!kind) {
    return (
      <div className="games-sections">
        {['chess', 'checkers'].map((k) => (
          <button key={k} type="button" className="games-section card" onClick={() => setKind(k)}>
            <span className="gs-icon" aria-hidden>{GAME_ICONS[k]}</span>
            <strong>{GAME_NAMES[k]}</strong>
            <span className="muted small">Win {k === 'chess' ? '+50' : '+25'} · lose {k === 'chess' ? '−50' : '−25'} · +10 for playing</span>
          </button>
        ))}
      </div>
    );
  }
  return (
    <>
      <div className="chips">
        <button type="button" className="chip" onClick={() => setKind(null)}>← {GAME_ICONS[kind]} {GAME_NAMES[kind]}</button>
      </div>
      <ChallengeFriend kind={kind} />
      <VsComputer kind={kind} />
    </>
  );
}

function ChallengeFriend({ kind }) {
  const { profile: me } = useAuth();
  const navigate = useNavigate();
  const [clock, setClock] = useState('10+0');
  const [color, setColor] = useState('random');
  const [casual, setCasual] = useState(false);
  const [people, setPeople] = useState([]);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    roomProfiles().neq('id', me.id).order('username').then(({ data }) => setPeople(data ?? []));
  }, [me.id]);

  const send = async (opponent) => {
    setErr('');
    setBusy(true);
    try {
      const id = await createChallenge({ kind, opponent, clock: TIME_CONTROLS.find((t) => t.id === clock), color, rated: !casual });
      navigate(`/games/${id}`);
    } catch (e) {
      setErr(e.message);
      setBusy(false);
    }
  };

  const shown = people.filter((p) => !q || `${p.username} ${p.display_name ?? ''}`.toLowerCase().includes(q.toLowerCase()));
  const sides = kind === 'chess' ? [['random', '🎲 Random'], ['white', '♔ White'], ['black', '♚ Black']]
    : [['random', '🎲 Random'], ['first', 'Move first'], ['second', 'Move second']];

  return (
    <section className="section card game-setup">
      <h3>Challenge a friend</h3>
      <label className="small muted">Time</label>
      <TimeChips value={clock} onChange={setClock} />
      <label className="small muted">You play</label>
      <div className="chips">
        {sides.map(([k, label]) => (
          <button key={k} type="button" className={`chip${color === k ? ' on' : ''}`} onClick={() => setColor(k)}>{label}</button>
        ))}
      </div>
      <label className="check-row small">
        <input type="checkbox" checked={casual} onChange={(e) => setCasual(e.target.checked)} /> Casual — no Game Points won or lost
      </label>
      <input className="search-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people in this room" aria-label="Search people" />
      {err && <p className="error small">{err}</p>}
      <ul className="list challenge-list">
        {shown.slice(0, 30).map((p) => (
          <li key={p.id} className="list-row">
            <Avatar profile={p} size={40} />
            <span className="list-text"><strong>{pname(p)}</strong><span className="muted small">@{p.username}</span></span>
            <button className="btn small primary" disabled={busy} onClick={() => send(p.id)}>Challenge</button>
          </li>
        ))}
        {!shown.length && <li className="muted small">Nobody found.</li>}
      </ul>
    </section>
  );
}

function TimeChips({ value, onChange }) {
  return (
    <>
      <div className="chips">
        {TIME_CONTROLS.map((t) => (
          <button key={t.id} type="button" className={`chip${value === t.id ? ' on' : ''}`} onClick={() => onChange(t.id)} title={t.group}>
            {t.id === 'slow' ? '🐢 ' : t.ms <= 300000 ? '⚡ ' : '⏱ '}{t.label}
          </button>
        ))}
      </div>
      <p className="muted small">{value === 'slow'
        ? 'No clock: move whenever you like. You get a notification when it’s your turn.'
        : 'Live: you both play now. Run out of time and you lose.'}</p>
    </>
  );
}

function VsComputer({ kind }) {
  const [level, setLevel] = useState(2);
  const [seat, setSeat] = useState(0);
  return (
    <section className="section card game-setup">
      <h3>🤖 Or play the computer</h3>
      <p className="muted small">Practice only — no Game Points.</p>
      <div className="chips">
        {[[1, 'Easy'], [2, 'Medium'], [3, 'Hard']].map(([l, label]) => (
          <button key={l} type="button" className={`chip${level === l ? ' on' : ''}`} onClick={() => setLevel(l)}>{label}</button>
        ))}
      </div>
      <div className="chips">
        {[[0, kind === 'chess' ? '♔ White' : 'Move first'], [1, kind === 'chess' ? '♚ Black' : 'Move second']].map(([s, label]) => (
          <button key={s} type="button" className={`chip${seat === s ? ' on' : ''}`} onClick={() => setSeat(s)}>{label}</button>
        ))}
      </div>
      <Link className="btn primary full" to={`/games/computer?kind=${kind}&level=${level}&seat=${seat}`}>Play the computer</Link>
    </section>
  );
}

// ---------- Create a Room ----------
function Rooms() {
  const navigate = useNavigate();
  const [rooms, setRooms] = useState(null);
  const [name, setName] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    const load = () => openGameRooms().then(setRooms);
    load();
    const ch = supabase.channel('game-rooms-list')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_rooms' }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);
  const create = async (e) => {
    e.preventDefault();
    setErr('');
    try {
      navigate(`/games/room/${await createGameRoom(name.trim() || 'Game room')}`);
    } catch (e2) {
      setErr(e2.message);
    }
  };
  return (
    <>
      <form className="card stack" onSubmit={create}>
        <p className="muted small">Make a room, let friends join, then start Chess, Checkers (2 players) or Impostor (3+ players).
          It has its own chat and call. In a call, tap 🎮 Game room to bring everyone here.</p>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Room name (e.g. Friday games)" aria-label="Room name" />
        <button className="btn primary">Create room</button>
        {err && <p className="error small">{err}</p>}
      </form>
      <section className="section">
        <h3>Join a room</h3>
        {rooms === null ? <div className="spinner" /> : rooms.length === 0 ? <p className="muted small">No open rooms right now.</p> : (
          <ul className="list">
            {rooms.map((r) => (
              <li key={r.id}>
                <Link className="list-row" to={`/games/room/${r.id}`}>
                  <span className="game-room-icon" aria-hidden>🎲</span>
                  <span className="list-text">
                    <strong>{r.name}</strong>
                    <span className="muted small">
                      {r.game?.status === 'active' ? `Playing ${GAME_NAMES[r.game.kind]}` : 'In the lobby'} · active {timeAgo(r.last_active_at)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

// ---------- Tournaments ----------
const STATUS = { open: 'Open — join now', running: 'Playing', finished: 'Finished', cancelled: 'Cancelled' };

function Tournaments() {
  const navigate = useNavigate();
  const [list, setList] = useState(null);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('chess');
  const [clock, setClock] = useState('slow');
  const [max, setMax] = useState(8);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const load = () => roomTournaments().then(setList);
    load();
    const ch = supabase.channel('tournaments-list')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tournaments' }, load)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, []);
  const create = async (e) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const id = await createTournament({ name: name.trim() || `${GAME_NAMES[kind]} cup`, kind, clock: TIME_CONTROLS.find((t) => t.id === clock), max });
      navigate(`/games/t/${id}`);
    } catch (e2) {
      setErr(e2.message);
      setBusy(false);
    }
  };
  return (
    <>
      <section className="section">
        <h3>Tournaments in this room</h3>
        {list === null ? <div className="spinner" /> : list.length === 0 ? <p className="muted small">None yet — start one below!</p> : (
          <ul className="list">
            {list.map((t) => (
              <li key={t.id}>
                <Link className="list-row" to={`/games/t/${t.id}`}>
                  <span className="game-room-icon" aria-hidden>🏆</span>
                  <span className="list-text">
                    <strong>{t.name}</strong>
                    <span className="muted small">{GAME_ICONS[t.kind]} {GAME_NAMES[t.kind]} · {timeLabel(t)} · {t.players.length}/{t.max_players} players</span>
                  </span>
                  <span className={`small ${t.status === 'open' ? 'accent' : 'muted'}`}>{t.status === 'running' ? `Round ${t.round}` : STATUS[t.status]}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <form className="section card game-setup" onSubmit={create}>
        <h3>Organise a tournament</h3>
        <p className="muted small">Knockout: players are paired up, winners go through until one champion is left.
          A draw is replayed with colours swapped. Every game counts for Game Points.</p>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Name (e.g. Winter cup)" aria-label="Tournament name" />
        <div className="chips">
          {['chess', 'checkers'].map((k) => (
            <button key={k} type="button" className={`chip${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}>{GAME_ICONS[k]} {GAME_NAMES[k]}</button>
          ))}
        </div>
        <label className="small muted">Time per game (No clock is easiest — people play when they can)</label>
        <TimeChips value={clock} onChange={setClock} />
        <label className="small muted">Most players</label>
        <div className="chips">
          {[4, 8, 16, 32].map((n) => (
            <button key={n} type="button" className={`chip${max === n ? ' on' : ''}`} onClick={() => setMax(n)}>{n}</button>
          ))}
        </div>
        {err && <p className="error small">{err}</p>}
        <button className="btn primary full" disabled={busy}>Create tournament</button>
      </form>
    </>
  );
}

// ---------- Leaderboard ----------
const BOARDS = [['master', '⭐ All games'], ['chess', `${GAME_ICONS.chess} Chess`], ['checkers', `${GAME_ICONS.checkers} Checkers`], ['impostor', `${GAME_ICONS.impostor} Impostor`]];

function Leaderboard() {
  const { profile: me } = useAuth();
  const [kind, setKind] = useState('master');
  const [rows, setRows] = useState(null);
  useEffect(() => { setRows(null); leaderboard(kind).then(setRows).catch(() => setRows([])); }, [kind]);
  return (
    <>
      <div className="chips">
        {BOARDS.map(([k, label]) => (
          <button key={k} type="button" className={`chip${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}>{label}</button>
        ))}
      </div>
      <p className="muted small">Every room has its own Game Points. +10 for every game played. Chess win/loss ±50, checkers ±25. Impostor: winners get
        +25 × number of players, losers −25. Casual games and practice vs the computer don’t count.</p>
      {rows === null ? <div className="spinner" /> : rows.length === 0 ? <p className="muted small">No games played yet in this room.</p> : (
        <ol className="list leaderboard">
          {rows.map((r, i) => (
            <li key={r.id}>
              <Link className={`list-row${r.id === me.id ? ' me' : ''}`} to={`/u/${r.username}`}>
                <span className="lb-rank">{i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</span>
                <Avatar profile={r} size={38} />
                <span className="list-text">
                  <strong>{pname(r)}</strong>
                  <span className="muted small">{r.games} {r.games === 1 ? "game" : "games"} · {r.wins} W · {r.losses} L{r.draws ? ` · ${r.draws} D` : ''}</span>
                </span>
                <span className="lb-rating">{fmtPoints(r.points)}</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function MyHistory() {
  const { profile: me } = useAuth();
  return <GameHistory userId={me.id} />;
}
