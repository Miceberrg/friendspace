// Things that only exist when Friendspace runs inside the Android app (Capacitor).
// In a normal browser every function here does nothing.
import { Capacitor } from '@capacitor/core';

export const isNativeApp = Capacitor.isNativePlatform();

const CALL_NOTICE_ID = 4711;
const HANGUP_BUTTON = 1;
let plugin = null;
const fg = async () => {
  if (!plugin) {
    const m = await import('@capawesome-team/capacitor-android-foreground-service');
    plugin = { FG: m.ForegroundService, ServiceType: m.ServiceType };
  }
  return plugin;
};

// Keeps the call (and the microphone) running while the app is in the background, with an
// "On a call" notification: tap it to come back, or Hang up. Returns a stop function.
export async function startCallService({ onHangUp, onOpen }) {
  if (!isNativeApp) return () => {};
  const { FG, ServiceType } = await fg();
  const handles = [];
  try {
    try { await FG.requestPermissions(); } catch { /* notifications refused: the service still runs */ }
    handles.push(await FG.addListener('buttonClicked', (e) => { if (e.buttonId === HANGUP_BUTTON) onHangUp?.(); }));
    handles.push(await FG.addListener('notificationTapped', () => { FG.moveToForeground().catch(() => {}); onOpen?.(); }));
    await FG.startForegroundService({
      id: CALL_NOTICE_ID,
      title: 'On a Friendspace call',
      body: 'Tap to go back to the call.',
      smallIcon: 'ic_stat_notify',
      serviceType: ServiceType.Microphone,
      silent: true,
      buttons: [{ id: HANGUP_BUTTON, title: 'Hang up' }],
    });
  } catch (e) {
    console.warn('call service failed', e);
  }
  return () => {
    handles.forEach((h) => h.remove().catch(() => {}));
    FG.stopForegroundService().catch(() => {});
  };
}

// ---------- Push notifications in the Android app (Firebase Cloud Messaging) ----------
// The website uses Web Push; the app's built-in browser can't, so the app gets a Firebase
// token instead and saves it with save_fcm_token(). The push function sends to both.
const TOKEN_KEY = 'fs-fcm-token';
const OFF_KEY = 'fs-fcm-off';
let pushMod = null;
const push = async () => (pushMod ??= (await import('@capacitor/push-notifications')).PushNotifications);
let tokenWaiters = [];

async function saveToken(token) {
  const { supabase } = await import('./supabase');
  const { error } = await supabase.rpc('save_fcm_token', { p_token: token });
  if (error) throw error;
  localStorage.setItem(TOKEN_KEY, token);
}

// Run once when a member opens the app: listeners, channels, and register unless they turned it off.
export function initNativePush(navigate) {
  if (!isNativeApp) return () => {};
  let handles = [];
  let cancelled = false;
  (async () => {
    const P = await push();
    if (cancelled) return;
    handles = await Promise.all([
      P.addListener('registration', async ({ value }) => {
        try { await saveToken(value); tokenWaiters.forEach((w) => w.ok()); } catch (e) { tokenWaiters.forEach((w) => w.fail(e)); }
        tokenWaiters = [];
      }),
      P.addListener('registrationError', (e) => { tokenWaiters.forEach((w) => w.fail(new Error(e.error))); tokenWaiters = []; }),
      // Tapping a notification opens the page it is about.
      P.addListener('pushNotificationActionPerformed', ({ notification }) => {
        const url = notification?.data?.url;
        if (typeof url === 'string' && url.startsWith('/')) navigate(url);
      }),
    ]);
    try {
      await P.createChannel({ id: 'default', name: 'Messages and activity', importance: 4, visibility: 1, vibration: true });
      await P.createChannel({ id: 'calls', name: 'Calls', description: 'Rings when someone calls you', importance: 5, visibility: 1, vibration: true, sound: 'ring.wav' });
    } catch { /* older Android: no channels */ }
    if (localStorage.getItem(OFF_KEY) !== '1') {
      const perm = await P.checkPermissions();
      if (perm.receive === 'granted' || perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
        const asked = perm.receive === 'granted' ? perm : await P.requestPermissions();
        if (asked.receive === 'granted') await P.register();
      }
    }
  })().catch((e) => console.warn('push setup failed', e));
  return () => { cancelled = true; handles.forEach((h) => h.remove()); };
}

export async function nativePushState() {
  const P = await push();
  const perm = await P.checkPermissions();
  if (perm.receive === 'denied') return 'denied';
  return localStorage.getItem(TOKEN_KEY) && localStorage.getItem(OFF_KEY) !== '1' ? 'on' : 'off';
}

export async function enableNativePush() {
  const P = await push();
  const perm = await P.requestPermissions();
  if (perm.receive !== 'granted') throw new Error('Notifications are blocked. Allow them in Android Settings → Apps → Friendspace.');
  localStorage.removeItem(OFF_KEY);
  const done = new Promise((ok, fail) => tokenWaiters.push({ ok, fail }));
  await P.register();
  await Promise.race([done, new Promise((_, fail) => setTimeout(() => fail(new Error('No answer from Firebase')), 15000))]);
}

export async function forgetNativeDevice() {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return;
  try {
    const { supabase } = await import('./supabase');
    await supabase.from('push_subscriptions').delete().eq('fcm_token', token);
  } catch { /* ignore */ }
  localStorage.removeItem(TOKEN_KEY);
}

export async function disableNativePush() {
  localStorage.setItem(OFF_KEY, '1');
  await forgetNativeDevice();
  try { await (await push()).unregister(); } catch { /* ignore */ }
}
