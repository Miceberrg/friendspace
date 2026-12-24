// Edge Function: admin
// Actions that need the service role key:
//   { action: "remove_member",  user_id }                 overall admin only
//   { action: "reset_password", user_id, new_password }   overall admin only
//   { action: "delete_room",    room_id }                 room admins + overall admin
// The caller must be logged in (checked below).
import { createClient } from "npm:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

// Delete reel videos from Backblaze B2 (same secrets as the "reels" function).
async function deleteB2Videos(keys: string[]) {
  const keyId = Deno.env.get("B2_KEY_ID"), secret = Deno.env.get("B2_APP_KEY");
  const bucket = Deno.env.get("B2_BUCKET"), endpoint = Deno.env.get("B2_ENDPOINT")?.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!keys.length || !keyId || !secret || !bucket || !endpoint) return;
  const aws = new AwsClient({ accessKeyId: keyId, secretAccessKey: secret, service: "s3", region: endpoint.split(".")[1] });
  for (const key of keys) {
    await aws.fetch(`https://${endpoint}/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`, { method: "DELETE" });
  }
}

// Remove storage files in batches (skips empty paths).
// deno-lint-ignore no-explicit-any
async function removeFiles(db: any, bucket: string, paths: string[]) {
  const list = paths.filter(Boolean);
  for (let i = 0; i < list.length; i += 500) await db.storage.from(bucket).remove(list.slice(i, i + 500));
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function reply(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// Every storage bucket that may hold a member's files in a "<user id>/..." folder.
// Add new buckets here as later phases create them.
const USER_BUCKETS = ["avatars", "posts", "stories", "reels", "snaps"];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  // Who is calling?
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: userData, error: userErr } = await admin.auth.getUser(token);
  if (userErr || !userData?.user) return reply(401, { error: "Please log in again" });
  const callerId = userData.user.id;

  const { data: me } = await admin.from("profiles").select("is_admin").eq("id", callerId).maybeSingle();
  if (!me) return reply(403, { error: "Not a member" });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "Bad request" });
  }

  // Room admins (and the overall admin) can delete a room with everything in it.
  if (body.action === "delete_room") {
    const roomId = String(body.room_id ?? "");
    if (!/^[0-9a-f-]{36}$/i.test(roomId)) return reply(400, { error: "Missing room" });
    const { data: room } = await admin.from("rooms").select("id, is_main").eq("id", roomId).maybeSingle();
    if (!room) return reply(404, { error: "Room not found" });
    if (room.is_main) return reply(400, { error: "The Main room can't be deleted" });
    if (!me.is_admin) {
      const { data: mine } = await admin.from("room_members").select("role")
        .eq("room_id", roomId).eq("user_id", callerId).maybeSingle();
      if (mine?.role !== "admin") return reply(403, { error: "Only room admins can delete the room" });
    }
    // Delete the room's files first, then the room (its posts, stories, reels and chats go with it).
    const { data: reels } = await admin.from("reels").select("video_key, poster_path").eq("room_id", roomId);
    await deleteB2Videos((reels ?? []).map((r) => r.video_key as string));
    await removeFiles(admin, "reels", (reels ?? []).map((r) => r.poster_path as string));
    const { data: posts } = await admin.from("posts").select("image_paths").eq("room_id", roomId);
    await removeFiles(admin, "posts", (posts ?? []).flatMap((p) => (p.image_paths as string[]) ?? []));
    const { data: stories } = await admin.from("stories").select("media_path").eq("room_id", roomId);
    await removeFiles(admin, "stories", (stories ?? []).map((s) => s.media_path as string));
    const { data: snaps } = await admin.from("snaps").select("media_path").eq("room_id", roomId);
    await removeFiles(admin, "snaps", (snaps ?? []).map((s) => s.media_path as string));
    const { data: convs } = await admin.from("conversations").select("id, avatar_path").eq("room_id", roomId);
    const convIds = (convs ?? []).map((c) => c.id as string);
    const chatFiles = (convs ?? []).map((c) => c.avatar_path as string);
    for (let i = 0; i < convIds.length; i += 100) {
      const { data: media } = await admin.from("messages").select("image_path, audio_path")
        .in("conversation_id", convIds.slice(i, i + 100)).or("image_path.not.is.null,audio_path.not.is.null");
      chatFiles.push(...(media ?? []).flatMap((m) => [m.image_path, m.audio_path]).filter(Boolean) as string[]);
    }
    await removeFiles(admin, "chat-media", chatFiles);
    const { error } = await admin.from("rooms").delete().eq("id", roomId);
    if (error) return reply(400, { error: error.message });
    return reply(200, { ok: true });
  }

  if (!me.is_admin) return reply(403, { error: "Only the admin can do this" });
  const userId = String(body.user_id ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return reply(400, { error: "Missing member" });

  if (body.action === "remove_member") {
    if (userId === callerId) return reply(400, { error: "You can't remove yourself" });

    // Delete their uploaded files first (free-tier storage is precious).
    for (const bucket of USER_BUCKETS) {
      const { data: files } = await admin.storage.from(bucket).list(userId, { limit: 1000 });
      if (files?.length) {
        await admin.storage.from(bucket).remove(files.map((f) => `${userId}/${f.name}`));
      }
    }
    // Reel videos live in Backblaze.
    const { data: reels } = await admin.from("reels").select("video_key").eq("author_id", userId);
    await deleteB2Videos((reels ?? []).map((r) => r.video_key as string));
    // Chat photos live at "<conversation>/<user>/<file>", so find them via their messages.
    const { data: imgs } = await admin
      .from("messages").select("image_path, audio_path").eq("sender_id", userId).or("image_path.not.is.null,audio_path.not.is.null");
    if (imgs?.length) {
      await admin.storage.from("chat-media").remove(imgs.flatMap((m) => [m.image_path, m.audio_path]).filter(Boolean) as string[]);
    }
    // Deleting the login also deletes their profile, memberships and messages (ON DELETE CASCADE).
    const { error } = await admin.auth.admin.deleteUser(userId);
    if (error) return reply(400, { error: error.message });
    return reply(200, { ok: true });
  }

  if (body.action === "reset_password") {
    const pw = String(body.new_password ?? "");
    if (pw.length < 8) return reply(400, { error: "Password must be at least 8 characters" });
    const { error } = await admin.auth.admin.updateUserById(userId, { password: pw });
    if (error) return reply(400, { error: error.message });
    return reply(200, { ok: true });
  }

  return reply(400, { error: "Unknown action" });
});
