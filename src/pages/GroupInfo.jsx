import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { uploadChatImage, useChats } from '../lib/chats';
import Avatar from '../components/Avatar';
import MemberPicker from '../components/MemberPicker';
import { BackIcon } from '../components/Icons';

export default function GroupInfo() {
  const { id } = useParams();
  const { profile: me } = useAuth();
  const { refresh } = useChats();
  const navigate = useNavigate();
  const fileRef = useRef(null);

  const [conv, setConv] = useState(undefined);
  const [members, setMembers] = useState([]);
  const [name, setName] = useState('');
  const [adding, setAdding] = useState(false);
  const [toAdd, setToAdd] = useState([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data: c } = await supabase.from('conversations').select('*').eq('id', id).maybeSingle();
    if (!c || c.kind !== 'group') return setConv(null);
    const { data: m } = await supabase
      .from('conversation_members')
      .select('user_id, role, joined_at, profiles(id, username, display_name, avatar_path)')
      .eq('conversation_id', id)
      .order('joined_at');
    setConv(c);
    setName(c.name);
    setMembers(m ?? []);
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  if (conv === undefined) return <div className="page"><div className="spinner" /></div>;
  if (conv === null) return <div className="page"><p className="muted center">Group not found.</p></div>;

  const isAdmin = members.some((m) => m.user_id === me.id && m.role === 'admin');

  async function run(fn, okMsg) {
    setBusy(true);
    setMsg('');
    try {
      await fn();
      if (okMsg) setMsg(okMsg);
      await load();
      refresh();
    } catch (err) {
      setMsg(err.message || 'Something went wrong.');
    }
    setBusy(false);
  }

  const rename = (e) => {
    e.preventDefault();
    run(async () => {
      const { error } = await supabase.from('conversations').update({ name: name.trim() }).eq('id', id);
      if (error) throw error;
    }, 'Name saved.');
  };

  const changePhoto = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    run(async () => {
      const path = await uploadChatImage(id, me.id, file, 'group', 512);
      const { error } = await supabase.from('conversations').update({ avatar_path: path }).eq('id', id);
      if (error) throw error;
      // Remove the old picture if I uploaded it (otherwise it isn't mine to delete).
      if (conv.avatar_path?.split('/')[1] === me.id) await supabase.storage.from('chat-media').remove([conv.avatar_path]);
    }, 'Picture updated.');
  };

  const removeMember = (m) => {
    if (!confirm(`Remove ${m.profiles.display_name || m.profiles.username} from the group?`)) return;
    run(async () => {
      const { error } = await supabase.rpc('remove_group_member', { c: id, p_user: m.user_id });
      if (error) throw error;
    });
  };

  const addPeople = () =>
    run(async () => {
      const { error } = await supabase.rpc('add_group_members', { c: id, p_members: toAdd });
      if (error) throw error;
      setAdding(false);
      setToAdd([]);
    }, 'Added.');

  async function leave() {
    if (!confirm('Leave this group? You will stop seeing its messages.')) return;
    const { error } = await supabase.rpc('remove_group_member', { c: id, p_user: me.id });
    if (error) return setMsg(error.message);
    await refresh();
    navigate('/chats', { replace: true });
  }

  return (
    <div className="page narrow">
      <div className="page-head">
        <Link to={`/chats/${id}`} className="icon-btn" aria-label="Back to chat"><BackIcon /></Link>
        <h2 className="grow">Group info</h2>
      </div>

      <div className="group-hero">
        <button type="button" className="plain" disabled={!isAdmin || busy} onClick={() => fileRef.current.click()}
          aria-label="Change group picture">
          <Avatar bucket="chat-media" path={conv.avatar_path} name={conv.name} size={96} />
        </button>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={changePhoto} />
        {isAdmin ? (
          <form className="inline-form" onSubmit={rename}>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} aria-label="Group name" />
            <button className="btn" disabled={busy || !name.trim() || name.trim() === conv.name}>Save</button>
          </form>
        ) : (
          <h2>{conv.name}</h2>
        )}
        {isAdmin && <p className="muted small">Tap the picture to change it.</p>}
      </div>

      {msg && <p className="alert">{msg}</p>}

      <section className="section">
        <div className="page-head">
          <h3 className="grow">{members.length} members</h3>
          {isAdmin && !adding && <button className="btn small" onClick={() => setAdding(true)}>Add people</button>}
        </div>

        {adding && (
          <div className="card stack">
            <MemberPicker selected={toAdd} onChange={setToAdd} exclude={members.map((m) => m.user_id)} />
            <div className="row-buttons">
              <button className="btn" onClick={() => { setAdding(false); setToAdd([]); }}>Cancel</button>
              <button className="btn primary" disabled={!toAdd.length || busy} onClick={addPeople}>
                Add {toAdd.length || ''}
              </button>
            </div>
          </div>
        )}

        <ul className="list">
          {members.map((m) => (
            <li key={m.user_id} className="list-row">
              <Link to={`/u/${m.profiles.username}`} className="list-row plain grow">
                <Avatar profile={m.profiles} size={44} />
                <span className="list-text">
                  <strong>{m.user_id === me.id ? 'You' : m.profiles.display_name || m.profiles.username}</strong>
                  <span className="muted small">@{m.profiles.username}{m.role === 'admin' && ' · group admin'}</span>
                </span>
              </Link>
              {isAdmin && m.user_id !== me.id && (
                <button className="btn small danger" disabled={busy} onClick={() => removeMember(m)}>Remove</button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <div className="section">
        <button className="btn danger" onClick={leave}>Leave group</button>
      </div>
    </div>
  );
}
