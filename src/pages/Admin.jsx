import { useCallback, useEffect, useState } from 'react';
import { callFunction, supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import Avatar from '../components/Avatar';

export default function Admin() {
  const { profile: me } = useAuth();
  const [code, setCode] = useState('');
  const [newCode, setNewCode] = useState('');
  const [codeMsg, setCodeMsg] = useState('');
  const [members, setMembers] = useState([]);
  const [msg, setMsg] = useState('');
  const [reelUse, setReelUse] = useState(null);
  const [push, setPush] = useState(null); // user id -> { devices, app_devices }
  const [backup, setBackup] = useState(undefined);
  const [backing, setBacking] = useState(false);
  const [backupMsg, setBackupMsg] = useState('');

  const loadBackup = () => supabase.rpc('admin_backup_status').then(({ data }) => setBackup(data ?? null));
  useEffect(() => {
    supabase.rpc('admin_push_status').then(({ data }) => data && setPush(Object.fromEntries(data.map((r) => [r.user_id, r]))));
    loadBackup();
  }, []);

  async function backupNow() {
    setBacking(true);
    setBackupMsg('');
    try {
      const r = await callFunction('backup', {});
      setBackupMsg(r.files_left ? `Saved. ${r.files_left} photos are left for the next run: tap again to continue.` : 'Backup saved.');
    } catch (err) {
      setBackupMsg(err.message);
    }
    loadBackup();
    setBacking(false);
  }

  useEffect(() => {
    supabase.rpc('admin_reel_storage').then(({ data }) => setReelUse(data?.[0] ?? null));
  }, []);

  const loadMembers = useCallback(async () => {
    const { data } = await supabase
      .from('profiles')
      .select('id, username, display_name, avatar_path, is_admin, created_at')
      .order('created_at');
    setMembers(data ?? []);
  }, []);

  useEffect(() => {
    supabase.rpc('admin_get_invite_code').then(({ data }) => setCode(data ?? ''));
    loadMembers();
  }, [loadMembers]);

  async function saveCode(e) {
    e.preventDefault();
    setCodeMsg('');
    const { error } = await supabase.rpc('admin_set_invite_code', { new_code: newCode });
    if (error) return setCodeMsg(error.message);
    setCode(newCode.trim());
    setNewCode('');
    setCodeMsg('Invite code changed. The old one no longer works.');
  }

  async function remove(m) {
    if (!confirm(`Remove @${m.username}? Their account and photos will be deleted. This can't be undone.`)) return;
    setMsg('');
    try {
      await callFunction('admin', { action: 'remove_member', user_id: m.id });
      setMsg(`@${m.username} was removed.`);
      loadMembers();
    } catch (err) {
      setMsg(err.message);
    }
  }

  async function resetPassword(m) {
    const pw = prompt(`New password for @${m.username} (at least 8 characters):`);
    if (!pw) return;
    setMsg('');
    try {
      await callFunction('admin', { action: 'reset_password', user_id: m.id, new_password: pw });
      setMsg(`Password for @${m.username} changed. Tell them the new one privately.`);
    } catch (err) {
      setMsg(err.message);
    }
  }

  return (
    <div className="page narrow">
      <h2>Admin</h2>

      <section className="card stack">
        <h3>Main room invite code</h3>
        <p>
          Current code: <code className="code">{code || '…'}</code>
        </p>
        <p className="muted small">
          Share it only with people you want in. Change it any time; existing members stay in. Other rooms have
          their own codes (tap the room name at the top → Settings).
        </p>
        <form className="inline-form" onSubmit={saveCode}>
          <input value={newCode} onChange={(e) => setNewCode(e.target.value)} placeholder="New code (6+ characters)"
            autoCapitalize="none" autoCorrect="off" minLength={6} required />
          <button className="btn primary">Change</button>
        </form>
        {codeMsg && <p className="muted">{codeMsg}</p>}
      </section>

      <section className="card stack">
        <h3>Reel video storage (Backblaze, free 10 GB)</h3>
        {reelUse ? (
          <>
            <div className="meter"><span style={{ width: `${Math.min(100, (reelUse.used_bytes / (9.5 * 1024 ** 3)) * 100)}%` }} /></div>
            <p className="small">
              {(reelUse.used_bytes / 1024 ** 3).toFixed(2)} GB of 9.5 GB used · {reelUse.reel_count} reels
            </p>
            <p className="muted small">At 9.5 GB new reels are blocked until some are deleted, so it never costs money.</p>
          </>
        ) : <p className="muted small">…</p>}
      </section>

      <section className="card stack">
        <h3>Backup</h3>
        <p className="small">
          {backup === undefined ? '…' : backup
            ? `Last backup: ${new Date(backup.at).toLocaleString()} · ${backup.rows} rows and ${backup.files} photos/voice messages · ${(backup.bytes / 1024 ** 2).toFixed(1)} MB`
            : 'No backup yet.'}
        </p>
        <p className="muted small">Runs by itself early every Friday into your private Backblaze storage. The last 4 are kept.</p>
        <button className="btn" onClick={backupNow} disabled={backing}>{backing ? 'Backing up…' : 'Back up now'}</button>
        {backupMsg && <p className="muted small">{backupMsg}</p>}
      </section>

      <section className="section">
        <h3>Members ({members.length})</h3>
        {push && <p className="muted small">{members.filter((m) => push[m.id]?.devices).length} of {members.length} have phone notifications on.</p>}
        {msg && <p className="alert">{msg}</p>}
        <ul className="list">
          {members.map((m) => (
            <li key={m.id} className="list-row">
              <Avatar profile={m} size={44} />
              <span className="list-text">
                <strong>{m.display_name || m.username}</strong>
                <span className="muted small">@{m.username}{m.is_admin && ' · admin'}</span>
                {push && <span className="muted small">{push[m.id]?.devices
                  ? `🔔 On${push[m.id].app_devices ? ' (Android app)' : ''}` : '🔕 Notifications off'}</span>}
              </span>
              {m.id !== me.id && (
                <span className="row-buttons">
                  <button className="btn small" onClick={() => resetPassword(m)}>Reset password</button>
                  <button className="btn small danger" onClick={() => remove(m)}>Remove</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
