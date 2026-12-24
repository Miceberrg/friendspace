import { useEffect, useState } from 'react';
import { APP_NAME } from '../config';
import { enablePush, pushState } from '../lib/notifications';

// Right after login: a clear "Turn on notifications" step on devices that don't have them yet.
// "Later" asks again after 3 days. Turning them off yourself on the notifications screen also counts as an answer.
const KEY = 'fs-push-ask-after';
export const dontAskPushFor = (days) => localStorage.setItem(KEY, String(Date.now() + days * 864e5));

export default function PushPrompt() {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (Date.now() < Number(localStorage.getItem(KEY) || 0)) return undefined;
    let on = true;
    pushState().then((s) => on && setState(s)).catch(() => {});
    return () => { on = false; };
  }, []);
  if (state !== 'off' && state !== 'ios-install') return null;

  const later = () => { dontAskPushFor(3); setState(null); };
  async function turnOn() {
    setBusy(true);
    setError('');
    try {
      await enablePush();
      setState(null);
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }
  return (
    <div className="sheet-back">
      <div className="sheet stack center" role="dialog" aria-modal="true" aria-label="Turn on notifications">
        <span className="push-bell" aria-hidden>🔔</span>
        <h3>Turn on notifications</h3>
        {state === 'ios-install' ? (
          <p className="muted">On iPhone, notifications only work from the Home Screen app. In Safari tap <strong>Share</strong> → <strong>Add to
            Home Screen</strong>, then open {APP_NAME} from there and log in.</p>
        ) : (
          <p className="muted">Without them you'll miss messages and calls from your friends when {APP_NAME} is closed. You can mute any chat.</p>
        )}
        {error && <p className="error small">{error}</p>}
        {state === 'off' && <button className="btn primary full" onClick={turnOn} disabled={busy}>{busy ? 'Working…' : 'Turn on'}</button>}
        <button className="btn full" onClick={later} disabled={busy}>{state === 'off' ? 'Later' : 'OK'}</button>
      </div>
    </div>
  );
}
