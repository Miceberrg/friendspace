// Friendspace Worker (Cloudflare, free plan).
// 1. Serves the app files (the `dist` folder) like before.
// 2. /v/<bucket>/<file>?<signed link>  ->  passes reel videos through from Backblaze.
//    Why: Backblaze only has servers in North America/Europe. Going through Cloudflare means
//    the phone talks to a nearby Cloudflare server (there are some in Bangladesh), which is much
//    faster on mobile data, and Backblaze -> Cloudflare traffic is free (it doesn't count toward
//    Backblaze's free download limit).
//    It only forwards SIGNED links for our own bucket: without the app's 3-hour signature,
//    Backblaze refuses, so this can't be used to read anything else.
const PASS_REQUEST = ['range', 'if-range', 'if-none-match', 'if-modified-since'];
const PASS_RESPONSE = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];

async function video(request, env, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405 });
  const path = url.pathname.slice(2); // "/<bucket>/<file>"
  if (!env.B2_HOST || !env.B2_BUCKET || !path.startsWith(`/${env.B2_BUCKET}/`) || !url.searchParams.has('X-Amz-Signature')) {
    return new Response('Not found', { status: 404 });
  }
  const headers = new Headers();
  for (const h of PASS_REQUEST) { const v = request.headers.get(h); if (v) headers.set(h, v); }
  const upstream = await fetch(`https://${env.B2_HOST}${path}${url.search}`, { method: request.method, headers });
  const out = new Headers();
  for (const h of PASS_RESPONSE) { const v = upstream.headers.get(h); if (v) out.set(h, v); }
  out.set('cache-control', 'private, max-age=10800');
  out.set('x-content-type-options', 'nosniff');
  return new Response(upstream.body, { status: upstream.status, headers: out });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/v/')) return video(request, env, url);
    return env.ASSETS.fetch(request);
  },
};
