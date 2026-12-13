import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { compressAvatar } from '../lib/media';
import Avatar from '../components/Avatar';

export default function EditProfile() {
  const { profile, refreshProfile, signOut } = useAuth();
  const navigate = useNavigate();
  const fileRef = useRef(null);

  const [name, setName] = useState(profile.display_name);
  const [bio, setBio] = useState(profile.bio);
  const [priv, setPriv] = useState({ birthdate: '', show_birthdate: false, gender: '', show_gender: false });
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pw, setPw] = useState({ next: '', confirm: '' });
  const [pwMsg, setPwMsg] = useState('');

  useEffect(() => {
    supabase
      .from('profile_private')
      .select('birthdate, show_birthdate, gender, show_gender')
      .eq('id', profile.id)
      .maybeSingle()
      .then(({ data }) => data && setPriv({ ...data, birthdate: data.birthdate ?? '', gender: data.gender ?? '' }));
  }, [profile.id]);

  async function changePhoto(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    setBusy(true);
    try {
      const blob = await compressAvatar(file);
      const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
      // New file name each time so phones don't show the old cached picture.
      const path = `${profile.id}/avatar-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage.from('avatars').upload(path, blob, { contentType: blob.type });
      if (upErr) throw upErr;
      const old = profile.avatar_path;
      const { error: dbErr } = await supabase.from('profiles').update({ avatar_path: path }).eq('id', profile.id);
      if (dbErr) throw dbErr;
      if (old) await supabase.storage.from('avatars').remove([old]);
      await refreshProfile();
      setMsg('Photo updated.');
    } catch (err) {
      setError(err.message || 'Could not upload the photo.');
    }
    setBusy(false);
  }

  async function removePhoto() {
    if (!profile.avatar_path) return;
    setBusy(true);
    await supabase.from('profiles').update({ avatar_path: null }).eq('id', profile.id);
    await supabase.storage.from('avatars').remove([profile.avatar_path]);
    await refreshProfile();
    setBusy(false);
  }

  async function save(e) {
    e.preventDefault();
    setMsg('');
    setError('');
    setBusy(true);
    const { error: e1 } = await supabase
      .from('profiles')
      .update({ display_name: name.trim(), bio: bio.trim() })
      .eq('id', profile.id);
    const { error: e2 } = await supabase
      .from('profile_private')
      .update({
        birthdate: priv.birthdate || null,
        show_birthdate: priv.show_birthdate,
        gender: priv.gender.trim() || null,
        show_gender: priv.show_gender,
      })
      .eq('id', profile.id);
    setBusy(false);
    if (e1 || e2) return setError((e1 || e2).message);
    await refreshProfile();
    navigate(`/u/${profile.username}`);
  }

  async function changePassword(e) {
    e.preventDefault();
    setPwMsg('');
    if (pw.next.length < 8) return setPwMsg('Password must be at least 8 characters.');
    if (pw.next !== pw.confirm) return setPwMsg("Passwords don't match.");
    const { error } = await supabase.auth.updateUser({ password: pw.next });
    setPwMsg(error ? error.message : 'Password changed.');
    if (!error) setPw({ next: '', confirm: '' });
  }

  return (
    <div className="page narrow">
      <h2>Edit profile</h2>

      <div className="photo-row">
        <Avatar profile={profile} size={88} />
        <div className="stack">
          <button type="button" className="btn" onClick={() => fileRef.current.click()} disabled={busy}>
            {busy ? 'Working…' : 'Change photo'}
          </button>
          {profile.avatar_path && (
            <button type="button" className="btn ghost" onClick={removePhoto} disabled={busy}>Remove photo</button>
          )}
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={changePhoto} />
        </div>
      </div>

      <form className="stack" onSubmit={save}>
        <label>
          Username
          <input value={`@${profile.username}`} disabled />
        </label>
        <label>
          Name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} />
        </label>
        <label>
          Bio
          <textarea value={bio} onChange={(e) => setBio(e.target.value)} maxLength={300} rows={3} />
          <span className="muted small right">{bio.length}/300</span>
        </label>

        <fieldset>
          <legend>Optional details</legend>
          <p className="muted small">Hidden from everyone unless you switch them on.</p>
          <label>
            Birthday
            <input type="date" value={priv.birthdate} onChange={(e) => setPriv({ ...priv, birthdate: e.target.value })} />
          </label>
          <label className="toggle">
            <input type="checkbox" checked={priv.show_birthdate}
              onChange={(e) => setPriv({ ...priv, show_birthdate: e.target.checked })} />
            Show my birthday to members (they'll get a reminder on the day)
          </label>
          <label>
            Gender
            <input value={priv.gender} maxLength={40} onChange={(e) => setPriv({ ...priv, gender: e.target.value })} />
          </label>
          <label className="toggle">
            <input type="checkbox" checked={priv.show_gender}
              onChange={(e) => setPriv({ ...priv, show_gender: e.target.checked })} />
            Show my gender on my profile
          </label>
        </fieldset>

        {msg && <p className="ok">{msg}</p>}
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy}>Save</button>
      </form>

      <form className="stack section" onSubmit={changePassword}>
        <h3>Change password</h3>
        <input type="password" placeholder="New password" autoComplete="new-password" value={pw.next}
          onChange={(e) => setPw({ ...pw, next: e.target.value })} />
        <input type="password" placeholder="Repeat new password" autoComplete="new-password" value={pw.confirm}
          onChange={(e) => setPw({ ...pw, confirm: e.target.value })} />
        {pwMsg && <p className="muted">{pwMsg}</p>}
        <button className="btn">Change password</button>
      </form>

      <div className="section">
        <button className="btn danger" onClick={signOut}>Log out</button>
      </div>
    </div>
  );
}
