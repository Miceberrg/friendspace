// Edge Function: reels
// The only place that talks to Backblaze B2, where reel videos are stored.
// The Backblaze key lives in Supabase "Edge Function secrets" (never in the app):
//   B2_KEY_ID, B2_APP_KEY, B2_BUCKET, B2_ENDPOINT (e.g. s3.us-west-004.backblazeb2.com)
//
//   POST ?action=upload&poster=<path>&duration_ms=<n>&caption=<text>   body = the video file
//        -> stores the video in Backblaze and creates the reel row  { id }
//   POST { action: "urls", ids: [...] }   -> short-lived viewing links  { urls: { id: url } }
//   POST { action: "delete", id }         -> author or admin deletes reel + video + poster
import { createClient } from "npm:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MAX_BYTES = 15 * 1024 * 1024;              // one reel
const QUOTA_BYTES = Math.floor(9.5 * 1024 ** 3);  // stop before Backblaze's free 10 GB
const LINK_SECONDS = 3 * 60 * 60;                 // viewing links last 3 hours

function b2() {
  const keyId = Deno.env.get("B2_KEY_ID"), secret = Deno.env.get("B2_APP_KEY");
  const bucket = Deno.env.get("B2_BUCKET"), endpoint = Deno.env.get("B2_ENDPOINT")?.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!keyId || !secret || !bucket || !endpoint) return null;
  const region = endpoint.split(".")[1] ?? "us-west-004"; // s3.<region>.backblazeb2.com
  const aws = new AwsClient({ accessKeyId: keyId, secretAccessKey: secret, service: "s3", region });
  const url = (key: string) => `https://${endpoint}/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  return { aws, url };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Who is calling? Must be a logged-in member.
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: userData } = await db.auth.getUser(token);
  const uid = userData?.user?.id;
  if (!uid) return reply(401, { error: "Please log in again" });
  const { data: me } = await db.from("profiles").select("id, is_admin").eq("id", uid).maybeSingle();
  if (!me) return reply(403, { error: "Not a member" });

  const store = b2();
  if (!store) return reply(503, { error: "Video storage isn't set up yet (Backblaze keys missing)" });

  const q = new URL(req.url).searchParams;

  // ---------- upload ----------
  if (q.get("action") === "upload") {
    const type = (req.headers.get("Content-Type") ?? "").split(";")[0].trim();
    if (type !== "video/mp4" && type !== "video/webm") return reply(400, { error: "Only MP4 or WebM videos" });
    const poster = q.get("poster") ?? "";
    if (!poster.startsWith(`${uid}/`) || poster.includes("..")) return reply(400, { error: "Bad cover picture" });
    const durationMs = Math.round(Number(q.get("duration_ms")));
    if (!(durationMs >= 500 && durationMs <= 31000)) return reply(400, { error: "Reels can be up to 30 seconds" });
    const caption = (q.get("caption") ?? "").trim().slice(0, 2200);
    // Which room the reel is posted in (apps that don't send one yet: the Main room).
    let roomId = q.get("room") ?? "";
    if (!roomId) {
      const { data: main } = await db.from("rooms").select("id").eq("is_main", true).maybeSingle();
      roomId = main?.id ?? "";
    }
    if (!/^[0-9a-f-]{36}$/i.test(roomId)) return reply(400, { error: "Missing room" });
    if (!me.is_admin) {
      const { data: inRoom } = await db.from("room_members").select("user_id")
        .eq("room_id", roomId).eq("user_id", uid).maybeSingle();
      if (!inRoom) return reply(403, { error: "You're not in that room" });
    }

    const declared = Number(req.headers.get("Content-Length") ?? 0);
    if (declared > MAX_BYTES) return reply(413, { error: "Video is too big (max 15 MB)" });
    const body = new Uint8Array(await req.arrayBuffer());
    if (!body.length) return reply(400, { error: "Empty video" });
    if (body.length > MAX_BYTES) return reply(413, { error: "Video is too big (max 15 MB)" });

    const { data: sizes } = await db.from("reels").select("size_bytes");
    const usedBytes = (sizes ?? []).reduce((n, r) => n + Number(r.size_bytes), 0);
    // The weekly backup lives in the same free 10 GB.
    const { data: bk } = await db.from("app_settings").select("value").eq("key", "backup_status").maybeSingle();
    let backupBytes = 0;
    try { backupBytes = Number(JSON.parse(bk?.value ?? "{}").bytes) || 0; } catch { /* none yet */ }
    if (usedBytes + backupBytes + body.length > QUOTA_BYTES) {
      return reply(507, { error: "Video storage is full. Ask the admin to delete some old reels." });
    }

    const id = crypto.randomUUID();
    const key = `${uid}/${id}.${type === "video/mp4" ? "mp4" : "webm"}`;
    const put = await store.aws.fetch(store.url(key), { method: "PUT", body, headers: { "Content-Type": type } });
    if (!put.ok) {
      console.error("B2 upload failed", put.status, await put.text());
      return reply(502, { error: "Couldn't save the video. Try again." });
    }
    const { error } = await db.from("reels").insert({
      id, author_id: uid, video_key: key, poster_path: poster, caption, duration_ms: durationMs, size_bytes: body.length,
      room_id: roomId,
    });
    if (error) {
      await store.aws.fetch(store.url(key), { method: "DELETE" });
      return reply(400, { error: error.message });
    }
    return reply(200, { id });
  }

  let json: Record<string, unknown>;
  try {
    json = await req.json();
  } catch {
    return reply(400, { error: "Bad request" });
  }

  // ---------- viewing links ----------
  if (json.action === "urls") {
    const ids = (Array.isArray(json.ids) ? json.ids : []).map(String).filter((s) => /^[0-9a-f-]{36}$/i.test(s)).slice(0, 30);
    if (!ids.length) return reply(200, { urls: {} });
    let query = db.from("reels").select("id, video_key").in("id", ids);
    if (!me.is_admin) {
      // Only reels from rooms the caller is in.
      const { data: mine } = await db.from("room_members").select("room_id").eq("user_id", uid);
      query = query.in("room_id", (mine ?? []).map((m) => m.room_id as string));
    }
    const { data: rows } = await query;
    const urls: Record<string, string> = {};
    for (const r of rows ?? []) {
      const signed = await store.aws.sign(`${store.url(r.video_key)}?X-Amz-Expires=${LINK_SECONDS}`, {
        method: "GET",
        aws: { signQuery: true },
      });
      urls[r.id] = signed.url;
    }
    return reply(200, { urls, expires_in: LINK_SECONDS });
  }

  // ---------- delete ----------
  if (json.action === "delete") {
    const { data: reel } = await db.from("reels").select("id, author_id, video_key, poster_path")
      .eq("id", String(json.id ?? "")).maybeSingle();
    if (!reel) return reply(404, { error: "Reel not found" });
    if (reel.author_id !== uid && !me.is_admin) return reply(403, { error: "You can only delete your own reels" });
    const del = await store.aws.fetch(store.url(reel.video_key), { method: "DELETE" });
    if (!del.ok && del.status !== 404) return reply(502, { error: "Couldn't delete the video. Try again." });
    await db.from("reels").delete().eq("id", reel.id);
    await db.storage.from("reels").remove([reel.poster_path]);
    return reply(200, { ok: true });
  }

  return reply(400, { error: "Unknown action" });
});
