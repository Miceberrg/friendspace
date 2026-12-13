import { useEffect, useState } from 'react';
import { supabase } from './supabase';

// Buckets are private, so files are shown via temporary signed links.
// Links are cached in memory so the same picture isn't re-signed on every render.
const TTL_SECONDS = 60 * 60;
const cache = new Map(); // "bucket/path" -> { url, expires } or Promise

export async function getSignedUrl(bucket, path) {
  if (!path) return null;
  const key = `${bucket}/${path}`;
  const hit = cache.get(key);
  if (hit instanceof Promise) return hit;
  if (hit && hit.expires - Date.now() > 5 * 60 * 1000) return hit.url;

  const p = supabase.storage
    .from(bucket)
    .createSignedUrl(path, TTL_SECONDS)
    .then(({ data, error }) => {
      if (error || !data) {
        cache.delete(key);
        return null;
      }
      cache.set(key, { url: data.signedUrl, expires: Date.now() + TTL_SECONDS * 1000 });
      return data.signedUrl;
    });
  cache.set(key, p);
  return p;
}

export function useSignedUrl(bucket, path) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let alive = true;
    setUrl(null);
    if (path) getSignedUrl(bucket, path).then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [bucket, path]);
  return url;
}
