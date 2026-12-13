import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { useSignedUrl } from '../lib/storage';
import { storiesChanged } from '../lib/stories';
import { roomId } from '../lib/rooms';
import { timeAgo } from '../lib/format';
import Avatar from '../components/Avatar';
import { CloseIcon, EyeIcon, TrashIcon, VolumeIcon } from '../components/Icons';

const PHOTO_MS = 5000;

// Full-screen stories for one person; then moves on to the next person with stories.
export default function StoryViewer() {
  const { userId } = useParams();
  const { profile: me } = useAuth();
  const navigate = useNavigate();

  const [order, setOrder] = useState([]); // author ids with live stories, in story-bar order
  const [author, setAuthor] = useState(null);
  const [stories, setStories] = useState(null);
  const [i, setI] = useState(0);
  const [progress, setProgress] = useState(0); // 0..1 for the current story
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [viewers, setViewers] = useState(null); // list shown for my own story
  const videoRef = useRef(null);
  const pressStart = useRef(0);
  const progressRef = useRef(0);
  const setProg = (v) => {
    progressRef.current = v;
    setProgress(v);
  };

  const isMine = userId === me.id;
  const story = stories?.[i];
  const url = useSignedUrl('stories', story?.media_path);

  const close = useCallback(() => navigate('/', { replace: true }), [navigate]);

  // Load this person's stories (+ the order of everyone else's, to continue afterwards).
  useEffect(() => {
    let alive = true;
    setStories(null);
    setViewers(null);
    (async () => {
      const [{ data: list }, { data: s }, { data: p }] = await Promise.all([
        supabase.rpc('active_stories', { p_room: roomId() }),
        supabase.from('stories').select('*').eq('author_id', userId).eq('room_id', roomId()).order('created_at'),
        supabase.from('profiles').select('id, username, display_name, avatar_path').eq('id', userId).maybeSingle(),
      ]);
      if (!alive) return;
      if (!s?.length) return close();
      setOrder((list ?? []).map((x) => x.author_id));
      setAuthor(p);
      // Start at the first story I haven't seen yet.
      let start = 0;
      if (userId !== me.id) {
        const { data: seen } = await supabase.from('story_views').select('story_id').eq('viewer_id', me.id)
          .in('story_id', s.map((x) => x.id));
        const seenIds = new Set((seen ?? []).map((v) => v.story_id));
        const firstUnseen = s.findIndex((x) => !seenIds.has(x.id));
        start = firstUnseen === -1 ? 0 : firstUnseen;
      }
      if (!alive) return;
      setStories(s);
      setI(start);
      setProg(0);
    })();
    return () => {
      alive = false;
    };
  }, [userId, me.id, close]);

  const next = useCallback(() => {
    if (stories && i < stories.length - 1) {
      setI(i + 1);
      setProg(0);
      return;
    }
    const pos = order.indexOf(userId);
    const nextAuthor = order.slice(pos + 1).find((id) => id !== me.id);
    if (nextAuthor) navigate(`/stories/${nextAuthor}`, { replace: true });
    else close();
  }, [stories, i, order, userId, me.id, navigate, close]);

  const prev = useCallback(() => {
    if (i > 0) {
      setI(i - 1);
      setProg(0);
    } else {
      setProg(0);
      if (videoRef.current) videoRef.current.currentTime = 0;
    }
  }, [i]);

  // Record that I viewed this story (not for my own).
  useEffect(() => {
    if (!story || isMine) return;
    supabase.from('story_views')
      .upsert({ story_id: story.id, viewer_id: me.id }, { onConflict: 'story_id,viewer_id', ignoreDuplicates: true })
      .then(() => storiesChanged());
  }, [story, isMine, me.id]);

  // Every new story starts from zero (also ignores late progress events from the previous video).
  const storyId = story?.id;
  useEffect(() => {
    setProg(0);
  }, [storyId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Timer for photos (videos report their own progress).
  useEffect(() => {
    if (!story || story.media_type !== 'image' || !url || paused || viewers) return;
    let raf;
    let last = performance.now();
    if (progressRef.current >= 1) progressRef.current = 0;
    const tick = (now) => {
      const dt = now - last;
      last = now;
      const np = progressRef.current + dt / PHOTO_MS;
      if (np >= 1) {
        setProg(1);
        next();
        return;
      }
      setProg(np);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [story, url, paused, viewers, next]);

  // Pause/resume videos.
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    if (paused || viewers) v.pause();
    else v.play().catch(() => {
      setMuted(true); // browsers may block sound until you tap; play silently instead
    });
  }, [paused, viewers, url]);

  // Keyboard on computers.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight') next();
      if (e.key === 'ArrowLeft') prev();
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, prev, close]);

  // Tap left third = back, elsewhere = forward. Press and hold = pause.
  const onPointerDown = () => {
    pressStart.current = Date.now();
    setPaused(true);
  };
  const onPointerUp = (e) => {
    setPaused(false);
    if (Date.now() - pressStart.current > 250) return; // it was a hold
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.clientX - rect.left < rect.width / 3) prev();
    else next();
  };

  async function showViewers() {
    const { data } = await supabase
      .from('story_views')
      .select('viewer_id, viewed_at, profiles(username, display_name, avatar_path)')
      .eq('story_id', story.id)
      .order('viewed_at', { ascending: false });
    setViewers(data ?? []);
  }

  async function remove() {
    if (!confirm('Delete this story?')) return;
    const { error } = await supabase.from('stories').delete().eq('id', story.id);
    if (error) return alert(error.message);
    await supabase.storage.from('stories').remove([story.media_path]);
    storiesChanged();
    const rest = stories.filter((s) => s.id !== story.id);
    if (!rest.length) return close();
    setStories(rest);
    setI(Math.min(i, rest.length - 1));
    setProg(0);
  }

  if (!stories || !author) return <div className="story-screen"><div className="spinner" /></div>;

  return (
    <div className="story-screen">
      <div className="story-frame">
        <div className="story-bars">
          {stories.map((s, j) => (
            <span key={s.id} className="bar">
              <span style={{ width: `${(j < i ? 1 : j === i ? progress : 0) * 100}%` }} />
            </span>
          ))}
        </div>
        <header className="story-head">
          <Link to={`/u/${author.username}`} className="post-author light">
            <Avatar profile={author} size={32} />
            <strong>{isMine ? 'Your story' : author.display_name || author.username}</strong>
            <span className="small">{timeAgo(story.created_at)}</span>
          </Link>
          {story.media_type === 'video' && (
            <button className="icon-btn light" onClick={() => setMuted(!muted)} aria-label={muted ? 'Unmute' : 'Mute'}>
              <VolumeIcon muted={muted} />
            </button>
          )}
          <button className="icon-btn light" onClick={close} aria-label="Close stories"><CloseIcon /></button>
        </header>

        <div className="story-media" onPointerDown={onPointerDown} onPointerUp={onPointerUp}
          onPointerLeave={() => setPaused(false)} onContextMenu={(e) => e.preventDefault()}>
          {!url ? (
            <div className="spinner" />
          ) : story.media_type === 'video' ? (
            <video
              key={story.id}
              ref={videoRef}
              src={url}
              autoPlay
              playsInline
              muted={muted}
              onTimeUpdate={(e) => {
                if (!e.target.ended) setProg(e.target.currentTime / (e.target.duration || 15));
              }}
              onEnded={next}
            />
          ) : (
            <img key={story.id} src={url} alt="" draggable="false" />
          )}
        </div>

        {isMine && (
          <footer className="story-foot">
            <button className="btn small ghost light" onClick={showViewers}><EyeIcon /> Viewers</button>
            <button className="btn small ghost light" onClick={remove}><TrashIcon /> Delete</button>
          </footer>
        )}

        {viewers && (
          <div className="viewers-sheet" role="dialog" aria-label="Story viewers">
            <div className="page-head">
              <h3>{viewers.length} {viewers.length === 1 ? 'viewer' : 'viewers'}</h3>
              <button className="icon-btn" onClick={() => setViewers(null)} aria-label="Close"><CloseIcon /></button>
            </div>
            {viewers.length === 0 && <p className="muted">No one has seen this yet.</p>}
            <ul className="list">
              {viewers.map((v) => (
                <li key={v.viewer_id} className="list-row">
                  <Avatar profile={v.profiles} size={40} />
                  <span className="list-text">
                    <strong>{v.profiles.display_name || v.profiles.username}</strong>
                    <span className="muted small">@{v.profiles.username} · {timeAgo(v.viewed_at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
