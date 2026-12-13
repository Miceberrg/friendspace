import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router-dom';
import { callFunction, supabase } from './supabase';
import { useAuth } from './auth';
import { BackIcon, CloseIcon, MicIcon, MicOffIcon, PhoneIcon } from '../components/Icons';

// One call at a time, kept alive above every screen (like Instagram):
// - on /chats/:id/call it fills the screen;
// - anywhere else it shrinks to a small floating window you can drag around, tap to open,
//   mute, or hang up — while you keep using the app.
// The Jitsi frame is created once and never moved in the page (moving it would restart the call);
// only its size/position changes.

const CallCtx = createContext({ call: null, openCall: () => {}, endCall: () => {} });
export const useCall = () => useContext(CallCtx);

const scripts = {};
function loadScript(src) {
  scripts[src] ??= new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.async = true;
    el.onload = resolve;
    el.onerror = () => { delete scripts[src]; reject(new Error("Couldn't load the call service. Check your internet.")); };
    document.head.appendChild(el);
  });
  return scripts[src];
}

export function CallProvider({ children }) {
  // call = { convId, video, start, key } — key changes to force a fresh call
  const [call, setCall] = useState(null);
  const openCall = useCallback((convId, { video = false, start = false } = {}) => {
    setCall((cur) => (cur?.convId === convId ? cur : { convId, video, start, key: Date.now() }));
  }, []);
  const endCall = useCallback(() => setCall(null), []);
  return (
    <CallCtx.Provider value={{ call, openCall, endCall }}>
      {children}
      {call && <CallHost key={call.key} call={call} onEnd={endCall} />}
    </CallCtx.Provider>
  );
}

function CallHost({ call, onEnd }) {
  const { convId, video, start } = call;
  const { profile: me } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const full = !!matchPath('/chats/:id/call', location.pathname) && location.pathname.includes(convId);
  const box = useRef(null);
  const apiRef = useRef(null);
  const [status, setStatus] = useState('connecting'); // connecting | live | error
  const [error, setError] = useState('');
  const [muted, setMuted] = useState(false);
  const [pos, setPos] = useState(null); // mini window position (null = default corner)
  const drag = useRef(null);

  const fullRef = useRef(full);
  fullRef.current = full;
  // navigate/onEnd change identity on every screen change; keep them in refs so the call never restarts.
  const navRef = useRef(navigate);
  navRef.current = navigate;
  const endRef = useRef(onEnd);
  endRef.current = onEnd;

  useEffect(() => {
    let gone = false;
    (async () => {
      try {
        const { jwt, room, app_id: appId } = await callFunction('calls', { conversation_id: convId });
        await loadScript(`https://8x8.vc/${appId}/external_api.js`);
        if (gone) return;
        const api = new window.JitsiMeetExternalAPI('8x8.vc', {
          roomName: room,
          jwt,
          parentNode: box.current,
          width: '100%',
          height: '100%',
          configOverwrite: {
            prejoinConfig: { enabled: false },
            startWithVideoMuted: !video,
            startWithAudioMuted: false,
            disableDeepLinking: true, // stay in the browser on phones
            disableInviteFunctions: true,
            enableWelcomePage: false,
            enableClosePage: false,
            hideConferenceSubject: true,
            toolbarButtons: ['microphone', 'camera', 'desktop', 'chat', 'raisehand', 'tileview',
              'select-background', 'toggle-camera', 'settings', 'hangup'],
          },
          interfaceConfigOverwrite: { MOBILE_APP_PROMO: false, SHOW_CHROME_EXTENSION_BANNER: false },
          userInfo: { displayName: me.display_name || me.username },
        });
        apiRef.current = api;
        api.addListener('videoConferenceJoined', async () => {
          setStatus('live');
          if (start) {
            await supabase.from('messages').insert({
              conversation_id: convId, sender_id: me.id,
              body: video ? '📹 Started a video call' : '📞 Started a call',
              call: video ? 'video' : 'voice',
            });
          }
        });
        api.addListener('audioMuteStatusChanged', ({ muted: m }) => setMuted(m));
        api.addListener('readyToClose', () => {
          if (fullRef.current) navRef.current(`/chats/${convId}`, { replace: true });
          endRef.current();
        });
      } catch (err) {
        if (!gone) { setError(err.message); setStatus('error'); }
      }
    })();
    return () => { gone = true; apiRef.current?.dispose(); apiRef.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start once per call (see refs above)
  }, [convId]);

  const hangUp = () => {
    if (apiRef.current) apiRef.current.executeCommand('hangup');
    if (full) navigate(`/chats/${convId}`, { replace: true });
    onEnd();
  };

  // ----- dragging the mini window (a tap without moving opens the call) -----
  const onPointerDown = (e) => {
    const r = e.currentTarget.parentElement.getBoundingClientRect();
    drag.current = { sx: e.clientX, sy: e.clientY, x: r.left, y: r.top, w: r.width, h: r.height, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.hypot(dx, dy) < 6) return;
    d.moved = true;
    setPos({
      x: Math.min(Math.max(8, d.x + dx), window.innerWidth - d.w - 8),
      y: Math.min(Math.max(8, d.y + dy), window.innerHeight - d.h - 8),
    });
  };
  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved) navigate(`/chats/${convId}/call`);
  };

  const miniStyle = !full && pos ? { left: pos.x, top: pos.y, right: 'auto', bottom: 'auto' } : undefined;

  return (
    <div className={full ? 'call-screen' : 'call-mini'} style={miniStyle}>
      {full && (
        <header className="call-head">
          <button className="icon-btn" onClick={() => navigate(`/chats/${convId}`)} aria-label="Keep call open and go back to the app">
            <BackIcon />
          </button>
          <span>{status === 'connecting' ? 'Connecting…' : 'Call'}</span>
          <span className="muted small call-hint">← keeps the call going in a small window</span>
        </header>
      )}
      {status === 'error' && (
        <div className="call-error card stack">
          <p className="error">{error}</p>
          <button className="btn" onClick={hangUp}>Close</button>
        </div>
      )}
      <div className="call-frame" ref={box} />
      {!full && (
        <>
          {/* Covers the video so taps/drags go to us, not into the call */}
          <div className="call-mini-touch" onPointerDown={onPointerDown} onPointerMove={onPointerMove}
            onPointerUp={onPointerUp} role="button" aria-label="Open call" tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && navigate(`/chats/${convId}/call`)} />
          <div className="call-mini-bar">
            {status === 'connecting' ? <span className="small">Connecting…</span> : (
              <button className="call-mini-btn" onClick={() => apiRef.current?.executeCommand('toggleAudio')}
                aria-label={muted ? 'Unmute' : 'Mute'}>{muted ? <MicOffIcon /> : <MicIcon />}</button>
            )}
            <button className="call-mini-btn end" onClick={hangUp} aria-label="Hang up"><PhoneIcon /></button>
          </div>
          {status === 'error' && <button className="call-mini-close" onClick={hangUp} aria-label="Close"><CloseIcon /></button>}
        </>
      )}
    </div>
  );
}
