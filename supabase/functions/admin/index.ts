// Edge Function: admin
// Admin-only actions that need the service role key:
//   { action: "remove_member",  user_id }
//   { action: "reset_password", user_id, new_password }
// The caller must be logged in AND be the admin (checked below).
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
const USER_BUCKETS = ["avatars", "posts", "stories", "reels"];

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
  if (!me?.is_admin) return reply(403, { error: "Only the admin can do this" });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "Bad request" });
  }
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
      .from("messages").select("image_path").eq("sender_id", userId).not("image_path", "is", null);
    if (imgs?.length) {
      await admin.storage.from("chat-media").remove(imgs.map((m) => m.image_path as string));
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
