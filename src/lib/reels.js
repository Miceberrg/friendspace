import { supabase, callFunction } from './supabase';
import { compressVideo } from './media';
import { roomId } from './rooms';

export const REEL_MAX_SECONDS = 30;
const MAX_BYTES = 15 * 1024 * 1024;

export async function fetchReels({ before = null, author = null, reel = null, limit = 8 } = {}) {
  const { data, error } = await supabase.rpc('get_reels', {
    p_before: before, p_author: author, p_reel: reel, p_limit: limit, p_room: roomId(),
  });
  if (error) throw error;
  return data ?? [];
}

// Viewing links for the videos (they live in Backblaze; links last 3 hours).
// Cached so scrolling back and forth doesn't ask again.
const urlCache = new Map(); // id -> { url, until }
export async function getReelUrls(ids) {
  const now = Date.now();
  const missing = ids.filter((id) => !(urlCache.get(id)?.until > now));
  if (missing.length) {
    const { urls, expires_in: secs = 3600 } = await callFunction('reels', { action: 'urls', ids: missing });
    for (const [id, url] of Object.entries(urls ?? {})) {
      urlCache.set(id, { url, until: now + (secs - 300) * 1000 });
    }
  }
  return Object.fromEntries(ids.map((id) => [id, urlCache.get(id)?.url]).filter(([, u]) => u));
}

// On the live site, videos come through our Cloudflare worker (/v/…), which is much closer to
// the viewer than Backblaze's servers. The signed link stays the same, just the address changes.
// Locally (npm run dev) there is no worker, so the direct Backblaze link is used.
export function nearbyVideoUrl(url) {
  if (!url || !import.meta.env.PROD) return url;
  try {
    const u = new URL(url);
    if (!u.hostname.endsWith('.backblazeb2.com')) return url;
    return `/v${u.pathname}${u.search}`;
  } catch {
    return url;
  }
}

export async function setReelLiked(reelId, userId, liked) {
  const q = liked
    ? supabase.from('reel_likes').insert({ reel_id: reelId, user_id: userId })
    : supabase.from('reel_likes').delete().eq('reel_id', reelId).eq('user_id', userId);
  const { error } = await q;
  if (error && error.code !== '23505') throw error;
}

export async function deleteReel(id) {
  await callFunction('reels', { action: 'delete', id });
  urlCache.delete(id);
}

// Send a reel into one or more chats.
export async function shareReel(reelId, userId, conversationIds, note = '') {
  const rows = conversationIds.map((cid) => ({
    conversation_id: cid, sender_id: userId, body: note.trim(), shared: true, reel_id: reelId,
  }));
  const { error } = await supabase.from('messages').insert(rows);
  if (error) throw error;
}

// First frame of the video as a small picture (shown while the video loads, and in grids).
async function makePoster(blob) {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.src = URL.createObjectURL(blob);
  try {
    await new Promise((ok, fail) => {
      video.onloadeddata = ok;
      video.onerror = () => fail(new Error("Couldn't read the video"));
    });
    video.currentTime = Math.min(0.3, (video.duration || 1) / 2);
    await new Promise((ok) => { video.onseeked = ok; setTimeout(ok, 1500); });
    const scale = Math.min(1, 540 / Math.max(video.videoWidth, video.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(video.videoWidth * scale);
    c.height = Math.round(video.videoHeight * scale);
    c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
    const toBlob = (type) => new Promise((ok) => c.toBlob(ok, type, 0.72));
    const webp = await toBlob('image/webp');
    return webp?.type === 'image/webp' ? webp : await toBlob('image/jpeg');
  } finally {
    URL.revokeObjectURL(video.src);
  }
}

// Shrink to 720p / 30 s, make the cover, upload both, create the reel.
export async function postReel(userId, file, caption, onStatus = () => {}) {
  onStatus('Preparing video… 0%');
  const { blob, durationMs } = await compressVideo(file, {
    maxSeconds: REEL_MAX_SECONDS,
    maxShort: 720,
    bitrate: 1_500_000,
    onProgress: (p) => onStatus(`Preparing video… ${Math.round(p * 100)}%`),
  });
  if (blob.size > MAX_BYTES) throw new Error('This video is still too big after shrinking. Try a shorter one.');

  onStatus('Making cover…');
  const poster = await makePoster(blob);
  const posterPath = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${poster.type === 'image/webp' ? 'webp' : 'jpg'}`;
  const up = await supabase.storage.from('reels').upload(posterPath, poster, { contentType: poster.type });
  if (up.error) throw up.error;

  try {
    onStatus(`Uploading ${(blob.size / 1024 / 1024).toFixed(1)} MB…`);
    const { data: { session } } = await supabase.auth.getSession();
    const params = new URLSearchParams({
      action: 'upload', room: roomId(), poster: posterPath, duration_ms: String(Math.round(durationMs)), caption: caption.trim(),
    });
    const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/reels?${params}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${session.access_token}`,
        apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
        'Content-Type': blob.type.split(';')[0],
      },
      body: blob,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `Upload failed (${res.status})`);
    return json.id;
  } catch (err) {
    await supabase.storage.from('reels').remove([posterPath]);
    throw err;
  }
}
