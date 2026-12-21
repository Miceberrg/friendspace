// Edge Function: cleanup-stories
// Called every hour by pg_cron (see migration 003). Deletes stories older than 24h
// AND their photo/video files, so free storage doesn't fill up.
// Only runs when the request carries the secret stored in app_settings.cron_secret.
import { createClient } from "npm:@supabase/supabase-js@2";

Deno.serve(async (req) => {
  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  const { data: secret } = await admin
    .from("app_settings").select("value").eq("key", "cron_secret").single();
  if (!secret || req.headers.get("x-cron-secret") !== secret.value) {
    return new Response("Forbidden", { status: 403 });
  }

  let deleted = 0;
  // Work in batches so one run can't time out.
  for (let round = 0; round < 10; round++) {
    const { data: expired, error } = await admin
      .from("stories").select("id, media_path")
      .lte("expires_at", new Date().toISOString())
      .limit(200);
    if (error) return new Response(error.message, { status: 500 });
    if (!expired?.length) break;

    await admin.storage.from("stories").remove(expired.map((s) => s.media_path));
    await admin.from("stories").delete().in("id", expired.map((s) => s.id));
    deleted += expired.length;
  }

  // Snaps: once everyone has opened (and replayed or let the replay time pass), or after 30 days,
  // the file goes. The row stays a week so the sender still sees "Opened"; streaks live in snap_log.
  let snapFiles = 0;
  for (let round = 0; round < 10; round++) {
    const { data: done, error } = await admin.rpc("snaps_to_clean");
    if (error) return new Response(error.message, { status: 500 });
    if (!done?.length) break;
    await admin.storage.from("snaps").remove(done.map((s: { media_path: string }) => s.media_path));
    await admin.from("snaps").update({ media_path: null }).in("id", done.map((s: { id: string }) => s.id));
    snapFiles += done.length;
  }
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
  await admin.from("snaps").delete().is("media_path", null).lt("created_at", weekAgo);

  return new Response(JSON.stringify({ deleted, snapFiles }), { headers: { "Content-Type": "application/json" } });
});
