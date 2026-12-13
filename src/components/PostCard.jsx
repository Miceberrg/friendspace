import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useSignedUrl } from '../lib/storage';
import { deletePost, setLiked } from '../lib/posts';
import { timeAgo } from '../lib/format';
import Avatar from './Avatar';
import { MentionText } from './Mentions';
import { ChatIcon, HeartIcon, MoreIcon } from './Icons';

function Slide({ path, aspect }) {
  const url = useSignedUrl('posts', path);
  return (
    <div className="slide" style={{ aspectRatio: aspect }}>
      {url ? <img src={url} alt="" loading="lazy" draggable="false" /> : <div className="slide-loading" />}
    </div>
  );
}

// One post: header, swipeable photos, like/comment buttons, caption.
export default function PostCard({ post, onDeleted, showCommentsLink = true }) {
  const { profile: me } = useAuth();
  const [liked, setLikedState] = useState(post.liked_by_me);
  const [likes, setLikes] = useState(post.like_count);
  const [index, setIndex] = useState(0);
  const [burst, setBurst] = useState(false);
  const [menu, setMenu] = useState(false);
  const trackRef = useRef(null);

  const canDelete = post.author_id === me.id || me.is_admin;
  const n = post.image_paths.length;

  async function toggleLike(force) {
    const next = force ?? !liked;
    if (next === liked) return;
    setLikedState(next);
    setLikes((c) => c + (next ? 1 : -1));
    try {
      await setLiked(post.id, me.id, next);
    } catch {
      setLikedState(!next); // undo on failure
      setLikes((c) => c + (next ? -1 : 1));
    }
  }

  function onDoubleClick() {
    toggleLike(true);
    setBurst(true);
    setTimeout(() => setBurst(false), 700);
  }

  function onScroll() {
    const el = trackRef.current;
    setIndex(Math.round(el.scrollLeft / el.clientWidth));
  }

  const go = (d) => {
    const el = trackRef.current;
    el.scrollTo({ left: (index + d) * el.clientWidth, behavior: 'smooth' });
  };

  async function remove() {
    setMenu(false);
    if (!confirm('Delete this post? This cannot be undone.')) return;
    try {
      await deletePost(post);
      onDeleted?.(post.id);
    } catch (err) {
      alert(err.message);
    }
  }

  return (
    <article className="post">
      <header className="post-head">
        <Link to={`/u/${post.username}`} className="post-author">
          <Avatar profile={post} size={34} />
          <strong>{post.display_name || post.username}</strong>
          <span className="muted small">· {timeAgo(post.created_at)}</span>
        </Link>
        {canDelete && (
          <div className="menu-wrap">
            <button className="icon-btn" onClick={() => setMenu(!menu)} aria-label="Post options"><MoreIcon /></button>
            {menu && (
              <div className="menu">
                <button className="danger" onClick={remove}>Delete post</button>
                <button onClick={() => setMenu(false)}>Cancel</button>
              </div>
            )}
          </div>
        )}
      </header>

      <div className="carousel" onDoubleClick={onDoubleClick}>
        <div className="track" ref={trackRef} onScroll={onScroll}>
          {post.image_paths.map((p) => <Slide key={p} path={p} aspect={post.aspect} />)}
        </div>
        {n > 1 && (
          <>
            {index > 0 && <button className="nav-arrow left" onClick={() => go(-1)} aria-label="Previous photo">‹</button>}
            {index < n - 1 && <button className="nav-arrow right" onClick={() => go(1)} aria-label="Next photo">›</button>}
            <span className="slide-count">{index + 1}/{n}</span>
          </>
        )}
        {burst && <span className="like-burst"><HeartIcon filled /></span>}
      </div>
      {n > 1 && (
        <div className="dots-row">
          {post.image_paths.map((p, i) => <span key={p} className={i === index ? 'on' : ''} />)}
        </div>
      )}

      <div className="post-actions">
        <button className={`icon-btn${liked ? ' liked' : ''}`} onClick={() => toggleLike()} aria-label={liked ? 'Unlike' : 'Like'}>
          <HeartIcon filled={liked} />
        </button>
        <Link className="icon-btn" to={`/p/${post.id}`} aria-label="Comments"><ChatIcon /></Link>
      </div>
      <div className="post-body">
        {likes > 0 && <p className="small"><strong>{likes} {likes === 1 ? 'like' : 'likes'}</strong></p>}
        {post.caption && (
          <p className="caption"><Link to={`/u/${post.username}`}><strong>{post.username}</strong></Link> <MentionText text={post.caption} /></p>
        )}
        {showCommentsLink && post.comment_count > 0 && (
          <Link to={`/p/${post.id}`} className="muted small">
            View {post.comment_count === 1 ? '1 comment' : `all ${post.comment_count} comments`}
          </Link>
        )}
        {showCommentsLink && post.comment_count === 0 && (
          <Link to={`/p/${post.id}`} className="muted small">Add a comment…</Link>
        )}
      </div>
    </article>
  );
}
