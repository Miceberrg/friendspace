import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { roomProfiles } from '../lib/rooms';
import { timeAgo } from '../lib/format';
import Avatar from '../components/Avatar';
import GameHistory from '../components/GameHistory';
import {
  GAME_ICONS, GAME_NAMES, TIME_CONTROLS, createChallenge, createGameRoom, leaderboard, myGames,
  openGameRooms, pname, timeLabel,
} from '../lib/games';

const TABS = [['play', 'Play'], ['rooms', 'Game rooms'], ['top', 'Leaderboard'], ['history', 'History']];

export default function Games() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab') : 'play';
  return (
    <div className="page narrow games-page">
      <div className="page-head"><h2>🎮 Games</h2></div>
      <div className="feed-tabs" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''}
            onClick={() => setParams(k === 'play' ? {} : { tab: k }, { replace: true })}>{label}</button>
        ))}
      </div>
      {tab === 'play' && <Play />}
      {tab === 'rooms' && <Rooms />}
      {tab === 'top' && <Leaderboard />}
      {tab === 'history' && <MyHistory />}
    </div>
  );
}

// ---------- Play: my games, challenge a friend, vs computer ----------
function Play() {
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

  return (
    <>
      <section>
        <h3>Your games</h3>
        {games === null ? <div className="spinner" /> : games.length === 0 ? (
          <p className="muted small">No games going. Challenge a friend below!</p>
        ) : (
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
                      <strong>{GAME_ICONS[g.kind]} {GAME_NAMES[g.kind]} vs {pname(other?.profile)}</strong>
                      <span className="small">{label} <span className="muted">· {timeLabel(g)} · {timeAgo(g.updated_at)}</span></span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      <Challenge />
      <VsComputer />
    </>
  );
}

function Challenge() {
  const { profile: me } = useAuth();
  const navigate = useNavigate();
  const [kind, setKind] = useState('chess');
  const [clock, setClock] = useState('10+0');
  const [color, setColor] = useState('random');
  const [rated, setRated] = useState(true);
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
      const id = await createChallenge({ kind, opponent, clock: TIME_CONTROLS.find((t) => t.id === clock), color, rated });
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
      <div className="chips">
        {['chess', 'checkers'].map((k) => (
          <button key={k} type="button" className={`chip${kind === k ? ' on' : ''}`} onClick={() => { setKind(k); setColor('random'); }}>
            {GAME_ICONS[k]} {GAME_NAMES[k]}
          </button>
        ))}
      </div>
      <label className="small muted">Time</label>
      <div className="chips">
        {TIME_CONTROLS.map((t) => (
          <button key={t.id} type="button" className={`chip${clock === t.id ? ' on' : ''}`} onClick={() => setClock(t.id)} title={t.group}>
            {t.id === 'slow' ? '🐢 ' : t.ms <= 300000 ? '⚡ ' : '⏱ '}{t.label}
          </button>
        ))}
      </div>
      <p className="muted small">{clock === 'slow'
        ? 'No clock: move whenever you like. You get a notification when it’s your turn.'
        : 'Live: you both play now. Run out of time and you lose.'}</p>
      <label className="small muted">You play</label>
      <div className="chips">
        {sides.map(([k, label]) => (
          <button key={k} type="button" className={`chip${color === k ? ' on' : ''}`} onClick={() => setColor(k)}>{label}</button>
        ))}
      </div>
      <label className="check-row small">
        <input type="checkbox" checked={rated} onChange={(e) => setRated(e.target.checked)} /> Rated (counts for the leaderboard)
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

function VsComputer() {
  const [kind, setKind] = useState('chess');
  const [level, setLevel] = useState(2);
  const [seat, setSeat] = useState(0);
  return (
    <section className="section card game-setup">
      <h3>🤖 Practice vs computer</h3>
      <div className="chips">
        {['chess', 'checkers'].map((k) => (
          <button key={k} type="button" className={`chip${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}>{GAME_ICONS[k]} {GAME_NAMES[k]}</button>
        ))}
      </div>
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
      <Link className="btn primary full" to={`/games/computer?kind=${kind}&level=${level}&seat=${seat}`}>Play</Link>
    </section>
  );
}

// ---------- Game rooms ----------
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
      <p className="muted small">A game room is a table for a group: its own chat and call, and the host starts
        Chess, Checkers or Impostor for whoever is in it. Everyone else can watch. In a call, tap 🎮 Game room to bring everyone here.</p>
      <form className="card stack" onSubmit={create}>
        <h3>Create a game room</h3>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Name (e.g. Friday games)" aria-label="Room name" />
        <button className="btn primary">Create</button>
        {err && <p className="error small">{err}</p>}
      </form>
      <section className="section">
        <h3>Open game rooms</h3>
        {rooms === null ? <div className="spinner" /> : rooms.length === 0 ? <p className="muted small">None right now.</p> : (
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

// ---------- Leaderboard ----------
function Leaderboard() {
  const { profile: me } = useAuth();
  const [kind, setKind] = useState('chess');
  const [rows, setRows] = useState(null);
  useEffect(() => { setRows(null); leaderboard(kind).then(setRows).catch(() => setRows([])); }, [kind]);
  return (
    <>
      <div className="chips">
        {['chess', 'checkers'].map((k) => (
          <button key={k} type="button" className={`chip${kind === k ? ' on' : ''}`} onClick={() => setKind(k)}>{GAME_ICONS[k]} {GAME_NAMES[k]}</button>
        ))}
      </div>
      <p className="muted small">Everyone starts at 1200. Beating a higher-rated player earns more points. Only rated games count.</p>
      {rows === null ? <div className="spinner" /> : rows.length === 0 ? <p className="muted small">No rated games yet in this room.</p> : (
        <ol className="list leaderboard">
          {rows.map((r, i) => (
            <li key={r.id}>
              <Link className={`list-row${r.id === me.id ? ' me' : ''}`} to={`/u/${r.username}`}>
                <span className="lb-rank">{i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1}</span>
                <Avatar profile={r} size={38} />
                <span className="list-text">
                  <strong>{pname(r)}</strong>
                  <span className="muted small">{r.wins} W · {r.losses} L · {r.draws} D</span>
                </span>
                <span className="lb-rating">{r.rating}</span>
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
