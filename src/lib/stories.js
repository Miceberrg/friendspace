import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { compressImage, compressVideo } from './media';
import { roomId } from './rooms';

// Who has live stories right now (for the story bar and rings on avatars).
// Any screen can call storiesChanged() to make every ring refresh.
const EVENT = 'stories-changed';
export const storiesChanged = () => window.dispatchEvent(new Event(EVENT));

export function useActiveStories() {
  const [list, setList] = useState(null);
  const load = useCallback(async () => {
    const { data } = await supabase.rpc('active_stories', { p_room: roomId() });
    setList(data ?? []);
  }, []);
  useEffect(() => {
    load();
    window.addEventListener(EVENT, load);
    return () => window.removeEventListener(EVENT, load);
  }, [load]);
  return list;
}

// Upload a photo or video story. onStatus(text) reports progress.
export async function postStory(userId, file, onStatus = () => {}) {
  let blob;
  let type;
  let durationMs = null;
  if (file.type.startsWith('video/')) {
    onStatus('Preparing video… 0%');
    const v = await compressVideo(file, {
      maxSeconds: 15,
      onProgress: (p) => onStatus(`Preparing video… ${Math.round(p * 100)}%`),
    });
    blob = v.blob;
    durationMs = Math.min(v.durationMs, 15500);
    type = 'video';
  } else {
    onStatus('Preparing photo…');
    blob = await compressImage(file, { maxSize: 1920, quality: 0.8 });
    type = 'image';
  }
  if (blob.size > 10 * 1024 * 1024) throw new Error('That file is too big even after shrinking. Try a shorter clip.');

  onStatus('Uploading…');
  const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('webm') ? 'webm' : blob.type.includes('webp') ? 'webp' : 'jpg';
  const path = `${userId}/story-${Date.now()}.${ext}`;
  const { error: upErr } = await supabase.storage.from('stories').upload(path, blob, { contentType: blob.type });
  if (upErr) throw upErr;
  const { error } = await supabase
    .from('stories')
    .insert({ author_id: userId, media_path: path, media_type: type, duration_ms: durationMs, room_id: roomId() });
  if (error) {
    await supabase.storage.from('stories').remove([path]);
    throw error;
  }
  storiesChanged();
}
