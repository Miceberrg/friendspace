import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase } from './supabase';

// Rooms = separate spaces (own Everyone chat, feed, stories, reels, people).
// The app always shows ONE room at a time: the "current room", remembered on this device.
const RoomCtx = createContext(null);
const KEY = 'fs-room';

// The current room id, for helper files that aren't React components (feed, reels, chats…).
let current = null;
export const roomId = () => current;

export function RoomProvider({ userId, children }) {
  const [rooms, setRooms] = useState(null);
  const [picked, setPicked] = useState(() => localStorage.getItem(KEY));

  const reload = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_rooms');
    const list = error ? [] : data ?? [];
    setRooms(list);
    return list;
  }, []);

  useEffect(() => { reload(); }, [userId, reload]);

  const setRoom = useCallback((id) => {
    if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY);
    setPicked(id);
  }, []);

  const room = rooms?.find((r) => r.id === picked) ?? rooms?.[0] ?? null;
  current = room?.id ?? null;

  return (
    <RoomCtx.Provider value={{ rooms, room, setRoom, reload, isRoomAdmin: room?.my_role === 'admin' }}>
      {children}
    </RoomCtx.Provider>
  );
}

export const useRoom = () => useContext(RoomCtx);

// Profiles of the people in the current room (for pickers and search).
export function roomProfiles(select = 'id, username, display_name, avatar_path') {
  return supabase.from('profiles').select(`${select}, room_members!inner(room_id)`).eq('room_members.room_id', current);
}

export async function createRoom(name) {
  const { data, error } = await supabase.rpc('create_room', { p_name: name });
  if (error) throw error;
  return data;
}

export async function joinRoom(code) {
  const { data, error } = await supabase.rpc('join_room', { p_code: code });
  if (error) throw error;
  return data;
}
