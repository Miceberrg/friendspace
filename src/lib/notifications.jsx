import { disableNativePush, enableNativePush, forgetNativeDevice, isNativeApp, nativePushState } from './native';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase } from './supabase';

// ---------- Unread count (for the heart badge), kept live with realtime ----------
const Ctx = createContext({ unread: 0, refresh: () => {} });

export function NotificationsProvider({ userId, children }) {
  const [unread, setUnread] = useState(0);

  const refresh = useCallback(async () => {
    const { count } = await supabase
      .from('notifications').select('id', { count: 'exact', head: true })
      .eq('user_id', userId).is('read_at', null);
    setUnread(count ?? 0);
  }, [userId]);

  useEffect(() => {
    refresh();
    const ch = supabase
      .channel(`notif:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, refresh)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [userId, refresh]);

  return <Ctx.Provider value={{ unread, refresh }}>{children}</Ctx.Provider>;
}
export const useNotifications = () => useContext(Ctx);

// ---------- Phone / computer push ----------
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isInstalled = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

// 'insecure' | 'unsupported' | 'ios-install' (iPhone: add to Home Screen first) | 'denied' | 'on' | 'off'
export async function pushState() {
  if (isNativeApp) return nativePushState();
  if (!window.isSecureContext) return 'insecure'; // e.g. phone on http://192.168… before Phase 7
  if (isIos() && !isInstalled()) return 'ios-install';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

const keyBytes = (b64) => {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

export async function enablePush() {
  if (isNativeApp) return enableNativePush();
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications were not allowed. You can allow them in your browser settings.');
  const { data: publicKey, error } = await supabase.rpc('get_push_public_key');
  if (error || !publicKey) throw new Error("Push isn't set up on the server yet.");
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const j = sub.toJSON();
  const { error: saveErr } = await supabase.rpc('save_push_subscription', {
    p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth,
  });
  if (saveErr) throw saveErr;
}

export async function disablePush() {
  if (isNativeApp) return disableNativePush();
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;
  await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
  await sub.unsubscribe();
}

// Call on log-out so this device stops getting that person's notifications.
export async function forgetThisDevice() {
  if (isNativeApp) return forgetNativeDevice();
  try {
    if (!('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
      await sub.unsubscribe();
    }
  } catch {
    /* ignore */
  }
}
