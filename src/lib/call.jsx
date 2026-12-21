import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { matchPath, useLocation, useNavigate } from 'react-router-dom';
import { callFunction, supabase } from './supabase';
import { useAuth } from './auth';
import { BackIcon, CloseIcon, MicIcon, MicOffIcon, PhoneIcon, VideoIcon } from '../components/Icons';
import Avatar from '../components/Avatar';
import { ring, ringback } from './ringtone';
import { unlockAudio } from './media';
import { initNativePush, isNativeApp, startCallService } from './native';
import { gameRoomForChat, joinGameRoom } from './games';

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
  const navigate = useNavigate();

  // Tapping a notification switches screens inside the open app (no reload), so a call survives it.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return undefined;
    const onMsg = (e) => {
      if (e.data?.type === 'fs-navigate' && typeof e.data.url === 'string' && e.data.url.startsWith('/')) navigate(e.data.url);
    };
    navigator.serviceWorker.addEventListener('message', onMsg);
    return () => navigator.serviceWorker.removeEventListener('message', onMsg);
  }, [navigate]);
  // Android app: notification taps + Firebase registration.
  useEffect(() => initNativePush(navigate), [navigate]);
  const openCall = useCallback((convId, { video = false, start = false } = {}) => {
    setCall((cur) => (cur?.convId === convId ? cur : { convId, video, start, key: Date.now() }));
  }, []);
  const endCall = useCallback(() => setCall(null), []);

  // ----- Incoming calls: someone posts a "Started a call" message in one of my chats -----
  const { profile: me } = useAuth();
  const [incoming, setIncoming] = useState(null); // { convId, video, who, avatar, title }
  const dismissIncoming = useCallback(() => setIncoming(null), []);
  const callRef = useRef(call);
  const navRef = useRef(navigate);
  navRef.current = navigate;
  callRef.current = call;
  useEffect(() => {
    // Phones only allow sound after a tap: switch the sound engine on at the first tap, so a
    // later incoming call can ring.
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true, capture: true });
    return () => window.removeEventListener('pointerdown', unlock, { capture: true });
  }, []);
  useEffect(() => {
    if (!me?.id) return undefined;
    const channel = supabase.channel(`calls:${me.id}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, async ({ new: m }) => {
        // Someone in my call tapped "Game room": everyone in the call goes there (the call keeps going).
        if (m.game_room_id && m.sender_id !== me.id && callRef.current?.convId === m.conversation_id
            && Date.now() - new Date(m.created_at).getTime() < 60_000) {
          joinGameRoom(m.game_room_id).then(() => navRef.current(`/games/room/${m.game_room_id}`)).catch(() => {});
          return;
        }
        if (!m.call || m.sender_id === me.id) return;
        if (Date.now() - new Date(m.created_at).getTime() > 60_000) return;
        if (callRef.current?.convId === m.conversation_id) return; // already in that call
        const [{ data: cm }, { data: conv }, { data: who }] = await Promise.all([
          supabase.from('conversation_members').select('muted').eq('conversation_id', m.conversation_id).eq('user_id', me.id).maybeSingle(),
          supabase.from('conversations').select('kind, name').eq('id', m.conversation_id).maybeSingle(),
          supabase.from('profiles').select('username, display_name, avatar_path').eq('id', m.sender_id).maybeSingle(),
        ]);
        if (!cm || cm.muted) return; // muted chats don't ring
        const whoName = who?.display_name || who?.username || 'Someone';
        setIncoming({
          convId: m.conversation_id,
          video: m.call === 'video',
          who: whoName,
          avatar: who?.avatar_path,
          title: conv?.kind === 'dm' ? whoName : conv?.kind === 'everyone' ? 'Everyone' : conv?.name || 'Group',
          group: conv?.kind !== 'dm',
        });
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [me?.id]);

  return (
    <CallCtx.Provider value={{ call, openCall, endCall }}>
      {children}
      {incoming && !call && <IncomingCall info={incoming} onDone={dismissIncoming} />}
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
  const stopRingRef = useRef(null);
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
          // Caller hears a soft ringback until someone else joins (max 45 s).
          if (start && (api.getNumberOfParticipants?.() ?? 1) <= 1) {
            const stop = ringback();
            stopRingRef.current = stop;
            setTimeout(() => { if (stopRingRef.current === stop) { stop(); stopRingRef.current = null; } }, 45_000);
          }
          if (start) {
            await supabase.from('messages').insert({
              conversation_id: convId, sender_id: me.id,
              body: video ? '📹 Started a video call' : '📞 Started a call',
              call: video ? 'video' : 'voice',
            });
          }
        });
        api.addListener('participantJoined', () => { stopRingRef.current?.(); stopRingRef.current = null; });
        api.addListener('audioMuteStatusChanged', ({ muted: m }) => setMuted(m));
        api.addListener('readyToClose', () => {
          if (fullRef.current) navRef.current(`/chats/${convId}`, { replace: true });
          endRef.current();
        });
      } catch (err) {
        if (!gone) { setError(err.message); setStatus('error'); }
      }
    })();
    return () => {
      gone = true;
      stopRingRef.current?.(); stopRingRef.current = null;
      apiRef.current?.dispose(); apiRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- start once per call (see refs above)
  }, [convId]);

  // ----- Keep the call going when you leave the app (as far as phones allow) -----
  // 1. Screen stays on during a call while the app is open.
  // 2. Phone call controls (Android shows them in the notification shade): hang up, mute.
  // 3. Leaving the app shows a "Call still going" notification: tap to come back, or Hang up.
  const hangUpRef = useRef(null);

  // ----- Floating window (picture-in-picture) -----
  // Android only lets an app keep the MICROPHONE while it is on screen. A browser page in the
  // background still plays sound but its mic is muted. In picture-in-picture the app stays "on
  // screen" as a small floating window over other apps, so the mic keeps working (like WhatsApp/Meet).
  // The call itself is inside the 8x8 frame, which we can't float, so we float our own little
  // "On a call" card (a canvas drawn every second) instead. Tapping it brings you back.
  const pipVideoRef = useRef(null);
  const pipCanvasRef = useRef(null);
  const startedAt = useRef(Date.now());
  const pipSupported = typeof document !== 'undefined' && document.pictureInPictureEnabled;
  useEffect(() => {
    if (!pipSupported || status !== 'live') return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = 480; canvas.height = 270;
    pipCanvasRef.current = canvas;
    const g = canvas.getContext('2d');
    const draw = () => {
      const secs = Math.floor((Date.now() - startedAt.current) / 1000);
      const grad = g.createLinearGradient(0, 0, 480, 270);
      grad.addColorStop(0, '#3a2a5c'); grad.addColorStop(1, '#0b0b0f');
      g.fillStyle = grad; g.fillRect(0, 0, 480, 270);
      g.fillStyle = '#fff'; g.textAlign = 'center';
      g.font = 'bold 34px sans-serif'; g.fillText('📞 On a call', 240, 105);
      g.font = '30px sans-serif';
      g.fillText(`${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`, 240, 155);
      g.fillStyle = '#bbb'; g.font = '22px sans-serif'; g.fillText('Friendspace · tap to go back', 240, 215);
    };
    draw();
    const timer = setInterval(draw, 1000);
    const v = pipVideoRef.current;
    if (v) {
      v.srcObject = canvas.captureStream(2);
      v.play().catch(() => {});
    }
    return () => {
      clearInterval(timer);
      if (document.pictureInPictureElement === v) document.exitPictureInPicture().catch(() => {});
      if (v) v.srcObject = null;
    };
  }, [status, pipSupported]);
  const enterPip = useCallback(async () => {
    const v = pipVideoRef.current;
    if (!v || document.pictureInPictureElement) return;
    try {
      if (v.paused) await v.play();
      await v.requestPictureInPicture();
    } catch { /* not allowed right now */ }
  }, []);
  // Tapping the floating window brings you back into the full call.
  useEffect(() => {
    const v = pipVideoRef.current;
    if (!v) return undefined;
    const onLeave = () => { if (!document.hidden) navRef.current(`/chats/${convId}/call`); };
    v.addEventListener('leavepictureinpicture', onLeave);
    return () => v.removeEventListener('leavepictureinpicture', onLeave);
  }, [convId]);

  useEffect(() => {
    if (status !== 'live') return undefined;
    let lock = null;
    const keepAwake = async () => {
      try { if (!document.hidden && 'wakeLock' in navigator) lock = await navigator.wakeLock.request('screen'); } catch { /* not allowed */ }
    };
    const ms = navigator.mediaSession;
    const set = (action, fn) => { try { ms?.setActionHandler(action, fn); } catch { /* not supported here */ } };
    if (ms && window.MediaMetadata) {
      ms.metadata = new MediaMetadata({ title: 'Friendspace call', artist: 'Tap to return to the call', artwork: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }] });
      set('hangup', () => hangUpRef.current?.());
      set('togglemicrophone', () => apiRef.current?.executeCommand('toggleAudio'));
      set('togglecamera', () => apiRef.current?.executeCommand('toggleVideo'));
      // Newer Chrome: float automatically when you leave the app during a call.
      set('enterpictureinpicture', () => enterPip());
    }
    const notifyLeft = async () => {
      try {
        if (Notification.permission !== 'granted' || !('serviceWorker' in navigator)) return;
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification('Call still going', {
          body: 'Tap to go back to your Friendspace call.',
          tag: 'fs-call', renotify: false, silent: true, requireInteraction: true,
          icon: '/icon-192.png', badge: '/badge-72.png',
          data: { url: `/chats/${convId}/call` },
          actions: [{ action: 'hangup', title: 'Hang up' }],
        });
      } catch { /* notifications not available */ }
    };
    const clearNotice = async () => {
      try {
        const reg = await navigator.serviceWorker?.ready;
        (await reg?.getNotifications({ tag: 'fs-call' }))?.forEach((n) => n.close());
      } catch { /* ignore */ }
    };
    const onVisible = () => {
      if (document.hidden) { if (!isNativeApp) notifyLeft(); }
      else { clearNotice(); keepAwake(); }
    };
    const onSwMsg = (e) => { if (e.data?.type === 'fs-call-hangup') hangUpRef.current?.(); };
    // Android app: a real "On a call" service keeps the microphone working in the background.
    let stopService = null;
    let gone = false;
    if (isNativeApp) {
      startCallService({
        onHangUp: () => hangUpRef.current?.(),
        onOpen: () => navigate(`/chats/${convId}/call`),
      }).then((stop) => { if (gone) stop(); else stopService = stop; });
    }
    keepAwake();
    document.addEventListener('visibilitychange', onVisible);
    navigator.serviceWorker?.addEventListener('message', onSwMsg);
    return () => {
      gone = true;
      stopService?.();
      document.removeEventListener('visibilitychange', onVisible);
      navigator.serviceWorker?.removeEventListener('message', onSwMsg);
      lock?.release().catch(() => {});
      clearNotice();
      if (ms) { ms.metadata = null; ['hangup', 'togglemicrophone', 'togglecamera', 'enterpictureinpicture'].forEach((a) => set(a, null)); }
    };
  }, [status, convId, enterPip, navigate]);
  useEffect(() => { try { navigator.mediaSession?.setMicrophoneActive?.(!muted); } catch { /* ignore */ } }, [muted]);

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

  hangUpRef.current = hangUp;

  const toGameRoom = async () => {
    try {
      const id = await gameRoomForChat(convId);
      navigate(`/games/room/${id}`);
    } catch (e) {
      window.alert(e.message);
    }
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
          {pipSupported && status === 'live' && (
            <button type="button" className="btn small call-float" onClick={enterPip}>⧉ Float</button>
          )}
          <button type="button" className="btn small call-float" onClick={toGameRoom}
            title="Takes everyone in this call to a game room. The call keeps going.">🎮 Game room</button>
        </header>
      )}
      {status === 'error' && (
        <div className="call-error card stack">
          <p className="error">{error}</p>
          <button className="btn" onClick={hangUp}>Close</button>
        </div>
      )}
      <div className="call-frame" ref={box} />
      {/* Hidden source for the floating "On a call" window */}
      <video ref={pipVideoRef} className="pip-source" muted playsInline aria-hidden="true" />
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
            {pipSupported && status === 'live' && (
              <button className="call-mini-btn" onClick={enterPip} aria-label="Float over other apps">⧉</button>
            )}
            <button className="call-mini-btn end" onClick={hangUp} aria-label="Hang up"><PhoneIcon /></button>
          </div>
          {status === 'error' && <button className="call-mini-close" onClick={hangUp} aria-label="Close"><CloseIcon /></button>}
        </>
      )}
    </div>
  );
}

// Full-screen "Incoming call" with ringtone. Rings for 40 s, then gives up quietly.
function IncomingCall({ info, onDone }) {
  const navigate = useNavigate();
  useEffect(() => {
    const stop = ring();
    const t = setTimeout(onDone, 40_000);
    return () => { stop(); clearTimeout(t); };
  }, [onDone]);
  const accept = () => {
    onDone();
    navigate(`/chats/${info.convId}/call${info.video ? '?video=1' : ''}`);
  };
  return (
    <div className="incoming-call" role="dialog" aria-label="Incoming call">
      <div className="incoming-top">
        <Avatar path={info.avatar} name={info.who} size={96} />
        <h2>{info.title}</h2>
        <p className="muted">
          {info.group ? `${info.who} started a ${info.video ? 'video' : 'voice'} call` : `Incoming ${info.video ? 'video' : 'voice'} call…`}
        </p>
      </div>
      <div className="incoming-actions">
        <button type="button" className="incoming-btn decline" onClick={onDone} aria-label="Decline">
          <PhoneIcon /><span>Decline</span>
        </button>
        <button type="button" className="incoming-btn accept" onClick={accept} aria-label="Accept">
          {info.video ? <VideoIcon /> : <PhoneIcon />}<span>Accept</span>
        </button>
      </div>
    </div>
  );
}
