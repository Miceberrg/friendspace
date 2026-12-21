import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { openSnap, snapsFrom, useSnaps } from '../lib/snaps';
import { timeAgo } from '../lib/format';
import SnapLayer from '../components/SnapLayer';
import Avatar from '../components/Avatar';
import { CloseIcon } from '../components/Icons';

const PHOTO_MS = 10_000;

// Plays one person's snaps: the new ones in order, or (if none are new) the replay.
// Opening marks a snap as opened; opening it again is the one replay.
export default function SnapViewer() {
  const { userId } = useParams();
  const navigate = useNavigate();
  const { refresh } = useSnaps();
  const [sender, setSender] = useState(null);
  const [queue, setQueue] = useState(null);
  const [i, setI] = useState(0);
  const [snap, setSnap] = useState(null);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState(0);
  const timer = useRef(null);
  // Opening uses up a view, so never ask twice for the same snap (React may re-run effects).
  const opening = useRef(new Map());

  const done = () => { refresh(); navigate('/snaps', { replace: true }); };

  useEffect(() => {
    supabase.from('profiles').select('id, username, display_name, avatar_path').eq('id', userId).maybeSingle()
      .then(({ data }) => setSender(data));
    snapsFrom(userId).then((list) => {
      const fresh = list.filter((s) => !s.opened);
      setQueue(fresh.length ? fresh : list.filter((s) => s.opened));
    }).catch((e) => setError(e.message));
  }, [userId]);

  // Open the current snap.
  useEffect(() => {
    if (!queue) return;
    if (i >= queue.length) { done(); return; }
    let alive = true;
    setSnap(null);
    setProgress(0);
    const id = queue[i].id;
    if (!opening.current.has(id)) opening.current.set(id, openSnap(id));
    opening.current.get(id)
      .then((s) => alive && setSnap(s))
      .catch(() => alive && setI((n) => n + 1)); // gone meanwhile: skip it
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queue, i]);

  // Photos stay up 10 seconds (tap to skip).
  useEffect(() => {
    clearInterval(timer.current);
    if (!snap || snap.media_type !== 'image') return undefined;
    const t0 = Date.now();
    timer.current = setInterval(() => {
      const p = (Date.now() - t0) / PHOTO_MS;
      setProgress(Math.min(1, p));
      if (p >= 1) { clearInterval(timer.current); setI((n) => n + 1); }
    }, 100);
    return () => clearInterval(timer.current);
  }, [snap]);

  const next = () => setI((n) => n + 1);

  return (
    <div className="snap-screen viewer" onClick={next}>
      <div className="snap-frame">
        {snap ? (
          snap.media_type === 'video' ? (
            <video
              className="snap-media"
              src={snap.url}
              autoPlay
              playsInline
              onTimeUpdate={(e) => setProgress(e.currentTarget.currentTime / (e.currentTarget.duration || 1))}
              onEnded={next}
            />
          ) : (
            <img className="snap-media" src={snap.url} alt="" />
          )
        ) : (
          !error && <div className="snap-busy"><div className="spinner" /></div>
        )}
        {snap && <SnapLayer caption={snap.caption} captionY={snap.caption_y} stickers={snap.stickers} />}

        <div className="snap-progress">
          {(queue ?? []).map((q, n) => (
            <span key={q.id}><i style={{ width: `${n < i ? 100 : n === i ? progress * 100 : 0}%` }} /></span>
          ))}
        </div>
        <div className="snap-top viewer-top" onClick={(e) => e.stopPropagation()}>
          <span className="snap-from">
            {sender && <Avatar profile={sender} size={32} />}
            <strong>{sender?.display_name || sender?.username}</strong>
            {snap && <span className="muted small">{timeAgo(snap.created_at)}{snap.is_replay ? ' · replay' : ''}</span>}
          </span>
          <button type="button" className="snap-round" aria-label="Close" onClick={done}><CloseIcon /></button>
        </div>
        {error && <p className="snap-cam-error">{error}</p>}
        {queue?.length === 0 && <p className="snap-cam-error">No snaps to open.</p>}
      </div>
    </div>
  );
}
