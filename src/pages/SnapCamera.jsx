import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { compressImage, compressVideo, pickVideoMime, unlockAudio } from '../lib/media';
import { gifsEnabled } from '../lib/gifs';
import { sendSnap, snapFriends } from '../lib/snaps';
import SnapLayer from '../components/SnapLayer';
import GifPicker from '../components/GifPicker';
import Avatar from '../components/Avatar';
import { CloseIcon, FlipIcon, ImageIcon, TrashIcon } from '../components/Icons';

const MAX_VIDEO_MS = 10_000;
const EMOJIS = ['😂', '😍', '🔥', '💀', '😭', '🥹', '😎', '🤯', '❤️', '💯', '🎉', '👀', '🙏', '😴', '🤡', '👑',
  '🍕', '☕', '⚽', '🏏', '🌧️', '☀️', '🌙', '⭐', '✨', '🎂', '💪', '👍', '👋', '🤝', '😤', '🥲'];

// Take a photo (tap) or video (hold, up to 10 s), decorate it, pick people, send.
export default function SnapCamera() {
  const { profile: me } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const preTo = params.get('to');

  // ----- camera -----
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [facing, setFacing] = useState('user');
  const [camError, setCamError] = useState('');
  const [recording, setRecording] = useState(false);
  const [recMs, setRecMs] = useState(0);
  const holdTimer = useRef(null);
  const recorder = useRef(null);
  const fileRef = useRef(null);

  // ----- captured snap + edits -----
  const [shot, setShot] = useState(null); // { blob, url, type: 'image'|'video', durationMs }
  const [busy, setBusy] = useState('');
  const [caption, setCaption] = useState('');
  const [captionY, setCaptionY] = useState(0.72);
  const [editingCaption, setEditingCaption] = useState(false);
  const [stickers, setStickers] = useState([]);
  const [selected, setSelected] = useState(-1);
  const [panel, setPanel] = useState(null); // 'emoji' | 'gifs' | 'stickers'
  const [step, setStep] = useState('edit'); // 'edit' | 'send'
  const [error, setError] = useState('');

  // Start / switch the camera while we're on the camera screen.
  useEffect(() => {
    if (shot) return undefined;
    let alive = true;
    (async () => {
      setCamError('');
      const video = { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } };
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: true });
      } catch {
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video, audio: false });
        } catch {
          if (alive) setCamError("Can't open the camera. Allow camera access, or pick a photo or video from your gallery.");
          return;
        }
      }
      if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        videoRef.current.play().catch(() => {});
      }
    })();
    return () => {
      alive = false;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };
  }, [facing, shot]);

  useEffect(() => () => { if (shot?.url) URL.revokeObjectURL(shot.url); }, [shot]);

  function takePhoto() {
    const v = videoRef.current;
    if (!v?.videoWidth) return;
    // Crop the middle of the camera picture to 9:16, like the screen shows it.
    const outH = Math.min(1920, Math.max(v.videoHeight, v.videoWidth));
    const outW = Math.round((outH * 9) / 16);
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    const scale = Math.max(outW / v.videoWidth, outH / v.videoHeight);
    const w = v.videoWidth * scale;
    const h = v.videoHeight * scale;
    if (facing === 'user') { ctx.translate(outW, 0); ctx.scale(-1, 1); } // match the mirrored preview
    ctx.drawImage(v, (outW - w) / 2, (outH - h) / 2, w, h);
    canvas.toBlob((b) => {
      if (!b) return;
      setShot({ blob: b, url: URL.createObjectURL(b), type: 'image' });
    }, 'image/jpeg', 0.85);
  }

  function startRecording() {
    const stream = streamRef.current;
    const mime = pickVideoMime();
    if (!stream || !mime) { takePhoto(); return; }
    const chunks = [];
    const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_500_000, audioBitsPerSecond: 96_000 });
    const t0 = Date.now();
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      clearInterval(rec.tick);
      setRecording(false);
      const blob = new Blob(chunks, { type: mime.split(';')[0] });
      const durationMs = Math.min(Date.now() - t0, MAX_VIDEO_MS);
      if (durationMs < 400 || !blob.size) { takePhoto(); return; }
      setShot({ blob, url: URL.createObjectURL(blob), type: 'video', durationMs });
    };
    rec.tick = setInterval(() => {
      const ms = Date.now() - t0;
      setRecMs(ms);
      if (ms >= MAX_VIDEO_MS && rec.state === 'recording') rec.stop();
    }, 100);
    recorder.current = rec;
    setRecMs(0);
    setRecording(true);
    rec.start(250);
  }

  const pressStart = (e) => {
    e.preventDefault();
    holdTimer.current = setTimeout(() => { holdTimer.current = null; startRecording(); }, 350);
  };
  const pressEnd = (e) => {
    e.preventDefault();
    if (holdTimer.current) { clearTimeout(holdTimer.current); holdTimer.current = null; takePhoto(); return; }
    if (recorder.current?.state === 'recording') recorder.current.stop();
  };

  async function fromGallery(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      if (file.type.startsWith('video/')) {
        setBusy('Preparing video… 0%');
        const v = await compressVideo(file, { maxSeconds: 10, onProgress: (p) => setBusy(`Preparing video… ${Math.round(p * 100)}%`) });
        setShot({ blob: v.blob, url: URL.createObjectURL(v.blob), type: 'video', durationMs: Math.min(v.durationMs, MAX_VIDEO_MS) });
      } else {
        setBusy('Preparing photo…');
        const blob = await compressImage(file, { maxSize: 1920, quality: 0.85 });
        setShot({ blob, url: URL.createObjectURL(blob), type: 'image' });
      }
    } catch (err) {
      setError(err.message);
    }
    setBusy('');
  }

  const retake = () => {
    setShot(null); setCaption(''); setStickers([]); setSelected(-1); setPanel(null); setStep('edit'); setError('');
  };

  const addSticker = (t, v) => {
    const n = stickers.length % 5; // spread new stickers out so they don't hide each other
    setStickers((cur) => [...cur, { t, v, x: 0.35 + (n % 3) * 0.15, y: 0.3 + n * 0.08, s: 1 }].slice(0, 20));
    setSelected(stickers.length);
    setPanel(null);
  };
  const resize = (by) => setStickers((cur) => cur.map((s, i) => (i === selected ? { ...s, s: Math.min(3, Math.max(0.4, +(s.s * by).toFixed(2))) } : s)));
  const removeSelected = () => { setStickers((cur) => cur.filter((_, i) => i !== selected)); setSelected(-1); };

  if (step === 'send' && shot) {
    return (
      <SendTo
        preTo={preTo}
        onBack={() => setStep('edit')}
        onSend={async (to) => {
          setError('');
          await sendSnap(me.id, {
            blob: shot.blob, type: shot.type, durationMs: shot.durationMs, caption: caption.trim(), captionY,
            stickers: stickers.map(({ t, v, x, y, s }) => ({ t, v, x: +x.toFixed(4), y: +y.toFixed(4), s })), to,
          });
          navigate('/snaps', { replace: true });
        }}
      />
    );
  }

  return (
    <div className="snap-screen">
      <div className="snap-frame">
        {!shot ? (
          <>
            <video ref={videoRef} className={`snap-media${facing === 'user' ? ' mirror' : ''}`} playsInline muted autoPlay />
            {camError && <p className="snap-cam-error">{camError}</p>}
          </>
        ) : shot.type === 'video' ? (
          <video className="snap-media" src={shot.url} playsInline autoPlay loop />
        ) : (
          <img className="snap-media" src={shot.url} alt="" />
        )}

        {shot && (
          <SnapLayer
            caption={editingCaption ? '' : caption}
            captionY={captionY}
            stickers={stickers}
            editable
            selected={selected}
            onSelect={setSelected}
            onMove={(i, x, y) => setStickers((cur) => cur.map((s, j) => (j === i ? { ...s, x, y } : s)))}
            onCaptionMove={setCaptionY}
            onCaptionTap={() => setEditingCaption(true)}
          />
        )}
        {shot && editingCaption && (
          <input
            className="snap-caption snap-caption-input"
            style={{ top: `${captionY * 100}%` }}
            autoFocus
            maxLength={200}
            value={caption}
            placeholder="Add a caption"
            onChange={(e) => setCaption(e.target.value)}
            onBlur={() => setEditingCaption(false)}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
        )}

        {/* top controls */}
        <div className="snap-top">
          <button type="button" className="snap-round" aria-label={shot ? 'Retake' : 'Close'}
            onClick={() => (shot ? retake() : navigate(-1))}>
            <CloseIcon />
          </button>
          {shot ? (
            <div className="snap-tools">
              <button type="button" className="snap-round txt" aria-label="Caption"
                onClick={() => { setSelected(-1); setEditingCaption(true); }}>Aa</button>
              <button type="button" className="snap-round txt" aria-label="Emoji stickers"
                onClick={() => setPanel(panel === 'emoji' ? null : 'emoji')}>😀</button>
              {gifsEnabled && (
                <>
                  <button type="button" className="snap-round txt small" aria-label="Stickers"
                    onClick={() => setPanel(panel === 'stickers' ? null : 'stickers')}>STK</button>
                  <button type="button" className="snap-round txt small" aria-label="GIFs"
                    onClick={() => setPanel(panel === 'gifs' ? null : 'gifs')}>GIF</button>
                </>
              )}
              {selected >= 0 && (
                <>
                  <button type="button" className="snap-round txt" aria-label="Bigger" onClick={() => resize(1.2)}>＋</button>
                  <button type="button" className="snap-round txt" aria-label="Smaller" onClick={() => resize(1 / 1.2)}>－</button>
                  <button type="button" className="snap-round" aria-label="Remove sticker" onClick={removeSelected}><TrashIcon /></button>
                </>
              )}
            </div>
          ) : (
            <button type="button" className="snap-round" aria-label="Switch camera"
              onClick={() => setFacing(facing === 'user' ? 'environment' : 'user')}>
              <FlipIcon />
            </button>
          )}
        </div>

        {recording && (
          <div className="snap-rec-bar"><span style={{ width: `${Math.min(100, (recMs / MAX_VIDEO_MS) * 100)}%` }} /></div>
        )}

        {/* bottom controls */}
        {!shot ? (
          <div className="snap-bottom">
            <button type="button" className="snap-round" aria-label="Pick from gallery"
              onClick={() => { unlockAudio(); fileRef.current?.click(); }}>
              <ImageIcon />
            </button>
            <button
              type="button"
              className={`snap-shutter${recording ? ' rec' : ''}`}
              aria-label="Tap for photo, hold for video"
              disabled={!!camError}
              onPointerDown={pressStart}
              onPointerUp={pressEnd}
              onPointerLeave={(e) => (recording || holdTimer.current) && pressEnd(e)}
              onContextMenu={(e) => e.preventDefault()}
            />
            <span className="snap-hint">{recording ? `${Math.ceil((MAX_VIDEO_MS - recMs) / 1000)}s` : 'Tap · hold'}</span>
            <input ref={fileRef} type="file" accept="image/*,video/*" hidden onChange={fromGallery} />
          </div>
        ) : (
          <div className="snap-bottom end">
            <button type="button" className="btn primary snap-next" onClick={() => { setPanel(null); setStep('send'); }}>
              Send to ➜
            </button>
          </div>
        )}

        {busy && <div className="snap-busy"><div className="spinner" /><p>{busy}</p></div>}
        {error && <p className="snap-cam-error">{error}</p>}
      </div>

      {panel === 'emoji' && (
        <div className="snap-panel emoji-grid">
          {EMOJIS.map((e) => <button type="button" key={e} onClick={() => addSticker('emoji', e)}>{e}</button>)}
        </div>
      )}
      {(panel === 'gifs' || panel === 'stickers') && (
        <div className="snap-panel">
          <GifPicker kind={panel} customerId={me.id} onClose={() => setPanel(null)}
            onPick={(g) => addSticker('gif', g.full.url)} />
        </div>
      )}
    </div>
  );
}

// Pick who gets the snap (people in this room). Streaks shown next to names.
function SendTo({ preTo, onBack, onSend }) {
  const [people, setPeople] = useState(null);
  const [picked, setPicked] = useState(() => new Set(preTo ? [preTo] : []));
  const [q, setQ] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { snapFriends().then(setPeople).catch((e) => setError(e.message)); }, []);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (people ?? []).filter((p) => !s || p.username.includes(s) || (p.display_name || '').toLowerCase().includes(s));
  }, [people, q]);

  const toggle = (id) => setPicked((cur) => {
    const n = new Set(cur);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  async function send() {
    setSending(true);
    setError('');
    try {
      await onSend([...picked]);
    } catch (err) {
      setError(err.message);
      setSending(false);
    }
  }

  return (
    <div className="page narrow snap-send">
      <div className="snap-send-head">
        <button type="button" className="btn small" onClick={onBack} disabled={sending}>← Back</button>
        <h2>Send to…</h2>
      </div>
      <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" aria-label="Search people" />
      {error && <p className="alert">{error}</p>}
      {people === null ? <div className="spinner" /> : (
        <ul className="list">
          {shown.map((p) => (
            <li key={p.id}>
              <label className="list-row pick-row">
                <Avatar profile={p} size={40} />
                <span className="list-text">
                  <strong>{p.display_name || p.username}</strong>
                  <span className="muted small">@{p.username}</span>
                </span>
                {p.streak > 0 && <span className="streak">🔥{p.streak}</span>}
                <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
              </label>
            </li>
          ))}
          {shown.length === 0 && <p className="muted center">Nobody else in this room yet.</p>}
        </ul>
      )}
      <div className="snap-send-bar">
        <span className="muted small">{picked.size ? `${picked.size} selected` : 'Pick at least one person'}</span>
        <button type="button" className="btn primary" disabled={!picked.size || sending} onClick={send}>
          {sending ? 'Sending…' : 'Send 📸'}
        </button>
      </div>
    </div>
  );
}
