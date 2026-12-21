import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { roomId } from './rooms';

// Snaps: photos / short videos sent privately to picked people in the current room.
// Each person can open a snap once and replay it once (within 10 minutes); then it's gone.

// ---------- Badge: how many unopened snaps I have in this room (kept live) ----------
const Ctx = createContext({ unopened: 0, refresh: () => {} });

export function SnapsProvider({ userId, room, children }) {
  const [unopened, setUnopened] = useState(0);
  const refresh = useCallback(async () => {
    const { data } = await supabase.rpc('unopened_snap_count', { p_room: room });
    setUnopened(data ?? 0);
  }, [room]);

  useEffect(() => {
    refresh();
    const ch = supabase
      .channel(`snaps:${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'snap_recipients', filter: `user_id=eq.${userId}` }, refresh)
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [userId, refresh]);

  return <Ctx.Provider value={{ unopened, refresh }}>{children}</Ctx.Provider>;
}
export const useSnaps = () => useContext(Ctx);

// ---------- Data ----------
export async function snapFriends() {
  const { data, error } = await supabase.rpc('snap_friends', { p_room: roomId() });
  if (error) throw error;
  return data ?? [];
}

export async function snapsFrom(senderId) {
  const { data, error } = await supabase.rpc('snaps_from', { p_sender: senderId, p_room: roomId() });
  if (error) throw error;
  return data ?? [];
}

// Opens (or replays) a snap and returns it with a short-lived link to its file.
export async function openSnap(id) {
  const { data, error } = await supabase.rpc('open_snap', { p_snap: id });
  if (error) throw error;
  const snap = data?.[0];
  if (!snap) throw new Error('This snap is gone');
  const { data: signed, error: e2 } = await supabase.storage.from('snaps').createSignedUrl(snap.media_path, 120);
  if (e2) throw e2;
  return { ...snap, url: signed.signedUrl };
}

export async function sendSnap(userId, { blob, type, durationMs, caption, captionY, stickers, to }) {
  const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('webm') ? 'webm' : blob.type.includes('webp') ? 'webp' : 'jpg';
  const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const contentType = blob.type.split(';')[0] || (type === 'video' ? 'video/mp4' : 'image/jpeg');
  const { error: upErr } = await supabase.storage.from('snaps').upload(path, blob, { contentType });
  if (upErr) throw upErr;
  const { error } = await supabase.rpc('send_snap', {
    p_path: path, p_type: type, p_duration: durationMs ?? null, p_caption: caption || null,
    p_caption_y: captionY, p_stickers: stickers, p_to: to, p_room: roomId(),
  });
  if (error) {
    await supabase.storage.from('snaps').remove([path]);
    throw error;
  }
}

// Bangladesh date as YYYY-MM-DD (streak days are counted in Bangladesh time).
export function dhakaDay(offsetDays = 0) {
  const d = new Date(Date.now() + 6 * 3600e3 + offsetDays * 864e5);
  return d.toISOString().slice(0, 10);
}
