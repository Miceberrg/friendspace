import { supabase } from './supabase';

// Following is a filter only: everyone in your rooms can still see your profile and posts.
export async function followInfo(userId) {
  const { data, error } = await supabase.rpc('follow_info', { p_user: userId });
  if (error) throw error;
  return data?.[0] ?? { followers: 0, following: 0, i_follow: false, follows_me: false };
}

export async function setFollowing(myId, userId, follow) {
  const { error } = follow
    ? await supabase.from('follows').insert({ follower_id: myId, followee_id: userId })
    : await supabase.from('follows').delete().eq('follower_id', myId).eq('followee_id', userId);
  if (error && error.code !== '23505') throw error; // 23505 = already following
}

// which = 'followers' (people who follow userId) or 'following' (people userId follows)
export async function followList(userId, which) {
  const q = which === 'followers'
    ? supabase.from('follows').select('created_at, p:profiles!follows_follower_id_fkey(id, username, display_name, avatar_path)').eq('followee_id', userId)
    : supabase.from('follows').select('created_at, p:profiles!follows_followee_id_fkey(id, username, display_name, avatar_path)').eq('follower_id', userId);
  const { data, error } = await q.order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r) => r.p).filter(Boolean); // people outside my rooms come back empty
}
