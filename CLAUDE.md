# Friendspace — project rules (read every session)

Private, Instagram-style app for a friend group (~20 people). App name is a placeholder
("Friendspace") and lives in `src/config.js` + `index.html` so it is easy to rename.

## The owner
- Not a full-time developer. Explain simply. Say exactly what to click/paste outside the code
  (Supabase dashboard, Cloudflare, GitHub).
- Ask before making big decisions.
- Work one phase at a time. After each phase: explain how to test it, make a git commit, then STOP.

## Hard rules
- 100% FREE to build and run. Free tiers only. No paid services, ever.
- One codebase for phone and PC: installable PWA (manifest, service worker, Install / Add to Home
  Screen), mobile-first and responsive.
- Fully private: no public sign-ups. Anyone with the invite code is a member and sees shared spaces.

## Tech stack
- Frontend: React + Vite (plain JavaScript/JSX, plain CSS in `src/styles.css`).
- Backend/auth/db/storage/realtime: Supabase free tier.
- Calls: embedded Jitsi Meet (free) — call button in DMs, groups and the Everyone chat.
- Hosting: Cloudflare Pages via GitHub.
- Notifications: in-app + Web Push where possible.

## Decisions already made (Phase 1)
- Login = **username + password only** (no email). Internally each username maps to a fake
  email `<username>@friendspace.local` (constant `EMAIL_DOMAIN` in `src/lib/supabase.js` AND
  `supabase/functions/signup/index.ts` — keep them identical). No emails are ever sent.
  Forgotten password → admin resets it from the Admin page.
- Usernames cannot be changed after signup (they are the login). Display name can.
- **First person to sign up becomes admin** (DB trigger). Admin can view/change the invite code,
  remove members, reset passwords.
- Invite code lives in table `app_settings` (no client access at all). Only the `signup` Edge
  Function (service role) and the admin-only RPCs read/change it. Never put it in frontend code.
- Public sign-ups are disabled in Supabase; accounts are created only by the `signup` Edge
  Function using the admin API after checking the invite code.
- Storage buckets are **private**; images are shown through short-lived signed URLs
  (`src/lib/storage.js`). DB stores storage *paths*, not URLs.
- Optional birthdate/gender live in `profile_private` (owner-only RLS); others read them only
  through `get_profile_details()`, which hides fields whose toggle is off. Hidden by default.

## Supabase project
- Project ref: `lzuakjrwqoncskxreuft`. The owner connected the Supabase connector (MCP), so Claude
  can deploy Edge Functions (verify_jwt=false for signup/admin) and run migrations directly.
  Ask before applying SQL to the live project.
- Gotcha: functions deployed from the dashboard editor get random URL slugs (e.g. `quick-task`);
  the app calls functions by slug, so deploy via the connector with name = slug.
- Phase 1 is done and tested by the owner (signup works).
- Phase 2 (chats) is built; migration 002 applied via connector; verified by an automated RLS/realtime
  test (29 checks) with throwaway `zztest_*` users that were deleted afterwards. Always clean up test
  users and orphan conversations after testing on the live project.
- Chat model: `conversations` (kind everyone|group|dm) + `conversation_members` (role, last_read_at)
  + `messages`. Inbox + unread via RPC `my_conversations()`. Chat files in private `chat-media`
  bucket at `<conversation id>/<sender id>/<file>`.
- Phase 3 (posts + stories) built and tested (23 RLS checks + browser). Owner chose: up to 10
  photos per post, 15 s video stories, owner + admin can delete posts/comments (post owner can delete
  comments on their post). Posts: `posts` (image_paths[] in private `posts` bucket), `post_likes`,
  `post_comments`; feed via RPC `get_feed()`. Stories: `stories` + `story_views`, ring data via
  `active_stories()`; RLS hides stories past `expires_at`. pg_cron job `cleanup-expired-stories`
  (hourly at :17) calls Edge Function `cleanup-stories` with `x-cron-secret` = app_settings.cron_secret,
  which deletes expired rows AND files. Video shrinking = `compressVideo()` in src/lib/media.js
  (canvas + MediaRecorder, 720p, ~1.5 Mbit/s, outputs mp4 where supported) — reuse for reels.
- Owner decided: no PC-hosted storage. Phase 4 video storage = **Backblaze B2** (owner chose it over
  Cloudflare R2 because R2 needs a card). Bucket `friendspace-reels-k7q3m9x2`, endpoint
  `s3.ca-east-006.backblazeb2.com`, private, lifecycle "keep only last version". Secrets B2_KEY_ID,
  B2_APP_KEY, B2_BUCKET, B2_ENDPOINT are Supabase Edge Function secrets (owner adds them; Claude never
  handles the key). Only Edge Function `reels` (upload via function body, signed GET links 3 h, delete)
  and `admin` (remove member) touch B2. Reels: 30 s, 720p, ≤15 MB, uploads blocked at 9.5 GB total
  (owner default: block, don't auto-delete). Tables `reels` (no client insert/delete), `reel_likes`,
  `reel_comments`; RPC `get_reels()`, `admin_reel_storage()`. Shares = `messages.shared` + `reel_id`
  (set null when the reel is deleted → "Reel unavailable"). Posters in Supabase bucket `reels`.
  B2 free egress is 3× stored per month, so the feed only loads the on-screen reel ±1.
- Testing on live project: create `zztest_*` users via the signup function, remove their storage files
  through the Storage API (SQL can't delete storage files), then delete the users with SQL.

## Messaging structure (Phase 2)
1. Everyone space: one chat, every member automatically in it.
2. Groups: any member creates, names, sets picture, adds/removes members. Creator is admin.
   Only members can see/read.
3. DMs: one-on-one, only the two people.
All three: realtime text, images, replies, call button, unread counts.

## Feed (Phases 3–4)
- Stories: photo/short video, gone after 24h (filter by created_at + scheduled cleanup that also
  deletes the files), viewed-by list, story ring on avatars.
- Reels: short vertical video; post, like, comment, share into DM / group / Everyone.
- Photo posts with likes and comments.

## Profiles & search
- Picture, username, bio. Optional birthdate + gender, each with privacy toggle (hidden default).
- Search people by name/username. Everyone in a room can see everyone in it; following (migration 011) is only a feed filter + "X posted" notifications.

## Notifications (Phase 5)
Likes, comments, shares, new DMs, group adds, story views, birthdays (only if visible).
In-app notification screen + push when installed.
- Built and tested (22 checks + browser). Owner chose: push for ALL chats incl. Everyone with per-chat
  mute (`conversation_members.muted`, RPC `set_chat_muted`); story views in-app AND push; birthdays at
  midnight Asia/Dhaka (pg_cron `birthday-notifications` '0 18 * * *' UTC → `send_birthday_notifications()`).
- `notifications` rows are created only by SECURITY DEFINER triggers via `_notify()` (skips self, dedups
  likes/views; unlike deletes). Clients can only select/delete their own + RPC `mark_notifications_read()`.
  Chat messages are NOT stored as notifications (chats have unread counts); they're only pushed.
- Push: triggers call Edge Function `push` via pg_net (`_push()`, header x-cron-secret). It uses
  `npm:web-push`; VAPID keys generated server-side by `{action:"setup"}` and stored in app_settings
  (`vapid_public`, `vapid_private`) — never handled by Claude. Devices in `push_subscriptions`
  (RPC `save_push_subscription`, `get_push_public_key`); dead endpoints (404/410) auto-removed.
  Logging out deletes this device's subscription (`forgetThisDevice` in src/lib/notifications.jsx).
- `public/sw.js` handles push + notification clicks (offline caching is Phase 7). The Claude browser pane
  can't register service workers or show notifications — test push in real Chrome / on a phone.
- PNG icons not made yet (Python/Pillow is blocked by lean-ctx here): notifications use /icon.svg.
  Phase 7 must add 192/512 PNG + apple-touch-icon (iOS needs PNG).

## Calls (Phase 6)
- meet.jit.si can no longer be embedded (and needs a login to start rooms), so the owner chose **JaaS**
  (8x8.vc) free Dev plan: 25 monthly active call users. App ID `vpaas-magic-cookie-b79444ce71b94ec1a004442cfb1f0ee4`,
  API key `friendspace` (kid suffix `dfd61c`). RSA key pair was generated server-side by Edge Function
  `calls` `{action:"setup"}` (x-cron-secret); private key in app_settings `jaas_private`, public PEM in
  `jaas_public` was uploaded to the JaaS console. Never handle the private key.
- Edge Function `calls` (verify_jwt false): checks the caller is in `conversation_members`, returns an RS256
  JWT (3 h, moderator, room `fs<conv id without dashes>`, room claim = that room only).
- `src/pages/Call.jsx` (route `/chats/:id/call`, outside Layout; `?video=1`, `?start=1`) loads
  `https://8x8.vc/<appId>/external_api.js`, prejoin off, deep-linking off. With start=1, after joining it
  posts a message `{body:'📞 Started a call', call:'voice'|'video'}` (column `messages.call`, migration 006)
  → normal chat push. ChatRoom shows a "Join call" button on call messages < 2 h old.
- Owner decided to LEAVE ON the JaaS setting "Allow meeting participants to join unauthenticated"
  (don't suggest changing it again).
- Tested: 9 checks (non-members refused, JWT signature verifies with the uploaded key) + a real join via
  JaaS in the browser pane (mic/camera are blocked there, so audio wasn't tested).

## Security
- Row Level Security on EVERY table and storage bucket.
  - Everyone space, feed, reels: any authenticated member (`public.is_member()`).
  - Groups: only group members. DMs: only the two people.
- No secret keys in frontend. Frontend only uses the public anon/publishable key from `.env`
  (`.env` is git-ignored; `.env.example` is the template). Service role key only inside
  Supabase Edge Functions (auto-provided there).

## Free-tier limits (design for them)
- Compress images/videos in the browser before upload (`src/lib/media.js`).
- Reels capped ~30–60 s, 720p, with a file-size cap.
- Stories (and their files) auto-delete after 24h.
- Warn the owner if video storage will likely fill the free tier (1 GB storage) and suggest a
  free alternative.

## Build order
1. Auth with invite code, profiles, member search  ← done first
2. Everyone chat, DMs, groups
3. Photo posts, stories
4. Reels (upload, like, comment, share)
5. Notifications
6. Call buttons (Jitsi)
7. PWA polish and deployment

## Layout
- `supabase/migrations/NNN_*.sql` — run in order in Supabase SQL Editor.
- `supabase/functions/<name>/index.ts` — Edge Functions (deployed from the dashboard editor).
- `src/pages/*` screens, `src/components/*` shared UI, `src/lib/*` helpers.
- `SETUP.md` — the owner's step-by-step setup + testing guide; update it every phase.

## Deployment (Phase 7)
- PNG icons are generated by `node scripts/make-icons.mjs` (pure Node, no deps) from the same shapes as
  `public/icon.svg` (logo was a frown until Phase 7 — curve flipped to a smile). Manifest has any + maskable.
- `public/sw.js`: app-shell cache `friendspace-app-v1` (network-first navigations, cache-first /assets/*),
  never caches Supabase/B2/Jitsi. Bump the cache name if caching rules change.
- Install banner `src/components/InstallBanner.jsx` (beforeinstallprompt captured in main.jsx; iOS shows
  Add to Home Screen steps). Routes are React.lazy except the core tabs.
- Hosting: **Cloudflare Workers (static assets)**, not Pages (the owner's dashboard created a Worker; we
  kept it). LIVE: https://friendspace.kaziyeafi67.workers.dev. PRIVATE GitHub repo Miceberrg/friendspace
  (remote `origin`, branch main) auto-deploys on push. `wrangler.jsonc`: assets dir `./dist`,
  not_found_handling single-page-application. Worker build settings: `npm run build` + `npx wrangler deploy`,
  build variables VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY. `public/_headers` sets caching + security
  headers (Permissions-Policy delegates camera/mic to https://8x8.vc for calls) — verified live.
- Pushing: Git Credential Manager is set up; if its sign-in window is needed it may open BEHIND other
  windows (tell the owner to check the taskbar). The Claude browser pane can't open dash.cloudflare.com
  or the live workers.dev site — check the live site with curl or ask the owner.
- Phase 7 done = all 7 phases built.
- Keep-awake: GitHub Actions cron every 3 days POSTs `rpc/ping` (migration 007, anon-callable, returns 'pong').

## Extras after Phase 7
- Calls: `src/lib/call.jsx` CallProvider keeps ONE Jitsi call alive above all routes. `/chats/:id/call` = full
  screen; anywhere else = draggable mini window (tap to open, mute, hang up). Never move/re-create the iframe
  (it would restart the call). `src/pages/Call.jsx` only calls `openCall()`.
- GIFs: KLIPY (Tenor API is shut down; GIPHY production is paid). Client-side public key `VITE_KLIPY_KEY`
  (.env + Cloudflare build variable); GIF button hidden when unset. Rules: placeholder "Search KLIPY", keep
  result order, use media URLs as given (never re-host). `messages.gif` (migration 008, applied) stores the URL,
  check allows only https://*.klipy.com/; message body is 'GIF' so inbox/push previews say "GIF".
  Verified with the real key: results at data.data[], media at item.file.{hd,md,sm,xs}.{gif,webp,mp4,...}.url
  on static.klipy.com; non-KLIPY gif URLs are refused by the DB. Key is in .env; owner must add it as a
  Cloudflare build variable. Testing key = 100 requests/hour (free Production access lifts it).
- Reel/story sound: `compressVideo` decodes sound from the ORIGINAL file (decodeAudioData) and plays it into
  the recorder via the shared AudioContext from `unlockAudio()` — call unlockAudio() synchronously in the tap
  handler (Share / Add story). Old capture-the-<video> method recorded silence on phones (2 of the first 3
  reels were silent, −91 dB; can't be repaired — must be re-posted).
- Calls in background: wake lock, Media Session (hangup/mute), "Call still going" SW notification with Hang up.
  Notification taps postMessage `fs-navigate` to the open app instead of reloading (reload would drop calls).
- Ringing: CallProvider listens for new `messages.call` rows (realtime, < 60 s old, not muted, not mine) →
  IncomingCall screen + `src/lib/ringtone.js` (Web Audio, no sound files). Caller hears ringback until
  participantJoined. Push for call messages has `call: true` → sw.js: long vibrate, requireInteraction,
  Join/Decline; skipped when the app is visible (it rings itself). Cache name now friendspace-app-v3.
- @mentions: `src/components/Mentions.jsx` (MentionField suggestions, MentionText links). Migration 009 adds
  kind 'mention' + triggers on messages/posts/reels/comments; chat mentions only notify chat members; push
  skips chat mentions when the chat isn't muted (normal chat push covers it).
- iPhone notch: everything pinned to the top uses `--safe-t` (env(safe-area-inset-top)) — see the "iPhone notch"
  block at the end of styles.css. New top bars/overlays must add it too, or their buttons sit under the clock.
- Migration 009 (mentions) applied and push function v2 deployed (call pushes: urgency high, TTL 60 s).
- Mic muted when leaving the app (owner's phone: Android Chrome): Android only lets a visible app use the mic.
  Workaround = picture-in-picture: CallHost floats a canvas "On a call" card (hidden <video class="pip-source">)
  via "⧉ Float" buttons + mediaSession 'enterpictureinpicture' (auto on newer Chrome). UNTESTED on a real phone
  (the Claude browser pane has no PiP). If it still fails, the only full fix is a native wrapper app.
- Reel speed: videos play through the Cloudflare worker `worker/index.js` at `/v/<bucket>/<file>?<signed query>`
  (wrangler.jsonc: main + run_worker_first ["/v/*"], vars B2_HOST/B2_BUCKET). It only forwards signed links for
  our bucket (forged/unsigned → 403/404). Cloudflare caches repeats (38 ms vs ~1 s) and B2→Cloudflare egress is
  free. `nearbyVideoUrl()` in src/lib/reels.js rewrites links on the live site only; ReelItem falls back to the
  direct B2 link on error; the next reel preloads. Measured cause before: B2 (Canada) ~1 s first byte per request.
- ROOMS (migration 010, see file): separate spaces. Tables `rooms` (invite_code column NOT client-readable; is_main) +
  `room_members` (role member|admin). posts/stories/reels/conversations have room_id (default = Main room id, so
  old app versions keep working). Helpers in_room(), is_room_admin(), shares_room(), can_view_media() drive RLS:
  people/posts/stories/reels/photos only visible within shared rooms. The owner (profiles.is_admin) is added to
  every room as admin and in_room() is always true for them. One Everyone chat per room (trigger on room_members
  insert); DMs are per room (dm_key prefixed with room id outside Main). RPCs take optional p_room (null = Main).
  Owner decided: any member can create a room (max 10 each) and becomes its admin; room admins can change the
  code, rename, make other admins, delete the room (admin function `delete_room`, also deletes B2 videos + files).
  Only the owner removes members / resets passwords / demotes room admins. App: `src/lib/rooms.jsx`
  (RoomProvider, roomId(), roomProfiles()), pages Rooms (/rooms: switch/create/join) + RoomSettings (/room).
  Signup puts the new account in the room whose code was used (user_metadata.room_id). The old
  app_settings invite_code row is gone; admin_get/set_invite_code now read/write the Main room.
- FOLLOWING + SNAPS (migration 011, applied; push/cleanup-stories/admin functions deployed). Owner chose: following =
  feed filter only (Home tabs Everyone/Following, `get_feed(p_following)`), follower/following lists
  (/u/:username/followers|following), notifications kinds follow/new_post/new_reel (followers in that room only).
  Snaps (Snapchat-style) = pick people in the current room; open once + ONE replay within 10 min (`open_snap` RPC sets
  opened_at then replayed_at); file readable only by sender or during that window (`can_view_snap_file`); captions,
  emoji + KLIPY sticker/GIF overlays stored as JSON (`snaps.stickers`, positions 0–1), 10 s video, Delivered/Opened/
  Replayed status, 🔥 streaks from `snap_log` (both snapped on consecutive Asia/Dhaka days; no client access).
  Files removed hourly by cleanup-stories via `snaps_to_clean()`; rows kept a week. Push via `_push({snap_id})`.
  Pages: /snaps (list), /snaps/new (camera+editor+send-to), /snaps/view/:userId. SnapViewer must never call
  open_snap twice for one snap (it uses up the replay) — it caches the promise in a ref.
  Live-tested: 31 SQL checks (trial) + 19 client checks + browser UI. Camera itself untested (pane blocks it).
- GAMES (migration 012; owner chose: chess + checkers live-with-clock OR slow/no-clock, Impostor instead of Scrabble,
  game rooms = lobby + watchers + chat + call, ratings/leaderboard, history, vs computer, move hints).
  Tables games/game_players/game_rooms/game_ratings (Elo K=32, start 1200, `_finish_game`), game_secrets (own row only),
  impostor_answers + impostor_words (no client access), game_votes. Clients never write game tables: challenges, draws,
  resign, game rooms and Impostor are RPCs; chess/checkers MOVES go through Edge Function `games` (verify_jwt false,
  validates with npm:chess.js / `checkers.js`, clocks, `.eq('ply')` guard, ends games, "your move" notification for slow
  games). `supabase/functions/games/checkers.js` is a COPY of `src/games/checkers.js` — keep identical.
  Game room = conversations kind 'game' (hidden from the inbox; ChatRoom redirects to /games/room/:id; push skips its
  chat except calls). Call header "🎮 Game room" → `game_room_for_chat` posts a message with game_room_id; everyone in that
  call is auto-moved there (CallProvider). pg_cron `games-housekeeping` hourly: time-outs, stale invites, idle rooms (3 days).
  Computer opponent = `src/games/ai.worker.js` (local only, not rated). Pages: /games, /games/:id, /games/room/:id,
  /games/computer. Trial run 5/5 groups passed.
- GAME POINTS + TOURNAMENTS (migration 013, applied; push v5). Owner replaced the 1200 Elo with Game Points: +10 per game
  played; chess win/loss ±50, checkers ±25; Impostor winners +25 × players, losers −25; start 0, can go negative; casual
  games (tick box on challenges and game-room starts) and vs-computer give nothing. Table `game_points` (user, kind) — master
  = sum; `game_players.points` = what that game gave. `game_leaderboard(p_kind 'master'|'chess'|'checkers'|'impostor')`.
  Knockout tournaments (chess/checkers, 3–32 players): `tournaments`, `tournament_players` (out_round), `tournament_matches`
  (bye = p2 null; draw → replay with colours swapped, coin flip after 4 draws; organiser `tournament_decide` for no-shows).
  `_finish_game` → `_tournament_game_done` (locks the tournament row so the next round is made exactly once). Tournament
  games can't be aborted and housekeeping never auto-aborts them. Notification kind `tournament_match`.
  UI: /games = your games + 4 sections (?s=challenge|rooms|tournaments|top|history), /games/t/:id bracket, profile
  "N Game Points" (tap for per-game). Migration 015 (applied): game_points has room_id — points, leaderboards and the
  profile pill are PER ROOM (current room); old points were rebuilt from game_players.points into each game's room. Game room shows Chess/Checkers/Impostor cards locked until enough people joined.
  Chess pieces = Cburnett SVG set (BSD) in ChessBoard.jsx — phones drew ♟ as a black emoji, so never use text glyphs.
  Tested: 6 SQL groups (trial) + browser UI.
- ANDROID APP (Capacitor 9, `android/`, appId com.friendspace.app). Owner chose: free APK sideload (no Play Store, no iPhone
  app). `capacitor.config.json` server.url = the live site, so web changes need no new APK; allowNavigation 8x8.vc so the
  JaaS iframe gets mic/camera. `src/lib/native.js`: isNativeApp, startCallService (foreground service type microphone via
  @capawesome-team/capacitor-android-foreground-service — keeps the mic on in the background; Hang up button), and Firebase
  push (@capacitor/push-notifications; channels default + calls with res/raw/ring.wav). Web Push doesn't exist in the app's
  WebView, so pushState/enablePush/... in notifications.jsx delegate to native. Migration 014 (applied): push_subscriptions
  rows are Web Push OR fcm_token; RPC save_fcm_token. push function v7 sends FCM v1 using Supabase secret
  FCM_SERVICE_ACCOUNT (owner added it; never handle it); {action:"fcm_check"} verifies it. Firebase project friendspace-afbde,
  android/app/google-services.json committed (not secret).
  BUILD (everything on D: — owner rule): JDK 25 (C:\Program Files\Java), SDK D:\AndroidDev\sdk (platform android-37.0,
  build-tools 36.0.0), Gradle D:\AndroidDev\gradle-9.8.2, caches D:\AndroidDev\gradle-home. `npm run build; npx cap sync android`
  then in a terminal tab: powershell -NoProfile -ExecutionPolicy Bypass -File D:\AndroidDev\scripts\build-apk.ps1 -Project <repo>
  → android/app/build/outputs/apk/release/app-release.apk. Signing key D:\AndroidDev\keys (friendspace.jks + signing.properties,
  NOT in git) — losing it means friends must uninstall to update. Bump versionCode in android/app/build.gradle each APK.
  Internet here is slow per connection: big downloads use D:\AndroidDev\scripts\pget2.mjs (12 parallel curl ranges + checksum);
  Gradle mirror mirrors.cloud.tencent.com/gradle is much faster than GitHub. lean-ctx blocks .bat/aapt2 in Bash: use terminal tabs.
  Icons/splash/ringtone generated by scripts/make-icons.mjs. UNTESTED on a real phone so far.
  DOWNLOAD: the APK is served from the site at /friendspace.apk (public/friendspace.apk, headers in public/_headers). Android
  browsers see a "Get the Friendspace Android app" banner on Home (InstallBanner.jsx, own 30-day dismiss) and a login-page
  link. After building a new APK, copy it to public/friendspace.apk (and bump versionCode) before pushing.
- CHAT EXTRAS, STATUSES, EVENTS, MEMORIES, BACKUP (migration 016, applied; functions backup v1, push v8, admin, reels deployed).
  Owner's rule: pins only by group admins or either person in a DM, NEVER in Everyone (`can_pin`). All writes go through RPCs
  (react_to_message, create_poll, vote_poll, edit_message, pin_message, set_status, save_event, rsvp_event, delete_event).
  UI: `src/components/ChatExtras.jsx` (used by ChatRoom), `StatusBar.jsx` (Instagram-Notes style `status_notes`, per room, 60
  letters, 24 h; reply = DM starting with 💭), `HomeExtras.jsx` (next event + memories), `PushPrompt.jsx` ("Later" = 3 days),
  pages/Events.jsx. Voice/poll messages keep a readable `body` so inbox + push need no special case. Voice files:
  chat-media, `messages.audio_path`. Realtime DELETE events can't be filtered, so ChatRoom listens to them unfiltered.
  `messages` has TWO links to profiles (sender_id, pinned_by): embeds must name `profiles!messages_sender_id_fkey`.
  Cron: event-reminders (10 min), weekly-backup (Thu 21:40 UTC → function `backup`: gzipped JSON of `_backup_tables()` read
  back and counted, last 4 kept, files mirrored with `backups/manifest.json`, removed 28 days after deletion). New tables are
  backed up automatically: add secrets/short-lived ones to the exclusion list in `_backup_tables()`. Backup size counts
  towards the 9.5 GB reel quota. Tested: 45+ checks as 3 real users + browser UI; real phone mic untested.
