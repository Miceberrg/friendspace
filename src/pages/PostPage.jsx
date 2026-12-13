import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { fetchFeed } from '../lib/posts';
import { timeAgo } from '../lib/format';
import PostCard from '../components/PostCard';
import Avatar from '../components/Avatar';
import { SendIcon } from '../components/Icons';
import { MentionField, MentionText } from '../components/Mentions';

// One post with all its comments.
export default function PostPage() {
  const { id } = useParams();
  const { profile: me } = useAuth();
  const navigate = useNavigate();
  const [post, setPost] = useState(undefined);
  const [comments, setComments] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadComments = useCallback(async () => {
    const { data } = await supabase
      .from('post_comments')
      .select('id, body, created_at, author_id, profiles(username, display_name, avatar_path)')
      .eq('post_id', id)
      .order('id');
    setComments(data ?? []);
  }, [id]);

  useEffect(() => {
    fetchFeed({ post: id, limit: 1 }).then((r) => setPost(r[0] ?? null));
    loadComments();
  }, [id, loadComments]);

  async function send(e) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    setError('');
    const { error: err } = await supabase.from('post_comments').insert({ post_id: id, author_id: me.id, body });
    setBusy(false);
    if (err) return setError(err.message);
    setText('');
    loadComments();
  }

  async function removeComment(c) {
    if (!confirm('Delete this comment?')) return;
    const { error: err } = await supabase.from('post_comments').delete().eq('id', c.id);
    if (err) return setError(err.message);
    setComments((prev) => prev.filter((x) => x.id !== c.id));
  }

  if (post === undefined) return <div className="page"><div className="spinner" /></div>;
  if (post === null) return <div className="page"><p className="muted center">This post was deleted.</p></div>;

  const canDelete = (c) => c.author_id === me.id || post.author_id === me.id || me.is_admin;

  return (
    <div className="page feed">
      <PostCard post={post} showCommentsLink={false} onDeleted={() => navigate('/', { replace: true })} />

      <section className="comments">
        <h3>Comments</h3>
        {comments.length === 0 && <p className="muted small">No comments yet.</p>}
        <ul className="list">
          {comments.map((c) => (
            <li key={c.id} className="comment">
              <Link to={`/u/${c.profiles.username}`}><Avatar profile={c.profiles} size={32} /></Link>
              <div className="grow">
                <p className="comment-text">
                  <Link to={`/u/${c.profiles.username}`}><strong>{c.profiles.username}</strong></Link> <MentionText text={c.body} />
                </p>
                <span className="muted small">{timeAgo(c.created_at)}</span>
                {canDelete(c) && (
                  <button className="link-btn small" onClick={() => removeComment(c)}>Delete</button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {error && <p className="error small">{error}</p>}
        <form className="comment-form" onSubmit={send}>
          <Avatar profile={me} size={32} />
          <MentionField className="grow" value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a comment…" maxLength={1000}
            aria-label="Add a comment" />
          <button className="icon-btn send" disabled={busy || !text.trim()} aria-label="Post comment"><SendIcon /></button>
        </form>
      </section>
    </div>
  );
}
