# Friendspace — setup & testing guide

Everything here is on free tiers. You never need a credit card.

---

## Phase 1 setup (one time, ~15 minutes)

### 1. Create the Supabase project
1. Go to https://supabase.com → **Start your project** → sign in with GitHub (free).
2. Click **New project**. Pick a name (e.g. `friendspace`), make up a **database password**
   (save it in your password manager), pick the region closest to your friends, plan **Free**.
3. Wait ~2 minutes until the project is ready.

### 2. Create the database tables
1. Left sidebar → **SQL Editor** → **New query**.
2. Open the file `supabase/migrations/001_phase1_auth_profiles.sql`, copy **all** of it, paste it in.
3. Click **Run**. You should see "Success. No rows returned".
   - If you see a warning dialog about "destructive operations" or RLS, click **Run this query**.

### 3. Turn OFF public sign-ups
1. Left sidebar → **Authentication** → under *Configuration* click **Sign In / Providers**.
2. Switch **Allow new users to sign up** to **OFF**. Click **Save**.
3. On the same page, make sure **Allow anonymous sign-ins** is **OFF**.

Now nobody can create an account directly. The only way in is our `signup` function, which
checks the invite code first.

### 4. Deploy the two Edge Functions
Do this twice — once for `signup`, once for `admin`.

1. Left sidebar → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Name it exactly `signup` (then the second time: `admin`).
3. Delete the example code. Paste the whole contents of
   `supabase/functions/signup/index.ts` (second time: `supabase/functions/admin/index.ts`).
4. Click **Deploy function**.
5. Open the function → **Details** (or **Settings**) tab → turn **OFF** the switch called
   **Verify JWT with legacy secret** / **Enforce JWT verification** → **Save changes**.
   (Why: people use `signup` before they have an account. `admin` checks who you are itself.)

You do NOT need to add any secrets. Supabase gives the functions the keys they need automatically.

### 5. Connect the app to Supabase (.env file)
1. In Supabase click the **Connect** button at the top (or **Project Settings → API Keys**).
2. Copy the **Project URL** and the **anon** key (it may be called **publishable** key,
   starting with `sb_publishable_`).
   **Never** copy the `service_role` / `secret` key into the app.
3. In this project folder, copy `.env.example` to a new file named `.env` and paste the values:
   ```
   VITE_SUPABASE_URL=https://abcdefgh.supabase.co
   VITE_SUPABASE_ANON_KEY=eyJ...   (or sb_publishable_...)
   ```
   `.env` is in `.gitignore`, so it never gets uploaded to GitHub.

### 6. Start the app on your PC
Open a terminal in this folder and run:
```
npm install
npm run dev
```
Open the **Local** address it prints (usually http://localhost:5173).

To try it on your phone: phone and PC on the same Wi-Fi, open the **Network** address it prints
(like `http://192.168.1.20:5173`) on the phone. If Windows asks about the firewall, allow
**Private networks**.

---

## Phase 1 — how to test

The starting invite code is **`friendspace-start`**.

1. **You become admin.** Click *Join here*, enter the code, pick a username + password.
   You land on Home. You should see an **Admin** tab, and "admin" next to your name on your profile.
2. **Change the invite code.** Admin tab → type a new code → *Change*. Note it down.
   Try joining (in a private/incognito window) with the old code → "That invite code is not right".
3. **Second member.** In an incognito window, join with the new code as a test friend.
   They should NOT see the Admin tab.
4. **Profile.** As the test friend: Profile → *Edit profile* → add a photo, name, bio. Save.
   Add a birthday and gender but leave both switches OFF.
5. **Privacy toggles.** As yourself, open the friend's profile: birthday/gender are **not** shown.
   As the friend, switch on *Show my birthday* → save. Reload your window → birthday now shows
   (day and month only).
6. **Search.** Search tab → type part of a name or username → the friend appears.
7. **Password reset.** Admin tab → *Reset password* on the friend → set a new one → log in as
   the friend with it.
8. **Remove member.** Admin tab → *Remove* on the friend. Their window gets logged out on the next
   load, and they can't log in again. Their photo is deleted from storage.
9. **Public sign-up is blocked.** (Optional, technical) In Supabase → Authentication → Users,
   only accounts made through the app appear.
10. **Desktop vs phone.** Make the browser window narrow → tabs move to the bottom like a phone app.

If something fails, the most common causes are: the SQL didn't fully run (step 2), a function
name is misspelled, or JWT verification is still ON for a function (step 4.5).

---

## Free-tier notes
- **Supabase pauses free projects after 7 days with no activity.** With 20 friends using it this
  won't happen, but if it does, open the Supabase dashboard and click **Restore**. (In Phase 7 we can
  add a free automatic "keep-alive" ping.)
- Free limits: 500 MB database, 1 GB file storage, 5 GB bandwidth/month. Photos are shrunk in the
  browser before upload (profile pictures ≈ 30–80 KB each).

---

## Phase 2 — chats (Everyone, DMs, groups)

**Setup:** nothing to click this time. The database changes
(`supabase/migrations/002_phase2_chats.sql`) were applied and the `admin` function was updated
through the Supabase connector.

**How to test** (use two browser windows: your normal one + an incognito one logged in as a test friend):
1. **Everyone chat.** Chats tab → *Everyone*. Send a message in one window. It should pop up in the
   other window within a second, without refreshing.
2. **Unread counts.** Leave the friend's window on the Home page and send a few messages. A red number
   appears on their *Chats* tab and next to *Everyone*. Opening the chat clears it.
3. **Photos.** Tap the picture icon next to the message box, pick a photo, send. Tap the photo to
   see it full screen.
4. **Replies.** Tap a message → *Reply* → write something. The reply shows the original message on top.
5. **Delete.** Tap your own message → *Delete*. It disappears for both people.
6. **DMs.** Open someone's profile → *Message* (or Chats → *New message*). Only you two can see it.
7. **Groups.** Chats → *+ Group* → name, optional picture, tick people → *Create group*.
   Tap the group name at the top for *Group info*: rename, change picture, add people, remove people,
   leave. Someone who isn't in the group can't see it at all.
8. **Seen & typing.** Under your last message you see "Seen" (DM) or "Seen by …" (groups) once
   the others open the chat. While someone writes, "… is typing" appears at the bottom.
9. **On a computer**, Enter sends and Shift+Enter makes a new line. **On a phone**, use the send arrow.

The phone icon at the top of each chat is greyed out on purpose. Calls come in Phase 6.

---

## Phase 3 — photo posts and stories

**Setup:** nothing to click. Database changes (`supabase/migrations/003_phase3_posts_stories.sql`),
the new `cleanup-stories` function and the hourly cleanup schedule were set up through the connector.

**How to test** (again, two windows: you + an incognito test friend):
1. **Post photos.** Tap **Create** (the ➕ tab) → *Choose photos* (pick up to 10) → caption → *Share*.
   The first photo is the cover. It shows on Home for everyone, newest first.
2. **Swipe.** On a post with several photos, swipe left/right (on a computer use the ‹ › arrows).
3. **Like.** Tap the heart, or double-tap the photo for the big heart. The friend's window shows the
   count after a refresh.
4. **Comment.** Tap the speech bubble → write → send. You can delete your own comments, comments on
   your posts, and (as admin) any comment.
5. **Delete a post.** Tap **⋯** on the post → *Delete post*. Its photos are deleted from storage too.
6. **Profile grid.** Open a profile: their posts show as a 3-column grid.
7. **Stories.** On Home tap the **+** on *Your story* → pick a photo or a video. Videos longer than
   15 seconds are cut to 15 seconds and shrunk to 720p first (this takes about as long as the video,
   so keep the page open).
8. **Rings.** The friend now sees a colourful ring around your picture (story bar + your profile).
   After they watch it, the ring turns grey for them.
9. **Watching.** Tap right side = next, left side = back, press and hold = pause, ✕ = close.
10. **Viewers.** Open your own story → *Viewers* shows who watched it and when.
11. **24 hours.** Stories disappear after 24 hours automatically, and their files are deleted
    every hour by the cleanup job, so they don't use up storage.

**Admin:** on a phone, the Admin page is now under **Profile → Admin** (to keep the tab bar short).
On a computer it's still in the sidebar.

---

## Phase 4 — reels

**Where videos live:** reel videos are stored in **Backblaze B2** (free 10 GB, no card), not in
Supabase. Only the `reels` Edge Function talks to Backblaze; the app never sees the Backblaze key.
- Bucket: `friendspace-reels-k7q3m9x2` (Private, Lifecycle "Keep only the last version").
- Supabase → Edge Functions → **Secrets** holds `B2_KEY_ID`, `B2_APP_KEY`, `B2_BUCKET`, `B2_ENDPOINT`.
- If you ever make a new Backblaze key, update `B2_KEY_ID` and `B2_APP_KEY` there.
- The cover picture of each reel (small) is in Supabase bucket `reels`.

**Limits (to stay free):** reels up to 30 seconds, shrunk to 720p on the phone first (about 4–6 MB
each), max 15 MB. At **9.5 GB** used, new reels are blocked until some are deleted — the Admin page
shows how full it is. Backblaze's free downloads are 3× what's stored per month; the app only loads the
reel on screen and the next one, to save downloads.

**How to test** (you + an incognito test friend):
1. Tap **Reels** in the tab bar → the ➕ at the top (or Create → *Post a reel*).
2. Choose a video (longer than 30 s is cut to the first 30 s), write a caption → **Share reel**.
   Keep the page open while it says "Preparing video…" (about as long as the video) and "Uploading…".
3. The reel opens full screen and plays. Tap the speaker for sound, tap the video to pause.
4. Swipe up for the next reel.
5. **Like** (heart), **comment** (speech bubble), **share** (paper plane → tick chats → Send).
   The reel shows up in that chat as a cover picture; tapping it opens the reel.
6. **Delete:** ⋯ on your own reel (or any reel, as admin) → *Delete reel*. Its video is deleted from
   Backblaze too; in chats it then shows "Reel unavailable".
7. **Profile:** the new *Reels* tab shows someone's reels.
8. **Admin page:** "Reel video storage" shows GB used.

## Phase 5 — notifications

Nothing to set up in Supabase: the database part and the `push` function were added for you, and the
push keys were created on the server (the private one never leaves Supabase).

**What notifies you:**
| What | Notifications screen (♡) | Phone buzz |
|---|---|---|
| Likes and comments on your posts and reels | ✅ | ✅ |
| Someone shares your reel | ✅ | ✅ |
| Someone adds you to a group | ✅ | ✅ |
| Someone views your story | ✅ | ✅ |
| A member's birthday (only if they made it visible) | ✅ at midnight Bangladesh time | ✅ |
| New chat messages (DMs, groups **and** Everyone) | — (chats have their own red counts) | ✅ unless you muted that chat |

**Turning on phone notifications (each person, on each device):**
- **Android / PC (Chrome, Edge, Firefox):** open the ♡ (top right on phones, sidebar on PC) →
  **Turn on notifications** → **Allow**.
- **iPhone (iOS 16.4 or newer):** first Safari → **Share** → **Add to Home Screen**, open Friendspace
  from the home screen icon, then ♡ → **Turn on notifications** → **Allow**. iPhones don't allow push
  for websites opened in Safari itself.
- **Mute a chat:** the 🔔 bell at the top of any chat. Crossed out = no buzz from that chat (messages
  still arrive and count as unread).
- Logging out stops notifications on that device.

> **Until Phase 7, test push on your PC only** (http://localhost:5173). Phones only allow notifications
> on a secure https address, and the phone address (http://192.168…) isn't one. After Phase 7 puts the
> app online, phones work too. The notifications list and mute work everywhere already.

**How to test** (on your PC: your normal Chrome window + an incognito test friend):
1. In your normal window: ♡ → **Turn on notifications** → Allow.
2. As the test friend: like and comment on one of your posts, view your story, add you to a group.
3. A notification pops up on your computer for each. The ♡ shows a red number; open it to see the list
   (likes of the same post are grouped: "Sara and 2 others liked your post").
4. As the friend, send you a DM → a "Sara: hello" notification. Tapping it opens the chat.
5. In that chat tap the 🔔 to mute it, have the friend send again → no pop-up this time.
6. Birthday: set the friend's birthdate to today with **Show birthdate** on. It arrives at midnight
   Bangladesh time (or I can trigger it early for a test).

## Phase 6 — calls (Jitsi as a Service)

**How it's set up:** calls run on **JaaS** (Jitsi as a Service by 8x8), free for up to **25 different
people per month** who join calls (fine for ~20 friends). Calls open inside Friendspace; nobody signs in
to anything else.
- JaaS dashboard: **jaas.8x8.vc** → *API keys* shows one key named `friendspace` (ID ending `dfd61c`).
  Only its **public** half is there; the private half was made on the Supabase server and never leaves it.
- Supabase holds the settings in `app_settings` (`jaas_app_id`, `jaas_key_id`, `jaas_private`); only the
  `calls` Edge Function reads them, and it only gives a call pass to **members of that chat**.
- **Don't remove** the `friendspace` key in JaaS, or calls stop working.
- JaaS → *Analytics* shows how many people used calls this month (free limit: 25).

**How to use / test** (PC + a second device or an incognito window as a test friend):
1. Open any chat (DM, group or Everyone). Top right: 📞 = voice call, 📹 = video call.
2. Allow the microphone (and camera) when the browser asks.
3. The chat gets a "📞 Started a call" message with a **Join call** button (shown for 2 hours), and
   members get a phone notification (unless they muted the chat).
4. The friend taps **Join call** → you're both in the call.
5. The red button (or the ← arrow) leaves the call and goes back to the chat.

> Calls need the secure https address for phones too (same as notifications), so test calls between
> your PC (localhost) and an incognito window for now; phones work after Phase 7.

## Phase 7 — install + putting it online (Cloudflare Pages via GitHub)

**What changed in the app:** proper app icons (`node scripts/make-icons.mjs` redraws them), an **Install**
banner on the home feed (iPhone: Share → Add to Home Screen instructions), the app opens instantly and
works offline for its screens, less-used screens load only when opened, and a free GitHub timer
(`.github/workflows/keep-supabase-awake.yml`) pokes Supabase every 3 days so it never pauses.

### A. Put the code on GitHub (private)
1. Make a free account at **github.com** (skip if you have one).
2. Top right **+** → **New repository** → name `friendspace` → choose **Private** → don't tick any
   "Add README/.gitignore/license" boxes → **Create repository**.
3. Tell Claude the address it shows (like `https://github.com/YOURNAME/friendspace.git`); Claude pushes
   the code. A GitHub sign-in window pops up once — sign in there.
   (`.env` is never uploaded — it's in `.gitignore`.)

### B. Online with Cloudflare Workers (done)
**Live address: https://friendspace.kaziyeafi67.workers.dev**
- Cloudflare dashboard → **Workers & Pages** → **friendspace** (a Worker connected to the GitHub repo
  `Miceberrg/friendspace`, branch `main`). Free plan; the app's files are served free and unlimited.
- Settings → **Build**: build command `npm run build`, deploy command `npx wrangler deploy`, and build
  variables `VITE_SUPABASE_URL` + `VITE_SUPABASE_ANON_KEY` (public values, same as `.env`).
- `wrangler.jsonc` in the code tells Cloudflare to serve the `dist` folder and open the app on any address.
- **Every change pushed to GitHub goes live automatically in about a minute** (Deployments tab shows it).

### C. Share it
Send friends **https://friendspace.kaziyeafi67.workers.dev** + the invite code. On phones:
- **Android:** open the link in Chrome → tap **Install** on the banner (or ⋮ → *Install app*).
- **iPhone (iOS 16.4+):** open in **Safari** → Share → **Add to Home Screen** → open it from the home screen.
Then ♡ → **Turn on notifications** on each phone. Calls and notifications work on phones now.

## Rooms (separate spaces)
- Everyone who joined before rooms is in the **Main** room; the Admin page's invite code is Main's code.
- Tap the room name at the top (sidebar on PC) → switch rooms, **Create a room**, or **Join a room** with a code.
- Room page (room name → Settings): members list; room admins see/copy/change the code, rename, make admins,
  delete the room (deletes its posts, stories, reels, chats and files; people keep their accounts).
- New people who sign up with a room's code land only in that room. People only see others they share a room with.
- Only the overall admin removes members, resets passwords or takes admin away. The overall admin is in every room
  (mute room Everyone chats you don't want pushes from).

## Following + snaps
Nothing to set up — it's live. How to test (two phones or a phone + PC, two accounts in the same room):
1. **Follow:** open a friend's profile → **Follow**. They get "started following you". Their next post shows a
   "X posted" notification for you, and Home → **Following** shows only people you follow.
2. **Snap:** tap the 📷 icon at the top (phone) or **Snaps** in the sidebar (PC) → **New snap**.
   Tap the round button for a photo, hold it for a video (up to 10 s), or pick from your gallery.
   Add a caption (**Aa**), emoji (😀), stickers (**STK**) or GIFs (**GIF**) — drag them, use ＋/－ to resize.
   **Send to ➜**, tick people, **Send**.
3. Your friend sees a red "New snap" + badge, opens it (photos stay 10 s, tap to skip), can replay it once from the
   list, then it's gone. You see Delivered → Opened → Replayed. Snap each other on days in a row for 🔥 streaks.
- Snap files are deleted within about an hour after they've been viewed (or after 30 days if never opened).
- A website can't detect screenshots, so there are no screenshot alerts.

## Games
Nothing to set up. Open **Games** (🎮 at the top on phones, in the sidebar on PC). Your games in progress are at the top,
then 4 sections:
- **⚔️ Challenge:** pick Chess or Checkers, then a friend (time, colour, and a "Casual — no points" box) or the computer
  (practice, no points). ⚡ = live with a clock, 🐢 No clock = move whenever you like and get a "your move" notification.
- **🎲 Create a Room:** name a room, friends join, then the host 👑 starts Chess / Checkers (2 players) or Impostor
  (3–12 players). Each game unlocks once enough people are in. The room has its own chat and call. In a call, tap
  **🎮 Game room** to bring everyone there.
- **🏆 Tournament:** knockout cup for chess or checkers (3–32 players). The organiser starts it; everyone gets a "your
  match is ready" notification each round. Odd number = one free pass. A draw is replayed with colours swapped. If someone
  never plays, the organiser taps **Decide…** on that match.
- **📊 Leaderboard:** All games (master Game Points), Chess, Checkers, Impostor.

**Game Points:** +10 for every game played. Chess win +50 / loss −50, checkers ±25. Impostor: each winner gets +25 × the
number of players, each loser −25. Casual and computer games count for nothing. Everyone starts at 0 (can go below).
Profiles show "N Game Points" — tap it for each game's points. Finished games are on the profile's **Games** tab.

**How to test:** use two devices (or PC + phone) with two accounts. Challenge with "3 min +2s", play a few moves and check
the clocks, then check both players' Game Points. Make a tournament with 3+ people and play round 1.

## Chat extras, statuses, events, memories, backup
Nothing to set up.
- **Chats:** tap a message for reactions, Reply, Pin, Edit and Delete. Mic button (when the box is empty) = voice message:
  tap to start, tap send, up to 3 minutes. Bars icon = poll. Magnifier at the top = search this chat.
- **Pinning:** group admins in groups, either person in a DM, nobody in Everyone.
- **Statuses:** Chats → "Your status…". Up to 60 letters, gone after 24 hours. Tap a friend's to reply in a DM.
- **Events:** the calendar strip on Home (or the sidebar on PC). Everyone in the room is told about a new event; people who
  say Going or Maybe are reminded a day and an hour before.
- **Memories:** show on Home by themselves when there's a post or reel from 1, 3, 6 months or some years ago today.
- **Notifications:** a "Turn on notifications" step after login. Admin page → Members shows who has them off.
- **Backup:** every Friday around 3:40 AM Bangladesh time, into your private Backblaze bucket under `backups/`. Admin page →
  **Back up now** does it right away. The last 4 database copies are kept; photos deleted in the app stay in the backup about
  28 days. Passwords, stories, snaps and statuses are not in it. To restore after a disaster, ask Claude: the file
  `backups/db-<date>.json.gz` has every table, and members get new passwords.

**How to test:** with two accounts, react to a message, send a voice message, make a poll and vote from both, set a status and
reply to it, create an event and answer it. On the Admin page tap **Back up now** and check the date changes.
