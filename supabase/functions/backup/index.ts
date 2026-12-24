// Edge Function: backup
// Weekly copy of the database and photos into the private Backblaze bucket, under "backups/".
// Called by pg_cron (header x-cron-secret) or by the admin's "Back up now" button (their login).
//   backups/db-<date>.json.gz   every table except server keys, device addresses and disappearing things. Last 4 kept.
//   backups/files/<bucket>/...  profile pictures, posts, chat photos + voice messages, reel covers (never stories/snaps)
//   backups/manifest.json       what's stored. Files deleted in the app are removed here 28 days later.
// Passwords are NOT in the backup: after a full restore the admin would set new ones.
import { createClient } from "npm:@supabase/supabase-js@2";
import { AwsClient } from "npm:aws4fetch@1.0.20";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const KEEP_DB = 4;
const KEEP_DELETED_MS = 28 * 864e5;
const TIME_BUDGET_MS = 90_000; // stop copying before the function is cut off; the next run continues

type Manifest = { db: { key: string; bytes: number }[]; files: Record<string, { s: number; gone?: number }> };

function b2() {
  const keyId = Deno.env.get("B2_KEY_ID"), secret = Deno.env.get("B2_APP_KEY");
  const bucket = Deno.env.get("B2_BUCKET"), endpoint = Deno.env.get("B2_ENDPOINT")?.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (!keyId || !secret || !bucket || !endpoint) return null;
  const aws = new AwsClient({ accessKeyId: keyId, secretAccessKey: secret, service: "s3", region: endpoint.split(".")[1] ?? "us-west-004" });
  const url = (key: string) => `https://${endpoint}/${bucket}/${key.split("/").map(encodeURIComponent).join("/")}`;
  return {
    get: (key: string) => aws.fetch(url(key)),
    put: async (key: string, body: Uint8Array, type: string) => {
      const r = await aws.fetch(url(key), { method: "PUT", body, headers: { "Content-Type": type } });
      if (!r.ok) throw new Error(`Backblaze refused ${key.split("/")[1]} (${r.status})`);
      await r.body?.cancel();
    },
    del: async (key: string) => {
      const r = await aws.fetch(url(key), { method: "DELETE" });
      await r.body?.cancel();
      return r.ok || r.status === 404;
    },
  };
}
const pipe = async (data: BodyInit, t: CompressionStream | DecompressionStream) =>
  new Uint8Array(await new Response(new Response(data).body!.pipeThrough(t)).arrayBuffer());

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Method not allowed" });
  const started = Date.now();
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: secret } = await db.from("app_settings").select("value").eq("key", "cron_secret").maybeSingle();
  const byCron = !!secret?.value && req.headers.get("x-cron-secret") === secret.value;
  if (!byCron) {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(token);
    if (!u?.user) return reply(401, { error: "Please log in again" });
    const { data: me } = await db.from("profiles").select("is_admin").eq("id", u.user.id).maybeSingle();
    if (!me?.is_admin) return reply(403, { error: "Only the admin can do this" });
  }
  const store = b2();
  if (!store) return reply(503, { error: "Backblaze keys missing" });

  try {
    // A missing manifest means "first backup". Any other error must stop us, or we'd lose track of what's stored.
    const old = await store.get("backups/manifest.json");
    if (!old.ok && old.status !== 404) throw new Error(`Couldn't read the last backup (${old.status})`);
    const manifest: Manifest = old.ok ? await old.json() : { db: [], files: {} };
    if (!old.ok) await old.body?.cancel();

    // ---------- 1. the database ----------
    const { data: tables, error: tErr } = await db.rpc("_backup_tables");
    if (tErr || !tables?.length) throw new Error(tErr?.message ?? "No tables found");
    const dump: Record<string, unknown[]> = {};
    let rows = 0;
    for (const t of tables as string[]) {
      const { data, error } = await db.rpc("_backup_table", { p_table: t });
      if (error) throw new Error(`${t}: ${error.message}`);
      dump[t] = data as unknown[];
      rows += dump[t].length;
    }
    const gz = await pipe(JSON.stringify({ made_at: new Date().toISOString(), tables: dump }), new CompressionStream("gzip"));
    const key = `backups/db-${new Date().toISOString().slice(0, 10)}.json.gz`;
    await store.put(key, gz, "application/gzip");
    // Read it back and count, so "Backup saved" really means it can be opened again.
    const check = await store.get(key);
    if (!check.ok) throw new Error("The backup couldn't be read back");
    const back = JSON.parse(new TextDecoder().decode(await pipe(await check.arrayBuffer(), new DecompressionStream("gzip"))));
    const backRows = Object.values(back.tables as Record<string, unknown[]>).reduce((n, r) => n + r.length, 0);
    if (backRows !== rows) throw new Error("The backup didn't match the database");
    manifest.db = [...manifest.db.filter((d) => d.key !== key), { key, bytes: gz.length }].sort((a, b) => a.key.localeCompare(b.key));
    while (manifest.db.length > KEEP_DB) {
      if (!await store.del(manifest.db[0].key)) break;
      manifest.db.shift();
    }

    // ---------- 2. photos and voice messages ----------
    const { data: list, error: fErr } = await db.rpc("_backup_files");
    if (fErr) throw new Error(fErr.message);
    const live = new Map((list as { b: string; n: string; s: number }[]).map((f) => [`${f.b}/${f.n}`, f]));
    const todo = [...live].filter(([k, f]) => manifest.files[k]?.s !== f.s);
    let left = 0;
    for (let i = 0; i < todo.length; i += 4) {
      if (Date.now() - started > TIME_BUDGET_MS) { left = todo.length - i; break; }
      await Promise.all(todo.slice(i, i + 4).map(async ([k, f]) => {
        const { data: blob } = await db.storage.from(f.b).download(f.n);
        if (!blob) return; // deleted a moment ago
        await store.put(`backups/files/${k}`, new Uint8Array(await blob.arrayBuffer()), blob.type || "application/octet-stream");
        manifest.files[k] = { s: f.s };
      }));
    }
    for (const [k, f] of Object.entries(manifest.files)) {
      if (live.has(k)) { delete f.gone; continue; }
      f.gone ??= Date.now();
      if (Date.now() - f.gone > KEEP_DELETED_MS && Date.now() - started < TIME_BUDGET_MS + 20_000 && await store.del(`backups/files/${k}`)) {
        delete manifest.files[k];
      }
    }
    await store.put("backups/manifest.json", new TextEncoder().encode(JSON.stringify(manifest)), "application/json");

    const files = Object.values(manifest.files);
    const bytes = files.reduce((n, f) => n + (Number(f.s) || 0), 0) + manifest.db.reduce((n, d) => n + d.bytes, 0);
    const status = { at: new Date().toISOString(), rows, files: files.length, bytes, files_left: left };
    const { error: sErr } = await db.from("app_settings").upsert({ key: "backup_status", value: JSON.stringify(status) });
    if (sErr) throw new Error(sErr.message);
    return reply(200, { ok: true, ...status });
  } catch (err) {
    console.error("backup failed", (err as Error).message);
    return reply(500, { error: `Backup failed: ${(err as Error).message}` });
  }
});
