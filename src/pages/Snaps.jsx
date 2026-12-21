import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { dhakaDay, snapFriends, useSnaps } from '../lib/snaps';
import { timeAgo } from '../lib/format';
import Avatar from '../components/Avatar';
import { CameraIcon } from '../components/Icons';

// What the little square next to a friend means (like Snapchat):
//   filled = new snap for you · hollow = you opened theirs · arrow = what happened to the one you sent.
function status(p) {
  if (p.new_count > 0) {
    return { icon: '■', cls: 'new', text: p.new_count > 1 ? `${p.new_count} new snaps` : 'New snap', at: p.last_received_at };
  }
  if (p.can_replay) return { icon: '↻', cls: 'replay', text: 'Tap to replay', at: p.last_received_at };
  const sentLast = p.last_sent_at && (!p.last_received_at || p.last_sent_at > p.last_received_at);
  if (sentLast) {
    const t = { delivered: 'Delivered', opened: 'Opened', replayed: 'Replayed' }[p.last_sent_status] ?? 'Sent';
    return { icon: p.last_sent_status === 'delivered' ? '➤' : '▷', cls: `sent ${p.last_sent_status}`, text: t, at: p.last_sent_at };
  }
  if (p.last_received_at) return { icon: '□', cls: 'received', text: 'Received', at: p.last_received_at };
  return { icon: '', cls: 'none', text: 'Tap to snap', at: null };
}

export default function Snaps() {
  const { profile: me } = useAuth();
  const { refresh } = useSnaps();
  const navigate = useNavigate();
  const [people, setPeople] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    snapFriends().then(setPeople).catch((e) => setError(e.message));
    refresh();
  }, [refresh]);

  useEffect(() => {
    load();
    // New snaps for me, and "Opened" on snaps I sent, show up live.
    const ch = supabase
      .channel(`snap-list:${me.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'snap_recipients' }, load)
      .subscribe();
    const again = setInterval(load, 60_000); // the 10-minute replay window runs out on its own
    return () => { supabase.removeChannel(ch); clearInterval(again); };
  }, [me.id, load]);

  const yesterday = dhakaDay(-1);

  return (
    <div className="page narrow">
      <div className="snaps-head">
        <h2>Snaps</h2>
        <Link className="btn primary" to="/snaps/new"><CameraIcon /> New snap</Link>
      </div>
      <p className="muted small">
        Snaps disappear after they're opened (you can replay each one once). 🔥 = days in a row you&apos;ve both snapped.
      </p>
      {error && <p className="alert">{error}</p>}
      {people === null ? <div className="spinner" /> : people.length === 0 ? (
        <p className="muted center">Nobody else in this room yet.</p>
      ) : (
        <ul className="list">
          {people.map((p) => {
            const s = status(p);
            const open = p.new_count > 0 || p.can_replay;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  className="list-row snap-row"
                  onClick={() => navigate(open ? `/snaps/view/${p.id}` : `/snaps/new?to=${p.id}`)}
                >
                  <Avatar profile={p} size={46} />
                  <span className="list-text">
                    <strong>{p.display_name || p.username}</strong>
                    <span className={`snap-status ${s.cls}`}>
                      {s.icon && <i aria-hidden>{s.icon}</i>} {s.text}{s.at && <span className="muted"> · {timeAgo(s.at)}</span>}
                    </span>
                  </span>
                  {p.streak > 0 && (
                    <span className="streak" title={`${p.streak} days in a row`}>
                      🔥{p.streak}{p.streak_last === yesterday && <span title="Snap today to keep it"> ⌛</span>}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
