// GIFs from KLIPY (free; Google shut down Tenor's API).
// KLIPY wants requests to come straight from the user's browser, so this key is public by design
// (like the Supabase anon key). It lives in .env / Cloudflare build variables as VITE_KLIPY_KEY.
// KLIPY rules we follow: search box says "Search KLIPY", results shown in KLIPY's order,
// media URLs used exactly as given (never copied to our storage).

const KEY = import.meta.env.VITE_KLIPY_KEY;
const BASE = 'https://api.klipy.com/api/v1';

export const gifsEnabled = !!KEY;

// Pick the first media file that exists, smallest-good-looking first.
function pickFile(item, sizes) {
  const files = item.file || item.files || {};
  for (const size of sizes) {
    for (const fmt of ['webp', 'gif']) {
      const f = files[size]?.[fmt];
      if (f?.url) return { url: f.url, w: f.width || 0, h: f.height || 0 };
    }
  }
  return null;
}

export async function fetchGifs({ q = '', page = 1, customerId, kind = 'gifs' }) {
  if (!KEY) throw new Error('GIFs are not set up yet.');
  const params = new URLSearchParams({ page: String(page), per_page: '24', customer_id: customerId || 'anon' });
  if (q) params.set('q', q);
  const url = `${BASE}/${KEY}/${kind}/${q ? 'search' : 'trending'}?${params}`;
  const res = await fetch(url);
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.result === false) {
    if (res.status === 429) throw new Error('Too many GIF searches right now. Try again in a bit.');
    throw new Error("Couldn't load GIFs.");
  }
  const list = json.data?.data ?? [];
  const items = list
    .filter((it) => !it.type || it.type === 'gif' || it.type === 'sticker')
    .map((it) => ({
      id: it.id ?? it.slug,
      title: it.title || 'GIF',
      thumb: pickFile(it, ['sm', 'xs', 'md']),
      full: pickFile(it, ['md', 'sm', 'hd']),
    }))
    .filter((it) => it.thumb && it.full);
  return { items, hasNext: !!json.data?.has_next };
}
