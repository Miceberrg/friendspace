import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchFeed } from '../lib/posts';
import StoryBar from '../components/StoryBar';
import InstallBanner from '../components/InstallBanner';
import PostCard from '../components/PostCard';

// Home = stories on top, everyone's posts below (newest first, loads more as you scroll).
export default function Home() {
  const [posts, setPosts] = useState(null);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const sentinel = useRef(null);

  useEffect(() => {
    fetchFeed({ limit: 10 }).then((p) => {
      setPosts(p);
      setHasMore(p.length === 10);
    });
  }, []);

  const loadMore = useCallback(async () => {
    if (!posts?.length || loadingMore || !hasMore) return;
    setLoadingMore(true);
    const more = await fetchFeed({ before: posts[posts.length - 1].created_at, limit: 10 });
    setPosts((prev) => [...prev, ...more.filter((m) => !prev.some((p) => p.id === m.id))]);
    setHasMore(more.length === 10);
    setLoadingMore(false);
  }, [posts, loadingMore, hasMore]);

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
      {posts === null ? (
        <div className="spinner" />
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
