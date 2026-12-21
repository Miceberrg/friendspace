// Edge Function: push
// Sends Web Push notifications to members' phones/computers. Called only by the
// database (triggers via pg_net) with the internal secret in "x-cron-secret".
//   { notification_id }  -> push one in-app notification to its owner
//   { message_id }       -> push a chat message to the other members (unless they muted the chat)
//   { snap_id }          -> tell each recipient they got a snap
//   { action: "setup" }  -> create the push key pair once (kept in app_settings; private half never leaves)
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const SUBJECT = "https://lzuakjrwqoncskxreuft.supabase.co"; // contact URL push services require
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

Deno.serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: settings } = await db.from("app_settings").select("key, value")
    .in("key", ["cron_secret", "vapid_public", "vapid_private"]);
  const s = Object.fromEntries((settings ?? []).map((r) => [r.key, r.value]));
  if (!s.cron_secret || req.headers.get("x-cron-secret") !== s.cron_secret) return json(403, { error: "Forbidden" });

  const body = await req.json().catch(() => ({}));

  // ---------- one-time key setup ----------
  if (body.action === "setup") {
    if (s.vapid_public) return json(200, { ok: true, existed: true });
    const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
    const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)); // 65 bytes, uncompressed
    await db.from("app_settings").insert([
      { key: "vapid_public", value: b64url(raw) },
      { key: "vapid_private", value: jwk.d! },
    ]);
    return json(200, { ok: true, created: true });
  }

  if (!s.vapid_public || !s.vapid_private) return json(503, { error: "Push keys not set up" });
  webpush.setVapidDetails(SUBJECT, s.vapid_public, s.vapid_private);

  const name = (p?: { display_name?: string; username?: string } | null) => p?.display_name || p?.username || "Someone";
  let recipients: string[] = [];
  let payload: { title: string; body: string; url: string; tag: string; call?: boolean } | null = null;

  // ---------- an in-app notification ----------
  if (body.notification_id) {
    const { data: n } = await db.from("notifications")
      .select("*, actor:profiles!notifications_actor_id_fkey(username, display_name), conv:conversations(name)")
      .eq("id", body.notification_id).maybeSingle();
    if (!n) return json(200, { skipped: "gone" });
    const who = name(n.actor);
    const texts: Record<string, [string, string]> = {
      post_like: [`${who} liked your post`, `/p/${n.post_id}`],
      post_comment: [`${who} commented: ${n.snippet ?? ""}`, `/p/${n.post_id}`],
      reel_like: [`${who} liked your reel`, `/reels/${n.reel_id}`],
      reel_comment: [`${who} commented on your reel: ${n.snippet ?? ""}`, `/reels/${n.reel_id}`],
      reel_share: [`${who} shared your reel`, `/reels/${n.reel_id}`],
      group_add: [`${who} added you to ${n.conv?.name ?? "a group"}`, `/chats/${n.conversation_id}`],
      story_view: [`${who} viewed your story`, `/notifications`],
      birthday: [`It's ${who}'s birthday today 🎂`, `/u/${n.actor?.username ?? ""}`],
      follow: [`${who} started following you`, `/u/${n.actor?.username ?? ""}`],
      new_post: [`${who} posted${n.snippet ? `: ${n.snippet}` : " a photo"}`, `/p/${n.post_id}`],
      new_reel: [`${who} posted a reel${n.snippet ? `: ${n.snippet}` : ""}`, `/reels/${n.reel_id}`],
      game_invite: [`${who} challenged you to ${n.snippet === "checkers" ? "checkers" : "chess"} ♟`, `/games/${n.game_id}`],
      tournament_match: [`🏆 Your tournament match vs ${who} is ready${n.snippet ? ` (${n.snippet})` : ""}`, `/games/${n.game_id}`],
      game_turn: [`Your move vs ${who} (${n.snippet === "checkers" ? "checkers" : "chess"})`, `/games/${n.game_id}`],
      mention: [`${who} mentioned you${n.conv?.name ? ` in ${n.conv.name}` : ""}: ${n.snippet ?? ""}`,
        n.conversation_id ? `/chats/${n.conversation_id}` : n.post_id ? `/p/${n.post_id}` : `/reels/${n.reel_id}`],
    };
    // A mention in a chat you haven't muted already buzzes as a normal chat message — don't buzz twice.
    if (n.kind === "mention" && n.conversation_id) {
      const { data: cm } = await db.from("conversation_members").select("muted")
        .eq("conversation_id", n.conversation_id).eq("user_id", n.user_id).maybeSingle();
      if (cm && !cm.muted) return json(200, { skipped: "chat push covers it" });
    }
    const [text, url] = texts[n.kind] ?? [`${who} did something`, "/notifications"];
    recipients = [n.user_id];
    payload = { title: "Friendspace", body: text, url, tag: `n-${n.kind}-${n.post_id ?? n.reel_id ?? n.story_id ?? n.id}` };
  }

  // ---------- a chat message ----------
  if (body.message_id) {
    const { data: m } = await db.from("messages")
      .select("id, conversation_id, sender_id, body, image_path, shared, call, sender:profiles(username, display_name), conv:conversations(kind, name)")
      .eq("id", body.message_id).maybeSingle();
    if (!m) return json(200, { skipped: "gone" });
    // Game room chat: only calls buzz phones (people chatting there are already looking at it).
    if (m.conv?.kind === "game" && !m.call) return json(200, { skipped: "game room chat" });
    const { data: members } = await db.from("conversation_members").select("user_id")
      .eq("conversation_id", m.conversation_id).eq("muted", false).neq("user_id", m.sender_id);
    recipients = (members ?? []).map((r) => r.user_id);
    const who = name(m.sender);
    const what = m.body?.trim() || (m.image_path ? "📷 Photo" : m.shared ? "🎬 Shared a reel" : "");
    const title = m.conv?.kind === "dm" ? who : m.conv?.kind === "everyone" ? "Everyone" : m.conv?.kind === "game" ? `🎮 ${m.conv?.name || "Game room"}` : (m.conv?.name || "Group");
    payload = {
      title,
      body: m.conv?.kind === "dm" ? what : `${who}: ${what}`,
      url: `/chats/${m.conversation_id}`,
      tag: `chat-${m.conversation_id}`,
    };
    // A call: ring like a phone call (long vibration, stays on screen, Join / Decline buttons).
    if (m.call) {
      const kind = m.call === "video" ? "video call" : "voice call";
      payload = {
        title: m.conv?.kind === "dm" ? `📞 ${who}` : `📞 ${title}`,
        body: m.conv?.kind === "dm" ? `Incoming ${kind}…` : `${who} started a ${kind}`,
        url: `/chats/${m.conversation_id}/call${m.call === "video" ? "?video=1" : ""}`,
        tag: `call-${m.conversation_id}`,
        call: true,
      } as typeof payload;
    }
  }

  // ---------- a snap ----------
  if (body.snap_id) {
    const { data: sn } = await db.from("snaps")
      .select("id, sender_id, media_type, sender:profiles(username, display_name)")
      .eq("id", body.snap_id).maybeSingle();
    if (!sn) return json(200, { skipped: "gone" });
    const { data: rs } = await db.from("snap_recipients").select("user_id").eq("snap_id", sn.id);
    recipients = (rs ?? []).map((r) => r.user_id);
    const who = name(sn.sender);
    payload = {
      title: `📸 ${who}`,
      body: sn.media_type === "video" ? "sent you a video snap" : "sent you a snap",
      url: "/snaps",
      tag: `snap-${sn.sender_id}`,
    };
  }

  if (!payload || !recipients.length) return json(200, { sent: 0 });

  const { data: subs } = await db.from("push_subscriptions").select("id, endpoint, p256dh, auth").in("user_id", recipients);
  let sent = 0;
  const dead: number[] = [];
  await Promise.all((subs ?? []).map(async (sub) => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        // Calls: deliver right away, and drop after a minute (a late ring is useless).
        payload?.call ? { TTL: 60, urgency: "high" } : { TTL: 60 * 60 * 24, urgency: "normal" },
      );
      sent++;
    } catch (err) {
      const code = (err as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) dead.push(sub.id); // phone unsubscribed / app removed
      else console.error("push failed", code, (err as Error).message);
    }
  }));
  if (dead.length) await db.from("push_subscriptions").delete().in("id", dead);
  return json(200, { sent, removed: dead.length });
});
