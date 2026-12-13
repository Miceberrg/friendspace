import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { supabase } from './supabase';
import { compressImage } from './media';
import { roomId } from './rooms';

// Keeps my inbox (conversation list + unread counts) live for the whole app.
const ChatsContext = createContext(null);

export function ChatsProvider({ userId, room, children }) {
  const [conversations, setConversations] = useState(null);
  const timer = useRef(null);

  // The chat list of the current room.
  const refresh = useCallback(async () => {
    if (!room) { setConversations([]); return; }
    const { data, error } = await supabase.rpc('my_conversations', { p_room: room });
    if (!error && roomId() === room) setConversations(data ?? []);
  }, [room]);

  // Many events can arrive at once; refresh at most every 300 ms.
  const refreshSoon = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(refresh, 300);
  }, [refresh]);

  useEffect(() => {
    refresh();
    // Realtime only delivers rows I'm allowed to see (Row Level Security).
    const channel = supabase
      .channel(`inbox:${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, refreshSoon)
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, refreshSoon)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'conversation_members' }, refreshSoon)
      .subscribe();
    // Catch up when the app comes back to the foreground (phones pause background tabs).
    const onVisible = () => document.visibilityState === 'visible' && refresh();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      supabase.removeChannel(channel);
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(timer.current);
    };
  }, [userId, refresh, refreshSoon]);

  const totalUnread = (conversations ?? []).reduce((n, c) => n + (c.unread || 0), 0);

  return (
    <ChatsContext.Provider value={{ conversations, refresh, totalUnread }}>{children}</ChatsContext.Provider>
  );
}

export const useChats = () => useContext(ChatsContext);

export function convTitle(c) {
  if (c.kind === 'everyone') return 'Everyone';
  if (c.kind === 'dm') return c.other_display_name || c.other_username || 'Removed member';
  return c.name || 'Group';
}

// Upload a chat picture into "<conversation>/<me>/<file>" in the private chat-media bucket.
export async function uploadChatImage(conversationId, userId, file, prefix = 'img', maxSize = 1280) {
  const blob = await compressImage(file, { maxSize, quality: 0.8 });
  const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${conversationId}/${userId}/${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage.from('chat-media').upload(path, blob, { contentType: blob.type });
  if (error) throw error;
  return path;
}

export async function openDm(otherId) {
  const { data, error } = await supabase.rpc('get_or_create_dm', { other: otherId, p_room: roomId() });
  if (error) throw error;
  return data;
}
