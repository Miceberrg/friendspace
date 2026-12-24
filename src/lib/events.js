import { supabase } from './supabase';
import { roomId } from './rooms';

const SELECT = '*, creator:profiles!events_created_by_fkey(username, display_name), rsvps:event_rsvps(user_id, status, profile:profiles(id, username, display_name, avatar_path))';
// Events stay listed until 3 hours after they start.
export async function upcomingEvents(limit = 50) {
  const { data, error } = await supabase.from('events').select(SELECT).eq('room_id', roomId())
    .gt('starts_at', new Date(Date.now() - 3 * 3600e3).toISOString()).order('starts_at').limit(limit);
  if (error) throw error;
  return data ?? [];
}
export const eventTime = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
