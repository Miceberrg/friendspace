import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { callFunction, supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { BackIcon } from '../components/Icons';

// Full-screen call for one chat, using Jitsi as a Service (8x8.vc) embedded in the page.
// /chats/:id/call?video=1&start=1   video = camera on at start; start = post "Started a call" in the chat.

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

export default function Call() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const video = params.get('video') === '1';
  const start = params.get('start') === '1';
  const navigate = useNavigate();
  const { profile: me } = useAuth();
  const box = useRef(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let api;
    let gone = false;
    const leave = () => navigate(`/chats/${id}`, { replace: true });
    (async () => {
      try {
        const { jwt, room, app_id: appId } = await callFunction('calls', { conversation_id: id });
        await loadScript(`https://8x8.vc/${appId}/external_api.js`);
        if (gone) return;
        api = new window.JitsiMeetExternalAPI('8x8.vc', {
          roomName: room,
          jwt,
          parentNode: box.current,
          width: '100%',
          height: '100%',
          configOverwrite: {
            prejoinConfig: { enabled: false },
            startWithVideoMuted: !video,
            startWithAudioMuted: false,
            disableDeepLinking: true, // stay in the browser on phones (don't push the Jitsi app)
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
        api.addListener('videoConferenceJoined', async () => {
          setLoading(false);
          if (start) {
            // Tell the chat (and everyone's phone) that a call started.
            await supabase.from('messages').insert({
              conversation_id: id, sender_id: me.id,
              body: video ? '📹 Started a video call' : '📞 Started a call',
              call: video ? 'video' : 'voice',
            });
          }
        });
        api.addListener('readyToClose', leave);
      } catch (err) {
        if (!gone) { setError(err.message); setLoading(false); }
      }
    })();
    return () => { gone = true; api?.dispose(); };
  }, [id, video, start, me.id, me.display_name, me.username, navigate]);

  return (
    <div className="call-screen">
      <header className="call-head">
        <button className="icon-btn" onClick={() => navigate(`/chats/${id}`)} aria-label="Leave call"><BackIcon /></button>
        <span>{loading ? 'Connecting…' : 'Call'}</span>
      </header>
      {error && (
        <div className="call-error card stack">
          <p className="error">{error}</p>
          <button className="btn" onClick={() => navigate(`/chats/${id}`)}>Back to chat</button>
        </div>
      )}
      <div className="call-frame" ref={box} />
    </div>
  );
}
