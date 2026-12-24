import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { openDm } from '../lib/chats';
import { roomId } from '../lib/rooms';
import { timeAgo } from '../lib/format';
import Avatar from './Avatar';
import { CloseIcon, SendIcon } from './Icons';

// Statuses = Instagram-style notes: a short line above your picture, gone after 24 hours.
const load = (userId) => {
  let q = supabase.from('status_notes').select('user_id, body, created_at, profile:profiles(id, username, display_name, avatar_path)')
    .eq('room_id', roomId()).gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false });
  if (userId) q = q.eq('user_id', userId);
  return q.then(({ data }) => data ?? []);
};

export default function StatusBar() {
  const { profile: me } = useAuth();
  const [notes, setNotes] = useState(null);
  const [open, setOpen] = useState(null); // 'mine' or someone's note
  const refresh = useCallback(() => load().then(setNotes), []);
  useEffect(() => {
    refresh();
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    const t = setInterval(onVisible, 60000);
    return () => { document.removeEventListener('visibilitychange', onVisible); clearInterval(t); };
  }, [refresh]);
  if (!notes) return null;
  const mine = notes.find((n) => n.user_id === me.id);
  return (
    <>
      <div className="status-bar">
        <button type="button" className="status-item" onClick={() => setOpen('mine')}>
          <span className={`status-bubble${mine ? '' : ' empty'}`}>{mine?.body ?? 'Your status…'}</span>
          <Avatar profile={me} size={60} />
          <span className="small muted">You</span>
        </button>
        {notes.filter((n) => n.user_id !== me.id).map((n) => (
          <button key={n.user_id} type="button" className="status-item" onClick={() => setOpen(n)}>
            <span className="status-bubble">{n.body}</span>
            <Avatar profile={n.profile} size={60} />
            <span className="small muted">{n.profile?.display_name || n.profile?.username}</span>
          </button>
        ))}
      </div>
      {open === 'mine' && <EditStatus mine={mine} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); refresh(); }} />}
      {open && open !== 'mine' && <ReplySheet note={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function Sheet({ title, onClose, children }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="sheet-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="sheet stack" role="dialog" aria-modal="true" aria-label={title}>
        <div className="row between"><strong>{title}</strong>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><CloseIcon /></button></div>
        {children}
      </div>
    </div>
  );
}

function EditStatus({ mine, onClose, onSaved }) {
  const [text, setText] = useState(mine?.body ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(body) {
    setBusy(true);
    const { error: err } = await supabase.rpc('set_status', { p_room: roomId(), p_body: body });
    setBusy(false);
    if (err) return setError(err.message);
    onSaved();
  }
  return (
    <Sheet title="Your status" onClose={onClose}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); save(text); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={60} placeholder="What's on your mind?" aria-label="Your status" autoFocus />
        <p className="muted small">{60 - text.length} letters left · everyone in this room sees it for 24 hours</p>
        {error && <p className="error small">{error}</p>}
        <div className="row-buttons">
          {mine && <button type="button" className="btn" disabled={busy} onClick={() => save('')}>Remove</button>}
          <button className="btn primary" disabled={busy || !text.trim()}>{busy ? 'Saving…' : 'Share'}</button>
        </div>
      </form>
    </Sheet>
  );
}

function ReplySheet({ note, onClose }) {
  const { profile: me } = useAuth();
  const navigate = useNavigate();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const name = note.profile?.display_name || note.profile?.username;
  async function send(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const conv = await openDm(note.user_id);
      const { error: err } = await supabase.from('messages')
        .insert({ conversation_id: conv, sender_id: me.id, body: `💭 “${note.body}”\n${text.trim()}` });
      if (err) throw err;
      navigate(`/chats/${conv}`);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <Sheet title={name} onClose={onClose}>
      <p className="status-big">{note.body}</p>
      <p className="muted small">{timeAgo(note.created_at)}</p>
      <form className="row" onSubmit={send}>
        <input className="grow" value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder={`Reply to ${name}…`} aria-label="Reply" />
        <button className="icon-btn send" disabled={busy || !text.trim()} aria-label="Send reply"><SendIcon /></button>
      </form>
      {error && <p className="error small">{error}</p>}
    </Sheet>
  );
}

// The same note on someone's profile.
export function ProfileStatus({ userId }) {
  const [note, setNote] = useState(null);
  useEffect(() => { let on = true; setNote(null); load(userId).then((r) => on && setNote(r[0] ?? null)); return () => { on = false; }; }, [userId]);
  return note ? <p className="profile-status"><span className="status-bubble">{note.body}</span></p> : null;
}
