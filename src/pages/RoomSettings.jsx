import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { callFunction, supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useRoom } from '../lib/rooms';
import Avatar from '../components/Avatar';

// Settings of the current room. Everyone sees the member list; room admins can
// rename the room, see/change its invite code, make others admins and delete the room.
export default function RoomSettings() {
  const { profile: me } = useAuth();
  const { room, isRoomAdmin, reload, setRoom } = useRoom();
  const navigate = useNavigate();
  const [members, setMembers] = useState(null);
  const [code, setCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [name, setName] = useState(room?.name ?? '');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!room) return;
    const { data } = await supabase
      .from('room_members')
      .select('role, joined_at, profile:profiles(id, username, display_name, avatar_path, is_admin)')
      .eq('room_id', room.id)
      .order('joined_at');
    setMembers((data ?? []).filter((m) => m.profile));
    if (isRoomAdmin) {
      const { data: c } = await supabase.rpc('room_get_code', { p_room: room.id });
      setCode(c ?? '');
    }
  }, [room, isRoomAdmin]);

  useEffect(() => { load(); setName(room?.name ?? ''); }, [load, room?.name]);

  if (!room) return null;

  const run = async (fn, okText) => {
    setMsg(''); setError('');
    try {
      await fn();
      if (okText) setMsg(okText);
    } catch (err) {
      setError(err.message);
    }
  };
  const rpc = async (fnName, args) => {
    const { error: e } = await supabase.rpc(fnName, args);
    if (e) throw e;
  };

  const saveCode = (e) => {
    e.preventDefault();
    run(async () => {
      await rpc('room_set_code', { p_room: room.id, p_code: newCode });
      setCode(newCode.trim());
      setNewCode('');
    }, 'Invite code changed. The old one no longer works; people already in the room stay in.');
  };

  const rename = (e) => {
    e.preventDefault();
    run(async () => {
      await rpc('room_rename', { p_room: room.id, p_name: name });
      await reload();
    }, 'Room renamed.');
  };

  const setAdmin = (m, admin) => run(async () => {
    await rpc('room_set_admin', { p_room: room.id, p_user: m.profile.id, p_admin: admin });
    await load();
  }, admin ? `${m.profile.display_name || m.profile.username} is now a room admin.` : 'Admin removed.');

  const remove = () => {
    if (!confirm(`Delete the room "${room.name}"?\n\nAll its posts, stories, reels and chats are deleted for everyone. `
      + 'People keep their accounts and their other rooms. This can\'t be undone.')) return;
    run(async () => {
      await callFunction('admin', { action: 'delete_room', room_id: room.id });
      const list = await reload();
      setRoom(list[0]?.id ?? null);
      navigate('/', { replace: true });
    });
  };

  const copy = () => navigator.clipboard?.writeText(code).then(() => setMsg('Invite code copied.'));

  return (
    <div className="page narrow">
      <h2>{room.name}</h2>
      {msg && <p className="alert ok">{msg}</p>}
      {error && <p className="alert">{error}</p>}

      {isRoomAdmin && (
        <section className="card stack">
          <h3>Invite code</h3>
          <p>
            Code: <code className="code">{code || '…'}</code>{' '}
            {code && <button type="button" className="btn small" onClick={copy}>Copy</button>}
          </p>
          <p className="muted small">
            New people sign up with this code and land in this room. Members of other rooms can enter it under
            Rooms → Join a room.
          </p>
          <form className="inline-form" onSubmit={saveCode}>
            <input value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="New code (6+ characters)"
              autoCapitalize="none" autoCorrect="off" minLength={6} required />
            <button className="btn primary">Change</button>
          </form>
        </section>
      )}

      {isRoomAdmin && (
        <section className="card stack">
          <h3>Room name</h3>
          <form className="inline-form" onSubmit={rename}>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
            <button className="btn primary">Save</button>
          </form>
        </section>
      )}

      <section className="section">
        <h3>Members ({members?.length ?? '…'})</h3>
        {!members ? <div className="spinner" /> : (
          <ul className="list">
            {members.map((m) => {
              const admin = m.role === 'admin' || m.profile.is_admin;
              return (
                <li key={m.profile.id} className="list-row">
                  <Avatar profile={m.profile} size={44} />
                  <span className="list-text">
                    <strong>{m.profile.display_name || m.profile.username}</strong>
                    <span className="muted small">
                      @{m.profile.username}{m.profile.is_admin ? ' · owner' : admin ? ' · room admin' : ''}
                    </span>
                  </span>
                  {isRoomAdmin && !admin && m.profile.id !== me.id && (
                    <button type="button" className="btn small" onClick={() => setAdmin(m, true)}>Make admin</button>
                  )}
                  {me.is_admin && admin && !m.profile.is_admin && (
                    <button type="button" className="btn small" onClick={() => setAdmin(m, false)}>Remove admin</button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {isRoomAdmin && !room.is_main && (
        <section className="card stack">
          <h3>Delete room</h3>
          <p className="muted small">Deletes everything in this room for everyone. People keep their accounts.</p>
          <button type="button" className="btn danger" onClick={remove}>Delete {room.name}</button>
        </section>
      )}
    </div>
  );
}
