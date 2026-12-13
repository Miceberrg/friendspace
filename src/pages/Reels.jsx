import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { fetchReels, getReelUrls } from '../lib/reels';
import ReelItem from '../components/ReelItem';
import { CreateIcon } from '../components/Icons';

const PAGE = 6;

// Full-screen vertical reels, one at a time, swipe/scroll up for the next.
// /reels/:id starts at that reel (e.g. opened from a chat or a profile).
export default function Reels() {
  const { id: startId } = useParams();
  const [reels, setReels] = useState(null);
  const [done, setDone] = useState(false);
  const [active, setActive] = useState(0);
  const [urls, setUrls] = useState({});
  const [muted, setMuted] = useState(true); // browsers only autoplay muted; tap the speaker for sound
  const [error, setError] = useState('');
  const loadingRef = useRef(false);
  const listRef = useRef(null);

  // First load.
  useEffect(() => {
    let alive = true;
    setReels(null);
    setActive(0);
    setDone(false);
    (async () => {
      try {
        const first = startId ? await fetchReels({ reel: startId, limit: 1 }) : [];
        const feed = await fetchReels({ limit: PAGE });
        if (!alive) return;
        setReels([...first, ...feed.filter((r) => r.id !== startId)]);
        if (feed.length < PAGE) setDone(true);
      } catch (err) {
        if (alive) { setError(err.message); setReels([]); }
      }
    })();
    return () => { alive = false; };
  }, [startId]);

  const loadMore = useCallback(async () => {
    if (loadingRef.current || done || !reels?.length) return;
    loadingRef.current = true;
    try {
      const oldest = reels.reduce((a, r) => (r.created_at < a ? r.created_at : a), reels[0].created_at);
      const more = await fetchReels({ before: oldest, limit: PAGE });
      setReels((prev) => [...prev, ...more.filter((m) => !prev.some((p) => p.id === m.id))]);
      if (more.length < PAGE) setDone(true);
    } finally {
      loadingRef.current = false;
    }
  }, [done, reels]);

  // Which reel is on screen?
  useEffect(() => {
    const root = listRef.current;
    if (!root || !reels?.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setActive(Number(e.target.dataset.index));
      },
      { root, threshold: 0.6 },
    );
    root.querySelectorAll('[data-index]').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [reels]);

  // Get video links for the one on screen and its neighbours; load more near the end.
  useEffect(() => {
    if (!reels?.length) return;
    const ids = reels.slice(Math.max(0, active - 1), active + 2).map((r) => r.id);
    getReelUrls(ids).then((u) => setUrls((prev) => ({ ...prev, ...u }))).catch((err) => setError(err.message));
    if (active >= reels.length - 2) loadMore();
  }, [active, reels, loadMore]);

  const update = (next) => setReels((prev) => prev.map((r) => (r.id === next.id ? next : r)));
  const removed = (id) => setReels((prev) => prev.filter((r) => r.id !== id));

  return (
    <div className="reels-screen">
      <header className="reels-head">
        <h1>Reels</h1>
        <Link to="/new-reel" className="icon-btn light" aria-label="New reel"><CreateIcon /></Link>
      </header>

      {reels === null && <div className="reels-empty"><div className="spinner" /></div>}
      {reels?.length === 0 && (
        <div className="reels-empty">
          <p>{error || 'No reels yet.'}</p>
          <Link className="btn primary" to="/new-reel">Post the first reel</Link>
        </div>
      )}

      <div className="reels-list" ref={listRef}>
        {reels?.map((r, i) => (
          <div key={r.id} data-index={i} className="reel-slot">
            {Math.abs(i - active) <= 2 && (
              <ReelItem
                reel={r}
                url={Math.abs(i - active) <= 1 ? urls[r.id] : undefined}
                active={i === active}
                next={i === active + 1}
                muted={muted}
                onToggleMute={() => setMuted((m) => !m)}
                onChange={update}
                onDeleted={removed}
              />
            )}
          </div>
        ))}
        {done && reels?.length > 0 && <div className="reel-slot reels-end"><p>You're all caught up ✨</p></div>}
      </div>
    </div>
  );
}
