import { useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase, usernameToEmail } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { APP_NAME } from '../config';
import { isNativeApp } from '../lib/native';
import { APK_URL } from '../components/InstallBanner';

export default function Login() {
  const { notice, clearNotice } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError('');
    clearNotice();
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({
      email: usernameToEmail(username),
      password,
    });
    setBusy(false);
    if (error) setError('Wrong username or password.');
  }

  return (
    <div className="auth-page">
      <form className="card auth-card" onSubmit={submit}>
        <img src="/icon.svg" alt="" className="auth-logo" />
        <h1>{APP_NAME}</h1>
        <p className="muted">Members only. Log in to continue.</p>
        {notice && <p className="alert">{notice}</p>}
        <label>
          Username
          <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username"
            autoCapitalize="none" autoCorrect="off" spellCheck="false" required />
        </label>
        <label>
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password" required />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Logging in…' : 'Log in'}</button>
        <p className="muted small">New here?</p>
        <Link className="btn" to="/join">Join with an invite code</Link>
        <p className="muted small">Forgot your password? Ask the admin to reset it.</p>
        {!isNativeApp && /android/i.test(navigator.userAgent) && (
          <p className="small"><a href={APK_URL} download="Friendspace.apk">📲 Get the Android app</a></p>
        )}
      </form>
    </div>
  );
}
