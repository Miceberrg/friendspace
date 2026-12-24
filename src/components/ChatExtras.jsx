import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useSignedUrl } from '../lib/storage';
import { clockTime, dayLabel } from '../lib/format';
import { CloseIcon, SendIcon } from './Icons';

export const REACTIONS = ['❤️', '😂', '👍', '😮', '😢', '🔥'];
const mmss = (ms) => { const s = Math.round((ms || 0) / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ---------- Reactions under a message ----------
// `mine` = my emoji on this message; tapping a chip toggles that emoji for me.
export function ReactionChips({ byUser, myId, nameOf, onReact }) {
  const entries = Object.entries(byUser ?? {});
  if (!entries.length) return null;
  const groups = {};
  entries.forEach(([uid, e]) => { (groups[e] ??= []).push(uid); });
  return (
    <div className="msg-reactions">
      {Object.entries(groups).map(([emoji, uids]) => (
        <button key={emoji} type="button" className={`reaction${uids.includes(myId) ? ' on' : ''}`}
          title={uids.map(nameOf).join(', ')} aria-label={`${emoji} from ${uids.map(nameOf).join(', ')}`}
          onClick={() => onReact(uids.includes(myId) ? null : emoji)}>
          {emoji}{uids.length > 1 && <span>{uids.length}</span>}
        </button>
      ))}
    </div>
  );
}

// ---------- Voice messages ----------
let playing = null; // only one plays at a time
export function VoiceMessage({ path, ms }) {
  const url = useSignedUrl('chat-media', path);
  const ref = useRef(null);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);
  useEffect(() => () => { if (playing === ref.current) playing = null; }, []);

  function toggle(e) {
    e.stopPropagation();
    const a = ref.current;
    if (!a) return;
    if (!a.paused) return a.pause();
    if (playing && playing !== a) playing.pause();
    playing = a;
    a.play().catch((err) => { if (err.name !== 'AbortError') setFailed(true); });
  }
  if (failed) return <p className="msg-text">🎤 This phone can't play this voice message.</p>;
  return (
    <div className="voice" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="voice-btn" onClick={toggle} disabled={!url} aria-label={on ? 'Pause voice message' : 'Play voice message'}>
        {on ? '❚❚' : '▶'}
      </button>
      <span className="voice-bar"><span style={{ width: `${Math.min(100, (at / Math.max(1, ms || 1)) * 100)}%` }} /></span>
      <span className="voice-time">{mmss(on || at ? at : ms)}</span>
      {url && (
        <audio ref={ref} src={url} preload="none" onPlay={() => setOn(true)} onPause={() => setOn(false)}
          onTimeUpdate={(e) => setAt(e.target.currentTime * 1000)} onEnded={() => { setOn(false); setAt(0); }}
          onError={() => setFailed(true)} />
      )}
    </div>
  );
}

const MAX_MS = 3 * 60 * 1000;
const AUDIO_TYPES = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
export const canRecord = () => !!window.MediaRecorder && !!navigator.mediaDevices?.getUserMedia;

// Starts recording as soon as it appears. onSend(blob, ms) / onCancel() / onError(text).
export function VoiceRecorder({ onSend, onCancel, onError }) {
  const rec = useRef(null);
  const [ms, setMs] = useState(0);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const cb = useRef({});
  cb.current = { onSend, onCancel, onError };

  useEffect(() => {
    let gone = false;
    let stream;
    let timer;
    const chunks = [];
    const release = () => { clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      } catch {
        if (!gone) cb.current.onError('Allow the microphone to send voice messages.');
        return;
      }
      if (gone) return release();
      const type = AUDIO_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
      const failed = () => { release(); if (!gone) cb.current.onError("Couldn't start recording. Close other apps using the mic and try again."); };
      let r;
      try {
        r = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32000 });
      } catch { return failed(); }
      const started = Date.now();
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        const length = Math.min(Date.now() - started, MAX_MS);
        release();
        if (gone || !r.wanted) return;
        const blob = new Blob(chunks, { type: (r.mimeType || type || 'audio/webm').split(';')[0] });
        if (length < 600 || !blob.size) return cb.current.onError('Too short. Tap the mic, talk, then tap send.');
        cb.current.onSend(blob, length);
      };
      try { r.start(1000); } catch { return failed(); }
      rec.current = r;
      setReady(true);
      timer = setInterval(() => {
        const t = Date.now() - started;
        setMs(t);
        if (t >= MAX_MS && r.state === 'recording') { r.wanted = true; setBusy(true); r.stop(); }
      }, 200);
    })();
    return () => { gone = true; if (rec.current?.state === 'recording') rec.current.stop(); release(); };
  }, []);

  function finish() {
    const r = rec.current;
    if (!r || r.state !== 'recording') return;
    r.wanted = true;
    setBusy(true);
    r.stop();
  }
  return (
    <div className="composer-row voice-rec">
      <button type="button" className="icon-btn" onClick={onCancel} disabled={busy} aria-label="Cancel voice message"><CloseIcon /></button>
      <span className="grow"><i className="rec-dot" /> {busy ? 'Sending…' : ready ? `Recording ${mmss(ms)}` : 'Starting microphone…'}</span>
      <button type="button" className="icon-btn send" onClick={finish} disabled={!ready || busy} aria-label="Send voice message"><SendIcon /></button>
    </div>
  );
}

// ---------- Polls ----------
export function PollCard({ pollId, tick, myId, nameOf }) {
  const [poll, setPoll] = useState(null);
  const [votes, setVotes] = useState([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const loadVotes = () => supabase.from('poll_votes').select('option, user_id').eq('poll_id', pollId).then(({ data }) => data && setVotes(data));
  useEffect(() => { supabase.from('polls').select('*').eq('id', pollId).maybeSingle().then(({ data }) => setPoll(data)); }, [pollId]);
  useEffect(() => { loadVotes(); }, [pollId, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  async function vote(n) {
    setError('');
    const { error: err } = await supabase.rpc('vote_poll', { p_poll: pollId, p_option: n });
    if (err) setError(err.message);
    loadVotes();
  }
  if (!poll) return <p className="msg-text">📊 …</p>;
  const voters = new Set(votes.map((v) => v.user_id)).size;
  return (
    <div className="poll" onClick={(e) => e.stopPropagation()}>
      <strong>📊 {poll.question}</strong>
      {poll.multi && <span className="poll-note">Pick as many as you like</span>}
      {poll.options.map((o, i) => {
        const who = votes.filter((v) => v.option === i + 1).map((v) => v.user_id);
        const mine = who.includes(myId);
        return (
          <button key={i} type="button" className={`poll-opt${mine ? ' on' : ''}`} onClick={() => vote(i + 1)} aria-pressed={mine}>
            <span className="poll-fill" style={{ width: `${voters ? (who.length / voters) * 100 : 0}%` }} />
            <span className="poll-label">{mine ? '✓ ' : ''}{o}</span>
            <span className="poll-count">{who.length || ''}</span>
            {open && who.length > 0 && <span className="poll-who">{who.map(nameOf).join(', ')}</span>}
          </button>
        );
      })}
      <button type="button" className="poll-foot" onClick={() => setOpen((x) => !x)} disabled={!voters}>
        {voters === 0 ? 'No votes yet' : `${voters} ${voters === 1 ? 'person' : 'people'} voted · ${open ? 'hide' : 'see'} who`}
      </button>
      {error && <span className="small">{error}</span>}
    </div>
  );
}

export function PollComposer({ convId, onDone, onClose }) {
  const [q, setQ] = useState('');
  const [opts, setOpts] = useState(['', '']);
  const [multi, setMulti] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const filled = opts.filter((o) => o.trim()).length;
  const setOpt = (i, v) => setOpts((prev) => {
    const next = prev.map((o, j) => (j === i ? v : o));
    return next[next.length - 1].trim() && next.length < 10 ? [...next, ''] : next; // always one empty line to type in
  });
  async function create() {
    setBusy(true);
    setError('');
    const { data, error: err } = await supabase.rpc('create_poll', { p_conv: convId, p_question: q, p_options: opts, p_multi: multi });
    setBusy(false);
    if (err) return setError(err.message);
    onDone(data);
  }
  return (
    <div className="poll-composer card stack">
      <div className="row between"><strong>New poll</strong>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close poll"><CloseIcon /></button></div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Question" aria-label="Question" maxLength={200} autoFocus />
      {opts.map((o, i) => (
        <input key={i} value={o} onChange={(e) => setOpt(i, e.target.value)} placeholder={`Choice ${i + 1}`} aria-label={`Choice ${i + 1}`} maxLength={100} />
      ))}
      <label className="share-row"><input type="checkbox" checked={multi} onChange={(e) => setMulti(e.target.checked)} /> People can pick more than one</label>
      {error && <p className="error small">{error}</p>}
      <button type="button" className="btn primary" onClick={create} disabled={busy || !q.trim() || filled < 2}>{busy ? 'Sending…' : 'Send poll'}</button>
    </div>
  );
}

// ---------- Pinned messages (tap to jump, tap again for the next one) ----------
export function PinnedBar({ pins, onJump }) {
  const [i, setI] = useState(0);
  if (!pins.length) return null;
  const m = pins[i % pins.length];
  return (
    <button type="button" className="pinned-bar" onClick={() => { onJump(m.id); setI((x) => (x + 1) % pins.length); }}>
      <span aria-hidden>📌</span>
      <span className="pinned-text">{m.body || '📷 Photo'}</span>
      {pins.length > 1 && <span className="muted small">{(i % pins.length) + 1}/{pins.length}</span>}
    </button>
  );
}

// ---------- Search inside one chat ----------
export function ChatSearch({ convId, nameOf, onPick, onClose }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setRows(null); return undefined; }
    let alive = true;
    const t = setTimeout(async () => {
      const like = `%${term.replace(/[\\%_]/g, '\\$&')}%`;
      const { data } = await supabase.from('messages').select('id, sender_id, body, created_at')
        .eq('conversation_id', convId).is('gif', null).ilike('body', like).order('id', { ascending: false }).limit(50);
      if (alive) setRows(data ?? []);
    }, 300);
    return () => { alive = false; clearTimeout(t); };
  }, [q, convId]);
  return (
    <div className="chat-search">
      <div className="row">
        <input type="search" className="grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search this chat" aria-label="Search this chat" autoFocus />
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close search"><CloseIcon /></button>
      </div>
      {rows && (
        <ul className="list">
          {rows.length === 0 && <li className="muted small">Nothing found.</li>}
          {rows.map((m) => (
            <li key={m.id}>
              <button type="button" className="list-row" onClick={() => onPick(m.id)}>
                <span className="list-text">
                  <strong>{nameOf(m.sender_id)}</strong>
                  <span className="muted small">{m.body}</span>
                </span>
                <span className="muted small">{dayLabel(m.created_at)}, {clockTime(m.created_at)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
