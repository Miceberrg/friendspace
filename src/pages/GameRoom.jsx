import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useCall } from '../lib/call';
import { clockTime } from '../lib/format';
import Avatar from '../components/Avatar';
import { BackIcon, PhoneIcon, SendIcon, VideoIcon } from '../components/Icons';
import BoardGame from '../games/BoardGame';
import Impostor from '../games/Impostor';
import {
  GAME_ICONS, GAME_NAMES, TIME_CONTROLS, endRoomGame, gameRoomMembers, impostorCategories, joinGameRoom,
  leaveGameRoom, pname, startRoomGame, useGame,
} from '../lib/games';

// A game room: a lobby with its own chat and call. The host starts a game for some of the people
// in it; everyone else watches live.
export default function GameRoom() {
  const { id } = useParams();
  const { profile: me } = useAuth();
  const navigate = useNavigate();
  const { call } = useCall();
  const [room, setRoom] = useState(undefined);
  const [members, setMembers] = useState([]);
  const [online, setOnline] = useState(new Set());
  const [err, setErr] = useState('');
  const [game, setGame] = useGame(room?.current_game_id);

  const loadRoom = useCallback(() => supabase.from('game_rooms').select('*').eq('id', id).maybeSingle()
    .then(({ data }) => setRoom(data ?? null)), [id]);
  const loadMembers = useCallback(() => gameRoomMembers(id).then(setMembers).catch(() => {}), [id]);

  useEffect(() => {
    let alive = true;
    joinGameRoom(id).catch((e) => alive && setErr(e.message)).finally(() => { loadRoom(); loadMembers(); });
    const ch = supabase.channel(`game-room:${id}`, { config: { presence: { key: me.id } } })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'game_rooms', filter: `id=eq.${id}` }, ({ eventType }) => {
        if (eventType === 'DELETE') setRoom(null); else loadRoom();
      })
      .on('presence', { event: 'sync' }, () => setOnline(new Set(Object.keys(ch.presenceState()))))
      .subscribe((status) => { if (status === 'SUBSCRIBED') ch.track({ at: Date.now() }); });
    const t = setInterval(loadMembers, 15_000);
    return () => { alive = false; supabase.removeChannel(ch); clearInterval(t); };
  }, [id, me.id, loadRoom, loadMembers]);
  // Someone new joined: they show up when they say hi or within 15 s; presence changes refresh too.
  useEffect(() => { loadMembers(); }, [online.size, loadMembers]);

  if (room === undefined) return <div className="page"><div className="spinner" /></div>;
  if (room === null) {
    return (
      <div className="page narrow center">
        <p className="muted">This game room has closed.</p>
        <Link className="btn" to="/games?tab=rooms">See game rooms</Link>
      </div>
    );
  }

  const isHost = room.host_id === me.id;
  const playing = game && game.status === 'active';
  const inThisCall = call?.convId === room.conversation_id;

  const leave = async () => {
    await leaveGameRoom(id).catch(() => {});
    navigate('/games?tab=rooms');
  };

  return (
    <div className="page game-room">
      <div className="page-head">
        <Link to="/games?tab=rooms" className="icon-btn" aria-label="Back to games"><BackIcon /></Link>
        <h2 className="gr-title">{room.name}</h2>
        <div className="row-buttons">
          {!inThisCall && (
            <>
              <Link className="icon-btn" to={`/chats/${room.conversation_id}/call?start=1`} aria-label="Voice call"><PhoneIcon /></Link>
              <Link className="icon-btn" to={`/chats/${room.conversation_id}/call?video=1&start=1`} aria-label="Video call"><VideoIcon /></Link>
            </>
          )}
          <button className="btn small" onClick={leave}>Leave</button>
        </div>
      </div>
      {err && <p className="error small">{err}</p>}

      <div className="gr-people">
        {members.map((m) => (
          <span key={m.id} className={`gr-person${online.has(m.id) || m.id === me.id ? ' online' : ''}`} title={pname(m)}>
            <Avatar profile={m} size={36} />
            <span className="small">{m.id === room.host_id ? '👑 ' : ''}{pname(m)}</span>
          </span>
        ))}
      </div>

      <div className="gr-main">
        <div className="gr-game">
          {game && (game.kind === 'impostor'
            ? <Impostor key={game.id} game={game} setGame={setGame} me={me} isHost={isHost} />
            : <BoardGame key={game.id} game={game} setGame={setGame} me={me} />)}
          {isHost && playing && (
            <p className="center"><button className="btn small danger" onClick={() => window.confirm('End this game for everyone?') && endRoomGame(id).catch((e) => setErr(e.message))}>End game</button></p>
          )}
          {!playing && (isHost
            ? <HostSetup roomId={id} members={members} online={online} me={me} onError={setErr} again={!!game} />
            : <p className="card center muted">{game ? 'Game over! ' : ''}Waiting for <strong>{pname(members.find((m) => m.id === room.host_id))}</strong> (the host) to start {game ? 'the next' : 'a'} game…</p>)}
        </div>
        <RoomChat convId={room.conversation_id} me={me} members={members} />
      </div>
    </div>
  );
}

function HostSetup({ roomId, members, online, me, onError, again }) {
  const [kind, setKind] = useState(null);
  const [casual, setCasual] = useState(false);
  const [picked, setPicked] = useState(null);
  const [clock, setClock] = useState('10+0');
  const [cats, setCats] = useState([]);
  const [cat, setCat] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { impostorCategories().then(setCats).catch(() => {}); }, []);

  // Default players: everyone here (Impostor) or me + the first other person (2-player games).
  const here = members.filter((m) => online.has(m.id) || m.id === me.id);
  const defaults = kind === 'impostor' ? here.map((m) => m.id) : [me.id, ...here.filter((m) => m.id !== me.id).map((m) => m.id)].slice(0, 2);
  const chosen = picked ?? defaults;
  const toggle = (uid) => setPicked((cur) => {
    const c = cur ?? defaults;
    return c.includes(uid) ? c.filter((x) => x !== uid) : [...c, uid];
  });
  const need = kind === 'impostor' ? '3–12 players' : '2 players';
  const ok = kind === 'impostor' ? chosen.length >= 3 && chosen.length <= 12 : chosen.length === 2;

  const start = async () => {
    onError('');
    setBusy(true);
    try {
      await startRoomGame(roomId, {
        kind, players: chosen, category: cat, rated: !casual,
        clock: kind === 'impostor' ? null : TIME_CONTROLS.find((t) => t.id === clock),
      });
      setPicked(null);
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card game-setup">
      <h3>{again ? 'Play again' : 'Start a game'} <span className="muted small">(you&apos;re the host 👑)</span></h3>
      <div className="games-sections three">
        {[['chess', 2], ['checkers', 2], ['impostor', 3]].map(([k, min]) => {
          const missing = Math.max(0, min - members.length);
          return (
            <button key={k} type="button" disabled={missing > 0}
              className={`games-section card${kind === k ? ' on' : ''}`} onClick={() => { setKind(k); setPicked(null); }}>
              <span className="gs-icon" aria-hidden>{GAME_ICONS[k]}</span>
              <strong>{GAME_NAMES[k]}</strong>
              <span className="muted small">{missing > 0 ? `Waiting for ${missing} more` : k === 'impostor' ? '3–12 players' : '2 players'}</span>
            </button>
          );
        })}
      </div>
      {!kind ? <p className="muted small center">Pick a game. Games unlock once enough people have joined the room.</p> : <>
      {kind === 'impostor' ? (
        <>
          <label className="small muted">Word pack</label>
          <div className="chips">
            <button type="button" className={`chip${!cat ? ' on' : ''}`} onClick={() => setCat('')}>🎲 Random</button>
            {cats.map((c) => (
              <button key={c.category} type="button" className={`chip${cat === c.category ? ' on' : ''}`} onClick={() => setCat(c.category)}>{c.category}</button>
            ))}
          </div>
        </>
      ) : (
        <>
          <label className="small muted">Time</label>
          <div className="chips">
            {TIME_CONTROLS.map((t) => (
              <button key={t.id} type="button" className={`chip${clock === t.id ? ' on' : ''}`} onClick={() => setClock(t.id)}>{t.label}</button>
            ))}
          </div>
        </>
      )}
      <label className="small muted">Players ({chosen.length} picked, needs {need}{kind !== 'impostor' ? ' — first picked moves first' : ''})</label>
      <ul className="list gr-pick">
        {members.map((m) => (
          <li key={m.id}>
            <label className="list-row">
              <input type="checkbox" checked={chosen.includes(m.id)} onChange={() => toggle(m.id)} />
              <Avatar profile={m} size={30} />
              <span className="list-text"><strong>{pname(m)}{m.id === me.id && ' (you)'}</strong>
                <span className="muted small">{online.has(m.id) || m.id === me.id ? '● here now' : 'away'}</span></span>
            </label>
          </li>
        ))}
      </ul>
      {kind === 'impostor' && (
        <p className="muted small">Everyone gets the same secret word except one impostor, who only sees the category. Two rounds of one-word
          clues, then vote. If the impostor is caught, they can still win by guessing the word.</p>
      )}
      <label className="check-row small">
        <input type="checkbox" checked={casual} onChange={(e) => setCasual(e.target.checked)} /> Casual — no Game Points won or lost
      </label>
      <button className="btn primary full" disabled={busy || !ok} onClick={start}>Start {GAME_NAMES[kind]}</button>
      </>}
    </div>
  );
}

function RoomChat({ convId, me, members }) {
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState('');
  const end = useRef(null);
  const names = Object.fromEntries(members.map((m) => [m.id, m]));

  useEffect(() => {
    supabase.from('messages').select('id, sender_id, body, created_at, call').eq('conversation_id', convId)
      .order('id', { ascending: false }).limit(50).then(({ data }) => setMsgs((data ?? []).reverse()));
    const ch = supabase.channel(`gr-chat:${convId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${convId}` },
        ({ new: m }) => setMsgs((cur) => (cur.some((x) => x.id === m.id) ? cur : [...cur, m].slice(-100))))
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [convId]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [msgs.length]);

  const send = async (e) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setText('');
    const { data } = await supabase.from('messages').insert({ conversation_id: convId, sender_id: me.id, body }).select('id, sender_id, body, created_at, call').single();
    if (data) setMsgs((cur) => (cur.some((x) => x.id === data.id) ? cur : [...cur, data]));
  };

  return (
    <div className="gr-chat card">
      <div className="gr-chat-list">
        {msgs.length === 0 && <p className="muted small center">Room chat — say hi 👋</p>}
        {msgs.map((m) => (
          <p key={m.id} className={`gr-msg${m.sender_id === me.id ? ' mine' : ''}`}>
            <b>{pname(names[m.sender_id]) || '…'}</b> {m.body}
            {m.call && <Link className="btn small primary" to={`/chats/${convId}/call${m.call === 'video' ? '?video=1' : ''}`}>Join call</Link>}
            <span className="muted small"> {clockTime(m.created_at)}</span>
          </p>
        ))}
        <div ref={end} />
      </div>
      <form className="gr-chat-form" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Message the room" aria-label="Message the room" />
        <button className="icon-btn" aria-label="Send" disabled={!text.trim()}><SendIcon /></button>
      </form>
    </div>
  );
}
