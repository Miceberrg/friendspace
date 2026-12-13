import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { postReel, REEL_MAX_SECONDS } from '../lib/reels';
import { unlockAudio } from '../lib/media';
import { MentionField } from '../components/Mentions';
import { ReelsIcon } from '../components/Icons';

export default function NewReel() {
  const { profile: me } = useAuth();
  const navigate = useNavigate();
  const fileRef = useRef(null);
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [caption, setCaption] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  function pick(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('video/')) return setError('Please pick a video.');
    setError('');
    setFile(f);
    setPreview(URL.createObjectURL(f));
  }

  async function share(e) {
    e.preventDefault();
    unlockAudio(); // must happen during the tap, before any waiting, or the reel can end up silent
    if (!file) return;
    setError('');
    try {
      const id = await postReel(me.id, file, caption, setStatus);
      navigate(`/reels/${id}`, { replace: true });
    } catch (err) {
      setError(err.message);
      setStatus('');
    }
  }

  return (
    <form className="page narrow stack" onSubmit={share}>
      <h2>New reel</h2>
      {!file ? (
        <button type="button" className="drop-zone" onClick={() => fileRef.current.click()}>
          <ReelsIcon />
          <strong>Choose a video</strong>
          <span className="muted small">Up to {REEL_MAX_SECONDS} seconds · upright (9:16) looks best</span>
        </button>
      ) : (
        <div className="reel-preview">
          <video src={preview} controls playsInline onLoadedMetadata={(e) => setSeconds(e.target.duration)} />
          {seconds > REEL_MAX_SECONDS && (
            <p className="muted small">This video is {Math.round(seconds)} s. Only the first {REEL_MAX_SECONDS} seconds will be used.</p>
          )}
          {!status && <button type="button" className="btn small" onClick={() => fileRef.current.click()}>Choose another</button>}
        </div>
      )}
      <input ref={fileRef} type="file" accept="video/*" hidden onChange={pick} />

      <label className="field">
        <span>Caption</span>
        <MentionField as="textarea" value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={2200} rows={3}
          placeholder="Write a caption…" disabled={!!status} />
      </label>

      {status && <p className="muted small">{status} Keep this page open.</p>}
      {error && <p className="error small">{error}</p>}
      <div className="sticky-actions">
        <button className="btn primary full" disabled={!file || !!status}>{status ? 'Working…' : 'Share reel'}</button>
      </div>
    </form>
  );
}
