import { useState } from 'react';
import { Link } from 'react-router-dom';
import { callFunction, supabase, usernameToEmail, USERNAME_RE } from '../lib/supabase';
import { APP_NAME } from '../config';

export default function Signup() {
  const [form, setForm] = useState({ invite: '', username: '', name: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  async function submit(e) {
    e.preventDefault();
    setError('');
    const username = form.username.trim().toLowerCase();
    if (!USERNAME_RE.test(username)) return setError('Username: 3–20 characters, only letters, numbers, _ or .');
    if (form.password.length < 8) return setError('Password must be at least 8 characters.');
    if (form.password !== form.confirm) return setError("Passwords don't match.");

    setBusy(true);
    try {
      await callFunction('signup', {
        invite_code: form.invite,
        username,
        display_name: form.name,
        password: form.password,
      });
      const { error } = await supabase.auth.signInWithPassword({
        email: usernameToEmail(username),
        password: form.password,
      });
      if (error) throw error;
      // Logged in: the app switches to the home screen automatically.
    } catch (err) {
      setError(err.message || 'Something went wrong.');
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <form className="card auth-card" onSubmit={submit}>
        <img src="/icon.svg" alt="" className="auth-logo" />
        <h1>Join {APP_NAME}</h1>
        <p className="muted">You need the invite code from the admin.</p>
        <label>
          Invite code
          <input value={form.invite} onChange={set('invite')} autoCapitalize="none" autoCorrect="off" required />
        </label>
        <label>
          Username <span className="muted small">(you log in with this, can't be changed)</span>
          <input value={form.username} onChange={set('username')} autoComplete="username"
            autoCapitalize="none" autoCorrect="off" spellCheck="false" required />
        </label>
        <label>
          Your name
          <input value={form.name} onChange={set('name')} maxLength={50} autoComplete="name" />
        </label>
        <label>
          Password
          <input type="password" value={form.password} onChange={set('password')} autoComplete="new-password" required />
        </label>
        <label>
          Repeat password
          <input type="password" value={form.confirm} onChange={set('confirm')} autoComplete="new-password" required />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
        <p className="muted small">
          Already a member? <Link to="/login">Log in</Link>
        </p>
      </form>
    </div>
  );
}
