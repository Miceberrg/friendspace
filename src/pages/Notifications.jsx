import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { disablePush, enablePush, pushState, useNotifications } from '../lib/notifications';
import { dontAskPushFor } from '../components/PushPrompt';
import { useSignedUrl } from '../lib/storage';
import { timeAgo } from '../lib/format';
import Avatar from '../components/Avatar';

// Likes and story views of the same thing are grouped: "Sara and 3 others liked your post".
const GROUPED = new Set(['post_like', 'reel_like', 'story_view']);
// "Sara and 2 others started following you" (follows grouped together, not per post)
const groupKey = (n) => (n.kind === 'follow' ? 'follow' : `${n.kind}:${n.post_id ?? n.reel_id ?? n.story_id}`);

function group(rows) {
  const out = [];
  const byKey = new Map();
  for (const n of rows) {
    const key = GROUPED.has(n.kind) || n.kind === 'follow' ? groupKey(n) : `one:${n.id}`;
    const g = byKey.get(key);
    if (g) {
      g.others.push(n);
      if (!n.read_at) g.unread = true;
    } else {
      const item = { ...n, others: [], unread: !n.read_at };
      byKey.set(key, item);
      out.push(item);
    }
  }
  return out;
}

function describe(n) {
  const extra = n.others.length;
  const who = (
    <>
      <strong>{n.actor?.username ?? 'someone'}</strong>
      {extra > 0 && <> and {extra === 1 ? <strong>{n.others[0].actor?.username}</strong> : `${extra} others`}</>}
    </>
  );
  switch (n.kind) {
    case 'post_like': return [<>{who} liked your post.</>, `/p/${n.post_id}`];
    case 'post_comment': return [<>{who} commented: {n.snippet}</>, `/p/${n.post_id}`];
    case 'reel_like': return [<>{who} liked your reel.</>, `/reels/${n.reel_id}`];
    case 'reel_comment': return [<>{who} commented on your reel: {n.snippet}</>, `/reels/${n.reel_id}`];
    case 'reel_share': return [<>{who} shared your reel.</>, `/reels/${n.reel_id}`];
    case 'group_add': return [<>{who} added you to <strong>{n.conv?.name ?? 'a group'}</strong>.</>, `/chats/${n.conversation_id}`];
    case 'story_view': return [<>{who} viewed your story.</>, `/stories/${n.user_id}`];
    case 'mention': return [<>{who} mentioned you{n.conv?.name ? <> in <strong>{n.conv.name}</strong></> : null}: {n.snippet}</>,
      n.conversation_id ? `/chats/${n.conversation_id}` : n.post_id ? `/p/${n.post_id}` : `/reels/${n.reel_id}`];
    case 'follow': return [<>{who} started following you.</>, `/u/${n.actor?.username}`];
    case 'new_post': return [<>{who} posted{n.snippet ? <>: {n.snippet}</> : ' a photo.'}</>, `/p/${n.post_id}`];
    case 'new_reel': return [<>{who} posted a reel{n.snippet ? <>: {n.snippet}</> : '.'}</>, `/reels/${n.reel_id}`];
    case 'birthday': return [<>It's <strong>{n.actor?.display_name || n.actor?.username}</strong>'s birthday today 🎂</>, `/u/${n.actor?.username}`];
    case 'game_invite': return [<>{who} challenged you to {n.snippet === 'checkers' ? 'checkers' : 'chess'} ♟</>, `/games/${n.game_id}`];
    case 'tournament_match': return [<>🏆 Your tournament match vs {who} is ready{n.snippet ? ` (${n.snippet})` : ''}</>, `/games/${n.game_id}`];
    case 'game_turn': return [<>Your move vs {who} ({n.snippet === 'checkers' ? 'checkers' : 'chess'})</>, `/games/${n.game_id}`];
    case 'event_new': return [<>📅 {who} planned an event: <strong>{n.snippet}</strong></>, '/events'];
    case 'event_reminder': return [<>📅 {n.snippet}</>, '/events'];
    default: return [who, '/'];
  }
}

function Thumb({ n }) {
  const bucket = n.post ? 'posts' : n.reel ? 'reels' : null;
  const path = n.post?.image_paths?.[0] ?? n.reel?.poster_path ?? null;
  const url = useSignedUrl(bucket, path);
  if (!bucket) return null;
  return <span className="notif-thumb">{url && <img src={url} alt="" />}</span>;
}

function PushCard() {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { pushState().then(setState).catch(() => setState('unsupported')); }, []);

  async function toggle() {
    setBusy(true);
    setError('');
    try {
      if (state === 'on') { await disablePush(); dontAskPushFor(60); }
      else await enablePush();
      setState(await pushState());
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  }

  if (!state) return null;
  return (
    <section className="card stack push-card">
      <strong>Phone notifications</strong>
      {state === 'ios-install' && (
        <p className="muted small">
          On iPhone, notifications only work from the Home Screen app: tap <strong>Share</strong> →{' '}
          <strong>Add to Home Screen</strong>, open Friendspace from there, then come back here.
        </p>
      )}
      {state === 'insecure' && (
        <p className="muted small">Phone notifications need the app's secure (https) web address. They'll work here once the app is online.</p>
      )}
      {state === 'unsupported' && <p className="muted small">This browser can't show notifications. Try Chrome, Edge, Firefox or Safari.</p>}
      {state === 'denied' && (
        <p className="muted small">Notifications are blocked for this site. Allow them in your browser's site settings, then reload.</p>
      )}
      {(state === 'on' || state === 'off') && (
        <>
          <p className="muted small">
            {state === 'on'
              ? 'On for this device. You can mute a single chat with the bell in that chat.'
              : 'Get a buzz for messages, likes, comments, shares, story views and birthdays.'}
          </p>
          <button className={`btn ${state === 'on' ? '' : 'primary'}`} onClick={toggle} disabled={busy}>
            {busy ? 'Working…' : state === 'on' ? 'Turn off on this device' : 'Turn on notifications'}
          </button>
        </>
      )}
      {error && <p className="error small">{error}</p>}
    </section>
  );
}

export default function Notifications() {
  const { profile: me } = useAuth();
  const { refresh } = useNotifications();
  const [items, setItems] = useState(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const { data } = await supabase
        .from('notifications')
        .select('*, actor:profiles!notifications_actor_id_fkey(username, display_name, avatar_path), post:posts(image_paths), reel:reels(poster_path), conv:conversations(name)')
        .eq('user_id', me.id)
        .order('id', { ascending: false })
        .limit(150);
      if (!alive) return;
      setItems(group(data ?? []));
      await supabase.rpc('mark_notifications_read');
      refresh();
    })();
    return () => { alive = false; };
  }, [me.id, refresh]);

  return (
    <div className="page narrow">
      <h2>Notifications</h2>
      <PushCard />
      {items === null ? (
        <div className="spinner" />
      ) : items.length === 0 ? (
        <p className="muted center">Nothing yet. Likes, comments and more will show up here.</p>
      ) : (
        <ul className="list">
          {items.map((n) => {
            const [text, to] = describe(n);
            return (
              <li key={n.id}>
                <Link to={to} className={`list-row notif${n.unread ? ' unread' : ''}`}>
                  <Avatar profile={n.actor} size={44} />
                  <span className="list-text">
                    <span>{text}</span>
                    <span className="muted small">{timeAgo(n.created_at)}</span>
                  </span>
                  <Thumb n={n} />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
