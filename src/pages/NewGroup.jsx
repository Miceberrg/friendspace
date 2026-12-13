import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { uploadChatImage, useChats } from '../lib/chats';
import { roomId } from '../lib/rooms';
import MemberPicker from '../components/MemberPicker';
import Avatar from '../components/Avatar';

export default function NewGroup() {
  const { profile } = useAuth();
  const { refresh } = useChats();
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const [name, setName] = useState('');
  const [members, setMembers] = useState([]);
  const [photo, setPhoto] = useState(null); // { file, preview }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  function pickPhoto(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) setPhoto({ file, preview: URL.createObjectURL(file) });
  }

  async function create(e) {
    e.preventDefault();
    setError('');
    if (!name.trim()) return setError('Give the group a name.');
    if (members.length === 0) return setError('Pick at least one person.');
    setBusy(true);
    try {
      const { data: id, error: err } = await supabase.rpc('create_group', { p_name: name, p_members: members, p_room: roomId() });
      if (err) throw err;
      if (photo) {
        // The picture can only be uploaded once the group exists (it's stored inside the group's folder).
        const path = await uploadChatImage(id, profile.id, photo.file, 'group', 512);
        await supabase.from('conversations').update({ avatar_path: path }).eq('id', id);
      }
      await refresh();
      navigate(`/chats/${id}`, { replace: true });
    } catch (err) {
      setError(err.message || 'Could not create the group.');
      setBusy(false);
    }
  }

  return (
    <form className="page narrow stack" onSubmit={create}>
      <h2>New group</h2>
      <div className="photo-row">
        <button type="button" className="plain" onClick={() => fileRef.current.click()} aria-label="Choose group picture">
          <Avatar src={photo?.preview} name={name || 'G'} size={72} />
        </button>
        <label className="grow">
          Group name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. Weekend plans" />
        </label>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickPhoto} />
      </div>

      <h3>Add people {members.length > 0 && <span className="muted">({members.length})</span>}</h3>
      <MemberPicker selected={members} onChange={setMembers} exclude={[profile.id]} />

      {error && <p className="error">{error}</p>}
      <div className="sticky-actions">
        <button className="btn primary wide" disabled={busy}>{busy ? 'Creating…' : 'Create group'}</button>
      </div>
    </form>
  );
}
