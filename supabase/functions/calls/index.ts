// Edge Function: calls
// Gives a member a short-lived Jitsi (JaaS) token for ONE chat's call room.
//   { conversation_id }   (logged-in member)  -> { jwt, room, app_id }
//   { action: "setup" }   (x-cron-secret)     -> make the signing key pair once; returns only the PUBLIC key
//                                               (uploaded to the JaaS console). Private key stays in app_settings.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const b64 = (buf: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const b64url = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const textB64url = (obj: unknown) => b64url(btoa(unescape(encodeURIComponent(JSON.stringify(obj)))));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json(405, { error: "Method not allowed" });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: rows } = await db.from("app_settings").select("key, value")
    .in("key", ["cron_secret", "jaas_app_id", "jaas_key_id", "jaas_private", "jaas_public"]);
  const s = Object.fromEntries((rows ?? []).map((r) => [r.key, r.value]));
  const body = await req.json().catch(() => ({}));

  // ---------- one-time key setup (database only) ----------
  if (body.action === "setup") {
    if (!s.cron_secret || req.headers.get("x-cron-secret") !== s.cron_secret) return json(403, { error: "Forbidden" });
    if (!s.jaas_private) {
      const pair = await crypto.subtle.generateKey(
        { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
        true, ["sign", "verify"],
      );
      const priv = b64(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
      const pub = b64(await crypto.subtle.exportKey("spki", pair.publicKey));
      const pem = `-----BEGIN PUBLIC KEY-----\n${pub.match(/.{1,64}/g)!.join("\n")}\n-----END PUBLIC KEY-----\n`;
      await db.from("app_settings").upsert([{ key: "jaas_private", value: priv }, { key: "jaas_public", value: pem }]);
      s.jaas_public = pem;
    }
    return json(200, { ok: true });
  }

  // ---------- a call token for a member ----------
  const token = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
  const { data: auth } = await db.auth.getUser(token);
  if (!auth?.user) return json(401, { error: "Please log in again" });
  if (!s.jaas_app_id || !s.jaas_key_id || !s.jaas_private) return json(503, { error: "Calls aren't set up yet" });

  const conv = String(body.conversation_id ?? "");
  const { data: member } = await db.from("conversation_members").select("user_id")
    .eq("conversation_id", conv).eq("user_id", auth.user.id).maybeSingle();
  if (!member) return json(403, { error: "You're not in this chat" });

  const { data: me } = await db.from("profiles").select("username, display_name, avatar_path").eq("id", auth.user.id).single();
  let avatar = "";
  if (me?.avatar_path) {
    const { data: signed } = await db.storage.from("avatars").createSignedUrl(me.avatar_path, 60 * 60 * 6);
    avatar = signed?.signedUrl ?? "";
  }

  const room = `fs${conv.replace(/-/g, "")}`; // one fixed room per chat
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT", kid: `${s.jaas_app_id}/${s.jaas_key_id}` };
  const payload = {
    aud: "jitsi", iss: "chat", sub: s.jaas_app_id, room,
    iat: now, nbf: now - 10, exp: now + 60 * 60 * 3,
    context: {
      user: { id: auth.user.id, name: me?.display_name || me?.username || "Friend", avatar, email: "", moderator: true },
      features: { livestreaming: false, recording: false, transcription: false, "outbound-call": false, "sip-outbound-call": false },
    },
  };
  const unsigned = `${textB64url(header)}.${textB64url(payload)}`;
  const der = Uint8Array.from(atob(s.jaas_private), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = b64url(b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned))));
  return json(200, { jwt: `${unsigned}.${sig}`, room: `${s.jaas_app_id}/${room}`, app_id: s.jaas_app_id });
});
