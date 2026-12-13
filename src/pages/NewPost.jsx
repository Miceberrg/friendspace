import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { createPost } from '../lib/posts';
import { postStory } from '../lib/stories';
import { unlockAudio } from '../lib/media';
import { MentionField } from '../components/Mentions';
import { CloseIcon, ImageIcon } from '../components/Icons';

const MAX = 10;

export default function NewPost() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const storyRef = useRef(null);
  const [items, setItems] = useState([]); // { file, url }
  const [caption, setCaption] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  useEffect(() => () => items.forEach((i) => URL.revokeObjectURL(i.url)), [items]);

  function add(e) {
    const files = [...(e.target.files ?? [])].filter((f) => f.type.startsWith('image/'));
    e.target.value = '';
    const room = MAX - items.length;
    if (files.length > room) setError(`A post can have up to ${MAX} photos.`);
    setItems((prev) => [...prev, ...files.slice(0, room).map((file) => ({ file, url: URL.createObjectURL(file) }))]);
  }

  const removeAt = (i) => setItems((prev) => prev.filter((_, j) => j !== i));

  async function share(e) {
    e.preventDefault();
    if (!items.length) return setError('Add at least one photo.');
    setError('');
    try {
      await createPost(profile.id, items.map((i) => i.file), caption, setStatus);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message || 'Could not post.');
      setStatus('');
    }
  }

  async function addStory(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      await postStory(profile.id, file, setStatus);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message || 'Could not post your story.');
      setStatus('');
    }
  }

  return (
    <form className="page narrow stack" onSubmit={share}>
      <div className="page-head">
        <h2>New post</h2>
        <button type="button" className="btn small" onClick={() => { unlockAudio(); storyRef.current.click(); }} disabled={!!status}>
          Add to story instead
        </button>
        <input ref={storyRef} type="file" accept="image/*,video/*" hidden onChange={addStory} />
        <Link to="/new-reel" className="btn small">Post a reel</Link>
      </div>

      {items.length === 0 ? (
        <button type="button" className="drop-zone" onClick={() => fileRef.current.click()}>
          <ImageIcon />
          <strong>Choose photos</strong>
          <span className="muted small">Up to {MAX}. They'll be shrunk before upload.</span>
        </button>
      ) : (
        <div className="thumb-grid">
          {items.map((it, i) => (
            <div key={it.url} className="thumb">
              <img src={it.url} alt="" />
              {i === 0 && <span className="thumb-badge">Cover</span>}
              <button type="button" className="thumb-x" onClick={() => removeAt(i)} aria-label="Remove photo"><CloseIcon /></button>
            </div>
          ))}
          {items.length < MAX && (
            <button type="button" className="thumb add" onClick={() => fileRef.current.click()} aria-label="Add more photos">+</button>
          )}
        </div>
      )}
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={add} />

      <label>
        Caption
        <MentionField as="textarea" value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={2200} rows={3}
          placeholder="Write a caption…" />
      </label>

      {error && <p className="error">{error}</p>}
      {status && <p className="muted">{status}</p>}
      <button className="btn primary" disabled={!!status || !items.length}>{status ? 'Working…' : 'Share'}</button>
    </form>
  );
}
