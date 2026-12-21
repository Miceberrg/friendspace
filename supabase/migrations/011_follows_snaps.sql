-- Following + Snaps.
-- Following is a filter: profiles stay open to everyone in your rooms. Home gets a "Following" tab, and
-- followers get a notification when someone they follow posts a photo or a reel.
-- Snaps: a photo or short video sent privately to people you pick (in the current room). Each person can
-- open it once and replay it once (within 10 minutes of opening); then it's gone. The hourly cleanup
-- deletes the files. Streaks count consecutive days (Bangladesh time) on which two people snapped each other.

-- ============================== Following ==============================
create table public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  followee_id uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index follows_followee on public.follows (followee_id);
alter table public.follows enable row level security;

-- You see follows between people you can see (people who share a room with you).
create policy "see follows of people I share a room with" on public.follows for select to authenticated
  using (follower_id = auth.uid() or followee_id = auth.uid()
         or (public.shares_room(follower_id) and public.shares_room(followee_id)));
create policy "follow people in my rooms" on public.follows for insert to authenticated
  with check (follower_id = auth.uid() and public.is_member() and public.shares_room(followee_id));
create policy "unfollow" on public.follows for delete to authenticated
  using (follower_id = auth.uid());
grant select, insert, delete on public.follows to authenticated;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('post_like', 'post_comment', 'reel_like', 'reel_comment', 'reel_share',
                  'group_add', 'story_view', 'birthday', 'mention', 'follow', 'new_post', 'new_reel'));

create or replace function public.trg_follow() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    delete from public.notifications where kind = 'follow' and user_id = new.followee_id and actor_id = new.follower_id;
    perform public._notify(new.followee_id, new.follower_id, 'follow');
  else
    delete from public.notifications where kind = 'follow' and user_id = old.followee_id and actor_id = old.follower_id;
  end if;
  return null;
end $$;
create trigger follows_notify after insert or delete on public.follows
  for each row execute function public.trg_follow();

-- New post / reel: tell the author's followers who are in that room.
create or replace function public.trg_new_post() returns trigger
language plpgsql security definer set search_path = '' as $$
declare f uuid;
begin
  for f in
    select fo.follower_id from public.follows fo
    join public.room_members rm on rm.user_id = fo.follower_id and rm.room_id = new.room_id
    where fo.followee_id = new.author_id
  loop
    if tg_table_name = 'posts' then
      perform public._notify(f, new.author_id, 'new_post', p_post := new.id, p_snippet := nullif(new.caption, ''));
    else
      perform public._notify(f, new.author_id, 'new_reel', p_reel := new.id, p_snippet := nullif(new.caption, ''));
    end if;
  end loop;
  return null;
end $$;
create trigger posts_notify_followers after insert on public.posts
  for each row execute function public.trg_new_post();
create trigger reels_notify_followers after insert on public.reels
  for each row execute function public.trg_new_post();

-- Counts + my relation to someone, for their profile.
create or replace function public.follow_info(p_user uuid)
returns table (followers integer, following integer, i_follow boolean, follows_me boolean)
language sql stable security definer set search_path = '' as $$
  select
    (select count(*) from public.follows f where f.followee_id = p_user and public.shares_room(f.follower_id))::int,
    (select count(*) from public.follows f where f.follower_id = p_user and public.shares_room(f.followee_id))::int,
    exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = p_user),
    exists (select 1 from public.follows f where f.follower_id = p_user and f.followee_id = auth.uid())
  where public.is_member() and public.shares_room(p_user);
$$;

-- Feed: p_following = true shows only people I follow (and me).
drop function public.get_feed(timestamptz, uuid, uuid, integer, uuid);
create function public.get_feed(p_before timestamptz default null, p_author uuid default null,
                                p_post uuid default null, p_limit integer default 10, p_room uuid default null,
                                p_following boolean default false)
returns table (id uuid, author_id uuid, username text, display_name text, avatar_path text, caption text,
               image_paths text[], aspect real, created_at timestamptz, like_count integer,
               comment_count integer, liked_by_me boolean)
language sql stable security definer set search_path = '' as $$
  select po.id, po.author_id, p.username, p.display_name, p.avatar_path,
         po.caption, po.image_paths, po.aspect, po.created_at,
         (select count(*) from public.post_likes l where l.post_id = po.id)::int,
         (select count(*) from public.post_comments c where c.post_id = po.id)::int,
         exists (select 1 from public.post_likes l where l.post_id = po.id and l.user_id = auth.uid())
  from public.posts po join public.profiles p on p.id = po.author_id
  where public.in_room(po.room_id)
    and (p_post is not null or po.room_id = coalesce(p_room, public.main_room()))
    and (p_before is null or po.created_at < p_before)
    and (p_author is null or po.author_id = p_author)
    and (p_post is null or po.id = p_post)
    and (not coalesce(p_following, false) or po.author_id = auth.uid()
         or exists (select 1 from public.follows f where f.follower_id = auth.uid() and f.followee_id = po.author_id))
  order by po.created_at desc
  limit least(greatest(coalesce(p_limit, 10), 1), 60);
$$;

-- ============================== Snaps ==============================
create table public.snaps (
  id          uuid primary key default gen_random_uuid(),
  sender_id   uuid not null references public.profiles(id) on delete cascade,
  room_id     uuid not null references public.rooms(id) on delete cascade,
  media_path  text,                      -- null once the file has been deleted
  media_type  text not null check (media_type in ('image', 'video')),
  duration_ms integer check (duration_ms between 0 and 11000),
  caption     text check (char_length(caption) <= 200),
  caption_y   real not null default 0.72 check (caption_y between 0 and 1),
  stickers    jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);
create index snaps_sender on public.snaps (sender_id, created_at desc);
create index snaps_room on public.snaps (room_id, created_at desc);

create table public.snap_recipients (
  snap_id     uuid not null references public.snaps(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  opened_at   timestamptz,
  replayed_at timestamptz,
  primary key (snap_id, user_id)
);
create index snap_recipients_user on public.snap_recipients (user_id);

-- One row per (sender, receiver, Bangladesh day): what streaks are counted from. Kept after snaps are gone.
create table public.snap_log (
  sender_id   uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  day         date not null,
  primary key (sender_id, receiver_id, day)
);
create index snap_log_receiver on public.snap_log (receiver_id, day);

alter table public.snaps           enable row level security;
alter table public.snap_recipients enable row level security;
alter table public.snap_log        enable row level security;   -- no client access at all

-- Helper for the recipients policy (avoids a policy loop between the two tables).
create or replace function public._snap_sender(p_snap uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select sender_id from public.snaps where id = p_snap;
$$;

create policy "sender or recipient sees the snap" on public.snaps for select to authenticated
  using (sender_id = auth.uid()
         or exists (select 1 from public.snap_recipients r where r.snap_id = snaps.id and r.user_id = auth.uid()));
create policy "my snaps or snaps I sent" on public.snap_recipients for select to authenticated
  using (user_id = auth.uid() or public._snap_sender(snap_id) = auth.uid());
revoke all on public.snaps, public.snap_recipients, public.snap_log from anon, authenticated;
grant select on public.snaps, public.snap_recipients to authenticated;

-- Is this snap still there for this recipient? (not replayed, and opened at most 10 minutes ago)
create or replace function public._snap_open_window(r public.snap_recipients)
returns boolean language sql stable as $$
  select r.replayed_at is null and (r.opened_at is null or r.opened_at > now() - interval '10 minutes');
$$;

-- Send a snap (the file is uploaded first to snaps/<my id>/...).
create or replace function public.send_snap(p_path text, p_type text, p_duration integer, p_caption text,
  p_caption_y real, p_stickers jsonb, p_to uuid[], p_room uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  r   uuid := coalesce(p_room, public.main_room());
  sid uuid;
  n   integer;
begin
  if not public.is_member() or not public.in_room(r) then raise exception 'Not a member of this room'; end if;
  if p_path is null or p_path not like me::text || '/%' or p_path like '%..%' then raise exception 'Bad file'; end if;
  if p_type not in ('image', 'video') then raise exception 'Bad file type'; end if;
  p_stickers := coalesce(p_stickers, '[]'::jsonb);
  if jsonb_typeof(p_stickers) <> 'array' or jsonb_array_length(p_stickers) > 20 or exists (
    select 1 from jsonb_array_elements(p_stickers) e
    where not (
      (e->>'t' = 'emoji' and char_length(e->>'v') between 1 and 16)
      or (e->>'t' = 'gif' and char_length(e->>'v') <= 600 and (e->>'v') ~ '^https://([a-z0-9-]+\.)*klipy\.com/')
    )
    or jsonb_typeof(e->'x') <> 'number' or jsonb_typeof(e->'y') <> 'number' or jsonb_typeof(e->'s') <> 'number'
  ) then
    raise exception 'Bad stickers';
  end if;

  select count(*) into n from (select distinct u from unnest(coalesce(p_to, '{}')) u) x
  where x.u <> me and exists (select 1 from public.room_members rm where rm.room_id = r and rm.user_id = x.u);
  if n = 0 then raise exception 'Pick at least one person in this room'; end if;
  if n > 50 then raise exception 'Too many people'; end if;

  insert into public.snaps (sender_id, room_id, media_path, media_type, duration_ms, caption, caption_y, stickers)
  values (me, r, p_path, p_type, case when p_type = 'video' then least(p_duration, 11000) end,
          nullif(left(trim(coalesce(p_caption, '')), 200), ''), least(greatest(coalesce(p_caption_y, 0.72), 0), 1), p_stickers)
  returning id into sid;

  insert into public.snap_recipients (snap_id, user_id)
  select distinct sid, u from unnest(p_to) u
  where u <> me and exists (select 1 from public.room_members rm where rm.room_id = r and rm.user_id = u);

  insert into public.snap_log (sender_id, receiver_id, day)
  select me, x.user_id, (now() at time zone 'Asia/Dhaka')::date from public.snap_recipients x where x.snap_id = sid
  on conflict do nothing;

  perform public._push(jsonb_build_object('snap_id', sid));
  return sid;
end $$;

-- Open (first time) or replay (second time) a snap sent to me. After this the file can be loaded
-- for a few minutes; then it's gone for me.
create or replace function public.open_snap(p_snap uuid)
returns table (media_path text, media_type text, duration_ms integer, caption text, caption_y real,
               stickers jsonb, sender_id uuid, created_at timestamptz, is_replay boolean)
language plpgsql security definer set search_path = '' as $$
declare
  rec public.snap_recipients;
  replay boolean;
begin
  select * into rec from public.snap_recipients x where x.snap_id = p_snap and x.user_id = auth.uid() for update;
  if not found or not public._snap_open_window(rec)
     or not exists (select 1 from public.snaps s where s.id = p_snap and s.media_path is not null
                    and s.created_at > now() - interval '30 days') then
    raise exception 'This snap is gone';
  end if;
  replay := rec.opened_at is not null;
  if replay then
    update public.snap_recipients x set replayed_at = now() where x.snap_id = p_snap and x.user_id = auth.uid();
  else
    update public.snap_recipients x set opened_at = now() where x.snap_id = p_snap and x.user_id = auth.uid();
  end if;
  return query select s.media_path, s.media_type, s.duration_ms, s.caption, s.caption_y, s.stickers,
                      s.sender_id, s.created_at, replay
               from public.snaps s where s.id = p_snap;
end $$;

-- Streak with each person: consecutive Bangladesh days on which we BOTH snapped each other,
-- counted while the last such day is today or yesterday.
create or replace function public.snap_streaks()
returns table (other_id uuid, days integer, last_day date)
language sql stable security definer set search_path = '' as $$
  with today as (select (now() at time zone 'Asia/Dhaka')::date d),
  both_days as (
    select a.receiver_id as other, a.day from public.snap_log a
    join public.snap_log b on b.sender_id = a.receiver_id and b.receiver_id = a.sender_id and b.day = a.day
    where a.sender_id = auth.uid()
  ),
  runs as (
    select other, day, day - (row_number() over (partition by other order by day))::int as grp from both_days
  ),
  agg as (select other, count(*)::int as n, max(day) as last from runs group by other, grp)
  select other, n, last from agg, today where last >= today.d - 1 and public.is_member();
$$;

-- The snap screen: everyone in the room (except me) with what's going on between us.
create or replace function public.snap_friends(p_room uuid default null)
returns table (id uuid, username text, display_name text, avatar_path text,
               new_count integer, can_replay boolean, last_received_at timestamptz,
               last_sent_at timestamptz, last_sent_status text, streak integer, streak_last date)
language sql stable security definer set search_path = '' as $$
  with r as (select coalesce(p_room, public.main_room()) id),
  people as (
    select p.* from public.room_members rm join public.profiles p on p.id = rm.user_id, r
    where rm.room_id = r.id and p.id <> auth.uid()
  ),
  recv as (   -- snaps they sent me in this room
    select s.sender_id, s.created_at, x.opened_at, x.replayed_at, s.media_path
    from public.snap_recipients x join public.snaps s on s.id = x.snap_id, r
    where x.user_id = auth.uid() and s.room_id = r.id
  ),
  sent as (   -- snaps I sent them in this room
    select x.user_id, s.created_at, x.opened_at, x.replayed_at
    from public.snap_recipients x join public.snaps s on s.id = x.snap_id, r
    where s.sender_id = auth.uid() and s.room_id = r.id
  ),
  st as (select * from public.snap_streaks())
  select p.id, p.username, p.display_name, p.avatar_path,
    (select count(*) from recv where recv.sender_id = p.id and recv.opened_at is null and recv.media_path is not null
       and recv.created_at > now() - interval '30 days')::int,
    exists (select 1 from recv where recv.sender_id = p.id and recv.opened_at is not null and recv.replayed_at is null
              and recv.opened_at > now() - interval '10 minutes' and recv.media_path is not null),
    (select max(recv.created_at) from recv where recv.sender_id = p.id),
    ls.created_at,
    case when ls.created_at is null then null when ls.replayed_at is not null then 'replayed'
         when ls.opened_at is not null then 'opened' else 'delivered' end,
    coalesce(st.days, 0), st.last_day
  from people p
  left join lateral (select * from sent where sent.user_id = p.id order by sent.created_at desc limit 1) ls on true
  left join st on st.other_id = p.id
  where public.is_member() and public.in_room((select id from r))
  order by greatest((select max(recv.created_at) from recv where recv.sender_id = p.id), ls.created_at) desc nulls last,
           coalesce(nullif(p.display_name, ''), p.username);
$$;

-- Snaps from one person I can still open or replay (oldest first).
create or replace function public.snaps_from(p_sender uuid, p_room uuid default null)
returns table (id uuid, created_at timestamptz, media_type text, opened boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.created_at, s.media_type, x.opened_at is not null
  from public.snap_recipients x join public.snaps s on s.id = x.snap_id
  where x.user_id = auth.uid() and s.sender_id = p_sender and s.room_id = coalesce(p_room, public.main_room())
    and s.media_path is not null and s.created_at > now() - interval '30 days'
    and public._snap_open_window(x)
  order by s.created_at;
$$;

create or replace function public.unopened_snap_count(p_room uuid default null)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from public.snap_recipients x join public.snaps s on s.id = x.snap_id
  where x.user_id = auth.uid() and x.opened_at is null and s.media_path is not null
    and s.created_at > now() - interval '30 days' and s.room_id = coalesce(p_room, public.main_room());
$$;

-- Can I load this snap file right now? Sender always; recipient only right after open_snap.
create or replace function public.can_view_snap_file(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select split_part(p_name, '/', 1) = auth.uid()::text or exists (
    select 1 from public.snaps s join public.snap_recipients x on x.snap_id = s.id
    where s.media_path = p_name and x.user_id = auth.uid()
      and ((x.replayed_at is null and x.opened_at > now() - interval '10 minutes')
           or x.replayed_at > now() - interval '3 minutes'));
$$;

-- For the hourly cleanup: snaps whose file can go (everyone done, or 30 days old).
create or replace function public.snaps_to_clean()
returns table (id uuid, media_path text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.media_path from public.snaps s
  where s.media_path is not null
    and (s.created_at < now() - interval '30 days'
         or not exists (select 1 from public.snap_recipients x where x.snap_id = s.id and public._snap_open_window(x)))
  limit 500;
$$;

-- ---------- Storage bucket for snap files ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('snaps', 'snaps', false, 10485760, array['image/webp', 'image/jpeg', 'image/png', 'video/mp4', 'video/webm'])
on conflict (id) do nothing;

create policy "snaps: sender or opening recipient views" on storage.objects for select to authenticated
  using (bucket_id = 'snaps' and public.can_view_snap_file(name));
create policy "snaps: upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'snaps' and public.is_member() and (storage.foldername(name))[1] = auth.uid()::text);
create policy "snaps: owner or admin deletes" on storage.objects for delete to authenticated
  using (bucket_id = 'snaps' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- Live updates: new snaps arrive and "Opened" shows up without reloading.
alter publication supabase_realtime add table public.snap_recipients;

-- ---------- Permissions ----------
do $$
declare f text;
begin
  foreach f in array array[
    'public.follow_info(uuid)', 'public.get_feed(timestamptz, uuid, uuid, integer, uuid, boolean)',
    'public.send_snap(text, text, integer, text, real, jsonb, uuid[], uuid)', 'public.open_snap(uuid)',
    'public.snap_streaks()', 'public.snap_friends(uuid)', 'public.snaps_from(uuid, uuid)',
    'public.unopened_snap_count(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.trg_follow()', 'public.trg_new_post()', 'public.snaps_to_clean()',
                           'public._snap_open_window(public.snap_recipients)'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
