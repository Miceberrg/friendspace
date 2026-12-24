import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchFeed } from '../lib/posts';
import StoryBar from '../components/StoryBar';
import InstallBanner from '../components/InstallBanner';
import HomeExtras from '../components/HomeExtras';
import PostCard from '../components/PostCard';

// Home = stories on top, everyone's posts below (newest first, loads more as you scroll).
export default function Home() {
  const [posts, setPosts] = useState(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feed, setFeedState] = useState(() => localStorage.getItem('fs-feed') === 'following' ? 'following' : 'everyone');
  const following = feed === 'following';
  const sentinel = useRef(null);
  const setFeed = (f) => { localStorage.setItem('fs-feed', f); setFeedState(f); };

  useEffect(() => {
    let alive = true;
    setPosts(null);
    fetchFeed({ limit: 10, following }).then((p) => {
      if (!alive) return;
      setPosts(p);
      setHasMore(p.length === 10);
    });
    return () => { alive = false; };
  }, [following]);

  const loadMore = useCallback(async () => {
    if (!posts?.length || loadingMore || !hasMore) return;
    setLoadingMore(true);
    const more = await fetchFeed({ before: posts[posts.length - 1].created_at, limit: 10, following });
    setPosts((prev) => [...prev, ...more.filter((m) => !prev.some((p) => p.id === m.id))]);
    setHasMore(more.length === 10);
    setLoadingMore(false);
  }, [posts, loadingMore, hasMore, following]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => entries[0].isIntersecting && loadMore(), { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore]);

  return (
    <div className="page feed">
      <InstallBanner />
      <StoryBar />
      <HomeExtras />
      <div className="feed-tabs" role="tablist">
        <button role="tab" aria-selected={!following} className={!following ? 'on' : ''} onClick={() => setFeed('everyone')}>Everyone</button>
        <button role="tab" aria-selected={following} className={following ? 'on' : ''} onClick={() => setFeed('following')}>Following</button>
      </div>
      {posts === null ? (
        <div className="spinner" />
      ) : posts.length === 0 && following ? (
        <div className="card center">
          <p><strong>Nothing here yet.</strong></p>
          <p className="muted">Follow people from their profile to see their posts here.</p>
          <Link className="btn primary" to="/search">Find people</Link>
        </div>
      ) : posts.length === 0 ? (
        <div className="card center">
          <p><strong>No posts yet.</strong></p>
          <p className="muted">Be the first to share something!</p>
          <Link className="btn primary" to="/new">Create a post</Link>
        </div>
      ) : (
        <>
          {posts.map((p) => (
            <PostCard key={p.id} post={p} onDeleted={(id) => setPosts((prev) => prev.filter((x) => x.id !== id))} />
          ))}
          <div ref={sentinel} />
          {loadingMore && <div className="spinner" />}
          {!hasMore && <p className="muted small center">You're all caught up ✨</p>}
        </>
      )}
    </div>
  );
}
