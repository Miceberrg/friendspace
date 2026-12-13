import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { postStory, useActiveStories } from '../lib/stories';
import { unlockAudio } from '../lib/media';
import StoryRing from './StoryRing';

// Row of story circles at the top of Home. First circle = mine (tap + to add).
export default function StoryBar() {
  const { profile } = useAuth();
  const stories = useActiveStories();
  const fileRef = useRef(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const mine = stories?.find((s) => s.author_id === profile.id);
  const others = (stories ?? []).filter((s) => s.author_id !== profile.id);

  async function onPick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      await postStory(profile.id, file, setStatus);
    } catch (err) {
      setError(err.message || 'Could not post your story.');
    }
    setStatus('');
  }

  return (
    <div className="story-bar-wrap">
      <div className="member-strip story-bar" aria-label="Stories">
        <div className="member-chip">
          <span className="my-story">
            <StoryRing profile={profile} story={mine} size={60} own />
            <button type="button" className="story-add" onClick={() => { unlockAudio(); fileRef.current.click(); }}
              disabled={!!status} aria-label="Add to your story">+</button>
          </span>
          <span className="small">Your story</span>
          <input ref={fileRef} type="file" accept="image/*,video/*" hidden onChange={onPick} />
        </div>
        {others.map((s) => (
          <Link key={s.author_id} to={`/stories/${s.author_id}`} className="member-chip">
            <StoryRing profile={{ id: s.author_id, ...s }} story={s} size={60} noLink />
            <span className="small">{s.display_name || s.username}</span>
          </Link>
        ))}
      </div>
      {status && <p className="muted small center">{status} Please keep this page open.</p>}
      {error && <p className="error small center">{error}</p>}
    </div>
  );
}
