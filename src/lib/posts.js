import { supabase } from './supabase';
import { compressImageInfo } from './media';
import { roomId } from './rooms';

export async function fetchFeed({ before = null, author = null, post = null, limit = 10, following = false } = {}) {
  const args = { p_before: before, p_author: author, p_post: post, p_limit: limit, p_room: roomId() };
  if (following) args.p_following = true;
  const { data, error } = await supabase.rpc('get_feed', args);
  if (error) throw error;
  return data ?? [];
}

export async function setLiked(postId, userId, liked) {
  const q = liked
    ? supabase.from('post_likes').insert({ post_id: postId, user_id: userId })
    : supabase.from('post_likes').delete().eq('post_id', postId).eq('user_id', userId);
  const { error } = await q;
  if (error && error.code !== '23505') throw error; // 23505 = already liked
}

export async function deletePost(post) {
  const { error } = await supabase.from('posts').delete().eq('id', post.id);
  if (error) throw error;
  await supabase.storage.from('posts').remove(post.image_paths);
}

// Shrink + upload up to 10 photos, then create the post.
export async function createPost(userId, files, caption, onStatus = () => {}) {
  const key = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const paths = [];
  let aspect = 1;
  try {
    for (let i = 0; i < files.length; i++) {
      onStatus(`Uploading photo ${i + 1} of ${files.length}…`);
      const { blob, width, height } = await compressImageInfo(files[i], { maxSize: 1440, quality: 0.8 });
      if (i === 0) aspect = Math.min(1.91, Math.max(0.8, width / height)); // Instagram-style limits
      const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
      const path = `${userId}/${key}-${i}.${ext}`;
      const { error } = await supabase.storage.from('posts').upload(path, blob, { contentType: blob.type });
      if (error) throw error;
      paths.push(path);
    }
    onStatus('Posting…');
    const { data, error } = await supabase
      .from('posts')
      .insert({ author_id: userId, caption: caption.trim(), image_paths: paths, aspect, room_id: roomId() })
      .select('id')
      .single();
    if (error) throw error;
    return data.id;
  } catch (err) {
    if (paths.length) await supabase.storage.from('posts').remove(paths);
    throw err;
  }
}
