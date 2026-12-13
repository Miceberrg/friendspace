import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { createRoom, joinRoom, useRoom } from '../lib/rooms';

// Switch rooms, create a room, or join one with its invite code.
// Also shown on its own (without the app around it) when someone isn't in any room.
export default function Rooms({ standalone = false }) {
  const { rooms, room, setRoom, reload } = useRoom();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const go = (id) => {
    setRoom(id);
    navigate('/', { replace: true });
  };

  async function create(e) {
    e.preventDefault();
    setError('');
    setBusy('create');
    try {
      const id = await createRoom(name.trim());
      await reload();
      setRoom(id);
      navigate('/room', { replace: true }); // show the new room's invite code straight away
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function join(e) {
    e.preventDefault();
    setError('');
    setBusy('join');
    try {
      const id = await joinRoom(code.trim());
      await reload();
      go(id);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <div className={standalone ? 'page narrow standalone-rooms' : 'page narrow'}>
      <h2>Rooms</h2>
      {standalone && (
        <p className="muted">You&apos;re not in any room right now. Join one with an invite code, or start your own.</p>
      )}
      {error && <p className="alert">{error}</p>}

      {rooms?.length > 0 && (
        <section className="section">
          <ul className="list">
            {rooms.map((r) => (
              <li key={r.id}>
                <button type="button" className={`list-row room-row${r.id === room?.id ? ' active' : ''}`} onClick={() => go(r.id)}>
                  <span className="room-dot" aria-hidden>{r.name.slice(0, 1).toUpperCase()}</span>
                  <span className="list-text">
                    <strong>{r.name}</strong>
                    <span className="muted small">
                      {r.member_count} {r.member_count === 1 ? 'member' : 'members'}
                      {r.my_role === 'admin' && ' · you are an admin'}
                    </span>
                  </span>
                  {r.id === room?.id && <span className="muted small">Open</span>}
                </button>
              </li>
            ))}
          </ul>
          {room && <Link className="btn" to="/room">Settings for {room.name}</Link>}
        </section>
      )}

      <section className="card stack">
        <h3>Join a room</h3>
        <p className="muted small">Got an invite code from a friend? Enter it to join their room.</p>
        <form className="inline-form" onSubmit={join}>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Invite code"
            autoCapitalize="none" autoCorrect="off" required />
          <button className="btn primary" disabled={busy === 'join'}>{busy === 'join' ? 'Joining…' : 'Join'}</button>
        </form>
      </section>

      <section className="card stack">
        <h3>Create a room</h3>
        <p className="muted small">
          A room is its own space with its own Everyone chat, feed, stories and reels. Only people who join
          with its invite code can see it. You&apos;ll be its admin.
        </p>
        <form className="inline-form" onSubmit={create}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Room name" maxLength={40} required />
          <button className="btn primary" disabled={busy === 'create'}>{busy === 'create' ? 'Creating…' : 'Create'}</button>
        </form>
      </section>
    </div>
  );
}
