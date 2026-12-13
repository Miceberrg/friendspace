// Edge Function: signup
// Creates a member account ONLY if the invite code is right.
// Public sign-ups are disabled in Supabase, so this is the only way in.
// The service role key is provided automatically by Supabase inside Edge Functions —
// it never goes to the browser.
import { createClient } from "npm:@supabase/supabase-js@2";

// Must match EMAIL_DOMAIN in src/lib/supabase.js. Usernames become "<username>@<this>".
// No emails are ever sent to these addresses.
const EMAIL_DOMAIN = "friendspace.local";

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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: "Bad request" });
  }

  const username = String(body.username ?? "").trim().toLowerCase();
  const password = String(body.password ?? "");
  const displayName = String(body.display_name ?? "").trim().slice(0, 50);
  const inviteCode = String(body.invite_code ?? "").trim();

  if (!/^[a-z0-9_.]{3,20}$/.test(username)) {
    return reply(400, { error: "Username must be 3–20 characters: letters, numbers, _ or ." });
  }
  if (password.length < 8) return reply(400, { error: "Password must be at least 8 characters" });

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );

  // Each room has its own invite code; the code decides which room the new member joins.
  const { data: room, error: roomErr } = inviteCode
    ? await admin.from("rooms").select("id").eq("invite_code", inviteCode).maybeSingle()
    : { data: null, error: null };
  if (roomErr) return reply(500, { error: "Server is not set up yet" });

  if (!room) {
    await new Promise((r) => setTimeout(r, 1000)); // slow down guessing
    return reply(403, { error: "That invite code is not right" });
  }

  const { data: taken } = await admin
    .from("profiles").select("id").eq("username", username).maybeSingle();
  if (taken) return reply(409, { error: "That username is taken" });

  const { error: createErr } = await admin.auth.admin.createUser({
    email: `${username}@${EMAIL_DOMAIN}`,
    password,
    email_confirm: true,
    user_metadata: { username, display_name: displayName || username, room_id: room.id },
  });
  if (createErr) {
    const msg = /already/i.test(createErr.message) ? "That username is taken" : createErr.message;
    return reply(400, { error: msg });
  }

  return reply(200, { ok: true });
});
