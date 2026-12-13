import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useChats, convTitle } from '../lib/chats';
import { useSignedUrl } from '../lib/storage';
import { deleteReel, nearbyVideoUrl, setReelLiked, shareReel } from '../lib/reels';
import { timeAgo } from '../lib/format';
import Avatar, { ConvAvatar } from './Avatar';
import { MentionField, MentionText } from './Mentions';
import { ChatIcon, CloseIcon, HeartIcon, MoreIcon, SendIcon, ShareIcon, VolumeIcon } from './Icons';

// One full-screen reel. `url` is the video link (only given to reels near the screen,
// so we don't download videos nobody watches — Backblaze downloads are limited).
export default function ReelItem({ reel, url, active, next, muted, onToggleMute, onDeleted, onChange }) {
  // If the nearby (Cloudflare) route ever fails, fall back to the direct Backblaze link.
  const [direct, setDirect] = useState(false);
  const { profile: me } = useAuth();
  const videoRef = useRef(null);
  const posterUrl = useSignedUrl('reels', reel.poster_path);
  const [paused, setPaused] = useState(false);
  const [sheet, setSheet] = useState(null); // 'comments' | 'share' | 'menu'
  const [expanded, setExpanded] = useState(false);
  const [error, setError] = useState('');

  // Play only the reel on screen.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (active && url && !paused && !sheet) {
      v.play().catch(() => {
        if (!v.muted) { v.muted = true; v.play().catch(() => {}); }
      });
    } else {
      v.pause();
    }
  }, [active, url, paused, sheet]);

  useEffect(() => {
    if (!active) {
      setPaused(false);
      if (videoRef.current) videoRef.current.currentTime = 0;
    }
  }, [active]);

  async function toggleLike() {
    const liked = !reel.liked_by_me;
    onChange({ ...reel, liked_by_me: liked, like_count: reel.like_count + (liked ? 1 : -1) });
    try {
      await setReelLiked(reel.id, me.id, liked);
    } catch {
      onChange(reel); // undo
    }
  }

  async function remove() {
    if (!confirm('Delete this reel? This cannot be undone.')) return;
    try {
      await deleteReel(reel.id);
      onDeleted(reel.id);
    } catch (err) {
      setError(err.message);
    }
  }

  const canDelete = reel.author_id === me.id || me.is_admin;

  return (
    <article className="reel">
      <div className="reel-media" onClick={() => setPaused((p) => !p)}>
        {posterUrl && <img className="reel-poster" src={posterUrl} alt="" />}
        {url && (
          <video ref={videoRef} src={direct ? url : nearbyVideoUrl(url)} loop playsInline muted={muted}
            preload={active || next ? 'auto' : 'metadata'} poster={posterUrl || undefined}
            onError={() => setDirect(true)} />
        )}
        {paused && <span className="reel-paused" aria-hidden>▶</span>}
      </div>

      <button className="reel-mute icon-btn light" onClick={onToggleMute} aria-label={muted ? 'Sound on' : 'Sound off'}>
        <VolumeIcon muted={muted} />
      </button>

      <div className="reel-side">
        <button className={`icon-btn light${reel.liked_by_me ? ' liked' : ''}`} onClick={toggleLike}
          aria-label={reel.liked_by_me ? 'Unlike' : 'Like'}>
          <HeartIcon filled={reel.liked_by_me} />
          <span>{reel.like_count}</span>
        </button>
        <button className="icon-btn light" onClick={() => setSheet('comments')} aria-label="Comments">
          <ChatIcon />
          <span>{reel.comment_count}</span>
        </button>
        <button className="icon-btn light" onClick={() => setSheet('share')} aria-label="Share">
          <ShareIcon />
        </button>
        {canDelete && (
          <button className="icon-btn light" onClick={() => setSheet('menu')} aria-label="More">
            <MoreIcon />
          </button>
        )}
      </div>

      <div className="reel-info">
        <Link to={`/u/${reel.username}`} className="post-author light">
          <Avatar profile={reel} size={32} />
          <strong>{reel.username}</strong>
          <span className="small">· {timeAgo(reel.created_at)}</span>
        </Link>
        {reel.caption && (
          <p className={`reel-caption${expanded ? ' open' : ''}`} onClick={() => setExpanded((x) => !x)}>
            <MentionText text={reel.caption} />
          </p>
        )}
        {error && <p className="error small">{error}</p>}
      </div>

      {sheet === 'comments' && (
        <CommentsSheet reel={reel} onClose={() => setSheet(null)}
          onCount={(n) => onChange({ ...reel, comment_count: n })} />
      )}
      {sheet === 'share' && <ShareSheet reel={reel} onClose={() => setSheet(null)} />}
      {sheet === 'menu' && (
        <div className="viewers-sheet reel-sheet">
          <div className="row between"><strong>Reel</strong>
            <button className="icon-btn" onClick={() => setSheet(null)} aria-label="Close"><CloseIcon /></button></div>
          <button className="btn danger full" onClick={() => { setSheet(null); remove(); }}>Delete reel</button>
        </div>
      )}
    </article>
  );
}

function CommentsSheet({ reel, onClose, onCount }) {
  const { profile: me } = useAuth();
  const [comments, setComments] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('reel_comments')
      .select('id, body, created_at, author_id, profiles(username, display_name, avatar_path)')
      .eq('reel_id', reel.id)
      .order('id');
    setComments(data ?? []);
    return data ?? [];
  }, [reel.id]);

  useEffect(() => { load(); }, [load]);

  async function send(e) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    setError('');
    const { error: err } = await supabase.from('reel_comments').insert({ reel_id: reel.id, author_id: me.id, body });
    setBusy(false);
    if (err) return setError(err.message);
    setText('');
    onCount((await load()).length);
  }

  async function remove(c) {
    if (!confirm('Delete this comment?')) return;
    const { error: err } = await supabase.from('reel_comments').delete().eq('id', c.id);
    if (err) return setError(err.message);
    const next = comments.filter((x) => x.id !== c.id);
    setComments(next);
    onCount(next.length);
  }

  const canDelete = (c) => c.author_id === me.id || reel.author_id === me.id || me.is_admin;

  return (
    <div className="viewers-sheet reel-sheet" onClick={(e) => e.stopPropagation()}>
      <div className="row between">
        <strong>Comments</strong>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><CloseIcon /></button>
      </div>
      {comments === null ? <div className="spinner" /> : comments.length === 0 && <p className="muted small">No comments yet.</p>}
      <ul className="list">
        {(comments ?? []).map((c) => (
          <li key={c.id} className="comment">
            <Link to={`/u/${c.profiles.username}`}><Avatar profile={c.profiles} size={32} /></Link>
            <div className="grow">
              <p className="comment-text"><strong>{c.profiles.username}</strong> <MentionText text={c.body} /></p>
              <span className="muted small">{timeAgo(c.created_at)}</span>
              {canDelete(c) && <button className="link-btn small" onClick={() => remove(c)}>Delete</button>}
            </div>
          </li>
        ))}
      </ul>
      {error && <p className="error small">{error}</p>}
      <form className="comment-form" onSubmit={send}>
        <MentionField className="grow" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a comment…" maxLength={1000}
          aria-label="Add a comment" />
        <button className="icon-btn send" disabled={busy || !text.trim()} aria-label="Post comment"><SendIcon /></button>
      </form>
    </div>
  );
}

function ShareSheet({ reel, onClose }) {
  const { profile: me } = useAuth();
  const { conversations } = useChats();
  const [picked, setPicked] = useState([]);
  const [note, setNote] = useState('');
  const [status, setStatus] = useState('');

  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function send() {
    setStatus('Sending…');
    try {
      await shareReel(reel.id, me.id, picked, note);
      setStatus('Sent ✓');
      setTimeout(onClose, 700);
    } catch (err) {
      setStatus(err.message);
    }
  }

  return (
    <div className="viewers-sheet reel-sheet" onClick={(e) => e.stopPropagation()}>
      <div className="row between">
        <strong>Share to…</strong>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><CloseIcon /></button>
      </div>
      {conversations === null ? <div className="spinner" /> : (
        <ul className="list share-list">
          {conversations.map((c) => (
            <li key={c.id}>
              <label className="row share-row">
                <ConvAvatar conv={c} size={40} />
                <span className="grow">{convTitle(c)}</span>
                <input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
              </label>
            </li>
          ))}
        </ul>
      )}
      <p className="muted small">To share with someone new, start a chat with them first.</p>
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a message (optional)" maxLength={500} />
      <button className="btn primary full" disabled={!picked.length || status === 'Sending…'} onClick={send}>
        {status || (picked.length > 1 ? `Send to ${picked.length} chats` : 'Send')}
      </button>
    </div>
  );
}
