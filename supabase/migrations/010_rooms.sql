-- =====================================================================
-- Friendspace — Rooms: separate spaces, each with its own invite code and room admins.
-- Everything that exists today becomes the "Main" room (same members, same invite code).
-- Nobody is logged out. Apps that haven't updated yet keep working (they see the Main room).
-- =====================================================================

-- ---------- Tables ----------------------------------------------------
create table public.rooms (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(trim(name)) between 1 and 40),
  invite_code text not null check (char_length(invite_code) between 6 and 60),
  is_main     boolean not null default false,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);
create unique index rooms_invite_code_key on public.rooms (lower(invite_code));
create unique index rooms_one_main on public.rooms (is_main) where is_main;

create table public.room_members (
  room_id   uuid not null references public.rooms(id) on delete cascade,
  user_id   uuid not null references public.profiles(id) on delete cascade,
  role      text not null default 'member' check (role in ('member', 'admin')),
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);
create index room_members_user on public.room_members (user_id);

alter table public.rooms        enable row level security;
alter table public.room_members enable row level security;

-- Everything gets a room.
alter table public.posts         add column room_id uuid references public.rooms(id) on delete cascade;
alter table public.stories       add column room_id uuid references public.rooms(id) on delete cascade;
alter table public.reels         add column room_id uuid references public.rooms(id) on delete cascade;
alter table public.conversations add column room_id uuid references public.rooms(id) on delete cascade;

-- ---------- The Main room = everything that exists today ---------------
do $$
declare main uuid;
begin
  insert into public.rooms (name, invite_code, is_main, created_by)
  values ('Main', (select value from public.app_settings where key = 'invite_code'), true,
          (select id from public.profiles where is_admin order by created_at limit 1))
  returning id into main;

  insert into public.room_members (room_id, user_id, role)
  select main, p.id, case when p.is_admin then 'admin' else 'member' end from public.profiles p;

  update public.posts set room_id = main;
  update public.stories set room_id = main;
  update public.reels set room_id = main;
  update public.conversations set room_id = main;

  -- Apps that don't send a room yet (not updated) post into the Main room.
  execute format('alter table public.posts   alter column room_id set default %L::uuid', main);
  execute format('alter table public.stories alter column room_id set default %L::uuid', main);
  execute format('alter table public.reels   alter column room_id set default %L::uuid', main);
  execute format('alter table public.conversations alter column room_id set default %L::uuid', main);
end $$;

alter table public.posts         alter column room_id set not null;
alter table public.stories       alter column room_id set not null;
alter table public.reels         alter column room_id set not null;
alter table public.conversations alter column room_id set not null;
create index posts_room   on public.posts (room_id, created_at desc);
create index stories_room on public.stories (room_id, expires_at);
create index reels_room   on public.reels (room_id, created_at desc);
create index conversations_room on public.conversations (room_id);

-- One Everyone chat PER ROOM (was: one in total).
drop index public.conversations_one_everyone;
create unique index conversations_one_everyone on public.conversations (room_id) where kind = 'everyone';

-- The invite code now lives on the room.
delete from public.app_settings where key = 'invite_code';

-- New posts/stories say which room they're in.
grant insert (room_id) on public.posts, public.stories to authenticated;

-- ---------- Helpers -----------------------------------------------------
create or replace function public.main_room()
returns uuid language sql stable security definer set search_path = '' as $$
  select id from public.rooms where is_main;
$$;

-- In this room? (The overall admin is treated as being in every room.)
create or replace function public.in_room(r uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (
    select 1 from public.room_members where room_id = r and user_id = auth.uid());
$$;

create or replace function public.is_room_admin(r uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_admin() or exists (
    select 1 from public.room_members where room_id = r and user_id = auth.uid() and role = 'admin');
$$;

-- Do I share at least one room with this person? (Always true for myself.)
create or replace function public.shares_room(other uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select other = auth.uid() or public.is_admin() or exists (
    select 1 from public.room_members a join public.room_members b on b.room_id = a.room_id
    where a.user_id = auth.uid() and b.user_id = other);
$$;

-- May I see this stored picture/video poster? Own files always; others only if the
-- post/story/reel it belongs to is in one of my rooms (avatars: if we share a room).
create or replace function public.can_view_media(p_bucket text, p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is null then false
    when split_part(p_name, '/', 1) = auth.uid()::text then true
    when public.is_admin() then true
    when p_bucket = 'avatars' then exists (
      select 1 from public.room_members a join public.room_members b on b.room_id = a.room_id
      where a.user_id = auth.uid() and b.user_id::text = split_part(p_name, '/', 1))
    when p_bucket = 'posts' then exists (
      select 1 from public.posts p where p_name = any (p.image_paths) and public.in_room(p.room_id))
    when p_bucket = 'stories' then exists (
      select 1 from public.stories s where s.media_path = p_name and s.expires_at > now() and public.in_room(s.room_id))
    when p_bucket = 'reels' then exists (
      select 1 from public.reels r where r.poster_path = p_name and public.in_room(r.room_id))
    else false
  end;
$$;

-- ---------- Room tables: who sees what ----------------------------------
create policy "see my rooms" on public.rooms for select to authenticated using (public.in_room(id));
create policy "see members of my rooms" on public.room_members for select to authenticated using (public.in_room(room_id));
-- The invite code column is never readable directly (room admins use room_get_code()).
revoke all on public.rooms from anon, authenticated;
grant select (id, name, is_main, created_by, created_at) on public.rooms to authenticated;
revoke all on public.room_members from anon, authenticated;
grant select on public.room_members to authenticated;

-- ---------- Policies: only people in the same room ------------------------
drop policy "members can read profiles" on public.profiles;
create policy "see people who share a room with me" on public.profiles for select to authenticated
  using (public.shares_room(id));

drop policy "members read posts" on public.posts;
create policy "room members read posts" on public.posts for select to authenticated
  using (public.in_room(room_id));
drop policy "members create own posts" on public.posts;
create policy "room members create own posts" on public.posts for insert to authenticated
  with check (author_id = auth.uid() and public.in_room(room_id)
              and not exists (select 1 from unnest(image_paths) p(p) where p.p not like auth.uid()::text || '/%'));

drop policy "members read likes" on public.post_likes;
create policy "room members read likes" on public.post_likes for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and public.in_room(p.room_id)));
drop policy "members like as themselves" on public.post_likes;
create policy "room members like as themselves" on public.post_likes for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and public.in_room(p.room_id)));

drop policy "members read comments" on public.post_comments;
create policy "room members read comments" on public.post_comments for select to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id and public.in_room(p.room_id)));
drop policy "members comment as themselves" on public.post_comments;
create policy "room members comment as themselves" on public.post_comments for insert to authenticated
  with check (author_id = auth.uid() and exists (select 1 from public.posts p where p.id = post_id and public.in_room(p.room_id)));

drop policy "members see live stories" on public.stories;
create policy "room members see live stories" on public.stories for select to authenticated
  using (public.in_room(room_id) and expires_at > now());
drop policy "members post own stories" on public.stories;
create policy "room members post own stories" on public.stories for insert to authenticated
  with check (author_id = auth.uid() and public.in_room(room_id) and media_path like auth.uid()::text || '/%');

drop policy "record my own view" on public.story_views;
create policy "record my own view" on public.story_views for insert to authenticated
  with check (viewer_id = auth.uid() and exists (
    select 1 from public.stories s where s.id = story_id and s.expires_at > now() and public.in_room(s.room_id)));

drop policy "members read reels" on public.reels;
create policy "room members read reels" on public.reels for select to authenticated
  using (public.in_room(room_id));

drop policy "members read reel likes" on public.reel_likes;
create policy "room members read reel likes" on public.reel_likes for select to authenticated
  using (exists (select 1 from public.reels r where r.id = reel_id and public.in_room(r.room_id)));
drop policy "members like reels as themselves" on public.reel_likes;
create policy "room members like reels as themselves" on public.reel_likes for insert to authenticated
  with check (user_id = auth.uid() and exists (select 1 from public.reels r where r.id = reel_id and public.in_room(r.room_id)));

drop policy "members read reel comments" on public.reel_comments;
create policy "room members read reel comments" on public.reel_comments for select to authenticated
  using (exists (select 1 from public.reels r where r.id = reel_id and public.in_room(r.room_id)));
drop policy "members comment on reels as themselves" on public.reel_comments;
create policy "room members comment on reels as themselves" on public.reel_comments for insert to authenticated
  with check (author_id = auth.uid() and exists (select 1 from public.reels r where r.id = reel_id and public.in_room(r.room_id)));

-- Storage: pictures follow the same rule as the posts/stories/reels they belong to.
drop policy "avatars: members can view" on storage.objects;
create policy "avatars: people who share a room" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and public.can_view_media(bucket_id, name));
drop policy "posts+stories: members view" on storage.objects;
create policy "posts+stories: room members view" on storage.objects for select to authenticated
  using (bucket_id in ('posts', 'stories') and public.can_view_media(bucket_id, name));
drop policy "reels: members view posters" on storage.objects;
create policy "reels: room members view posters" on storage.objects for select to authenticated
  using (bucket_id = 'reels' and public.can_view_media(bucket_id, name));

-- ---------- Joining a room puts you in its Everyone chat ---------------------
drop trigger profiles_join_everyone on public.profiles;
drop function public.join_everyone();

create or replace function public.trg_room_member_added()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.conversation_members (conversation_id, user_id)
  select c.id, new.user_id from public.conversations c where c.room_id = new.room_id and c.kind = 'everyone'
  on conflict do nothing;
  return null;
end $$;
create trigger room_members_join_everyone after insert on public.room_members
  for each row execute function public.trg_room_member_added();

create or replace function public.trg_room_member_removed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.conversation_members cm using public.conversations c
  where cm.conversation_id = c.id and c.room_id = old.room_id and cm.user_id = old.user_id;
  return null;
end $$;
create trigger room_members_leave_chats after delete on public.room_members
  for each row execute function public.trg_room_member_removed();

-- New accounts join the room whose invite code they used (checked by the signup function).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  first_member boolean;
  r uuid;
begin
  perform pg_advisory_xact_lock(424242);           -- avoid two "first" admins at once
  select not exists (select 1 from public.profiles) into first_member;

  insert into public.profiles (id, username, display_name, is_admin)
  values (new.id, lower(new.raw_user_meta_data ->> 'username'),
          coalesce(new.raw_user_meta_data ->> 'display_name', ''), first_member);
  insert into public.profile_private (id) values (new.id);

  r := coalesce(nullif(new.raw_user_meta_data ->> 'room_id', '')::uuid, public.main_room());
  if r is not null then
    insert into public.room_members (room_id, user_id, role)
    values (r, new.id, case when first_member then 'admin' else 'member' end);
  end if;
  return new;
end $$;

-- ---------- Chats now belong to a room ---------------------------------------
drop function public.get_or_create_dm(uuid);
create function public.get_or_create_dm(other uuid, p_room uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  r   uuid := coalesce(p_room, public.main_room());
  key text;
  cid uuid;
begin
  if not public.is_member() or not public.in_room(r) then raise exception 'Not a member of this room'; end if;
  if other = me then raise exception 'You cannot message yourself'; end if;
  if not exists (select 1 from public.room_members where room_id = r and user_id = other) then
    raise exception 'Member not found';
  end if;

  key := least(me::text, other::text) || ':' || greatest(me::text, other::text);
  if r <> public.main_room() then key := r::text || ':' || key; end if;   -- one DM per room
  select id into cid from public.conversations where dm_key = key;
  if cid is null then
    insert into public.conversations (kind, dm_key, created_by, room_id)
    values ('dm', key, me, r)
    on conflict (dm_key) do nothing
    returning id into cid;
    if cid is null then
      select id into cid from public.conversations where dm_key = key;
    else
      insert into public.conversation_members (conversation_id, user_id)
      values (cid, me), (cid, other) on conflict do nothing;
    end if;
  end if;
  return cid;
end $$;

drop function public.create_group(text, uuid[]);
create function public.create_group(p_name text, p_members uuid[], p_room uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  r   uuid := coalesce(p_room, public.main_room());
  cid uuid;
begin
  if not public.is_member() or not public.in_room(r) then raise exception 'Not a member of this room'; end if;
  if p_name is null or char_length(trim(p_name)) = 0 or char_length(trim(p_name)) > 60 then
    raise exception 'Group name must be 1–60 characters';
  end if;

  insert into public.conversations (kind, name, created_by, room_id)
  values ('group', trim(p_name), me, r) returning id into cid;

  insert into public.conversation_members (conversation_id, user_id, role) values (cid, me, 'admin');
  insert into public.conversation_members (conversation_id, user_id)
  select cid, rm.user_id from public.room_members rm
  where rm.room_id = r and rm.user_id = any (coalesce(p_members, '{}')) and rm.user_id <> me
  on conflict do nothing;
  return cid;
end $$;

create or replace function public.add_group_members(c uuid, p_members uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_group_admin(c) then raise exception 'Only the group admin can add people'; end if;
  insert into public.conversation_members (conversation_id, user_id)
  select c, rm.user_id from public.room_members rm
  where rm.room_id = (select room_id from public.conversations where id = c)
    and rm.user_id = any (coalesce(p_members, '{}'))
  on conflict do nothing;
end $$;

drop function public.my_conversations();
create function public.my_conversations(p_room uuid default null)
returns table (id uuid, kind text, name text, avatar_path text, other_id uuid, other_username text,
               other_display_name text, other_avatar_path text, last_message_at timestamptz,
               last_body text, last_has_image boolean, last_sender_id uuid, unread integer)
language sql stable security definer set search_path = '' as $$
  select
    c.id, c.kind, c.name, c.avatar_path,
    o.id, o.username, o.display_name, o.avatar_path,
    c.last_message_at, lm.body, lm.image_path is not null, lm.sender_id,
    (select count(*) from public.messages m
      where m.conversation_id = c.id and m.created_at > cm.last_read_at
        and m.sender_id <> auth.uid())::int
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id
  left join lateral (
    select p.id, p.username, p.display_name, p.avatar_path
    from public.conversation_members cm2 join public.profiles p on p.id = cm2.user_id
    where c.kind = 'dm' and cm2.conversation_id = c.id and cm2.user_id <> auth.uid()
    limit 1
  ) o on true
  left join lateral (
    select m.body, m.image_path, m.sender_id from public.messages m
    where m.conversation_id = c.id order by m.id desc limit 1
  ) lm on true
  where cm.user_id = auth.uid() and public.is_member()
    and c.room_id = coalesce(p_room, public.main_room())
    and not (c.kind = 'dm' and lm.sender_id is null and c.created_by <> auth.uid())
  order by (c.kind = 'everyone') desc, c.last_message_at desc;
$$;

-- ---------- Feed, stories, reels: the current room only -----------------------
-- (A link to one post/reel, e.g. from a notification, opens it in whichever of my rooms it is.)
drop function public.get_feed(timestamptz, uuid, uuid, integer);
create function public.get_feed(p_before timestamptz default null, p_author uuid default null,
                                p_post uuid default null, p_limit integer default 10, p_room uuid default null)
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
  order by po.created_at desc
  limit least(greatest(coalesce(p_limit, 10), 1), 60);
$$;

drop function public.get_reels(timestamptz, uuid, uuid, integer);
create function public.get_reels(p_before timestamptz default null, p_author uuid default null,
                                 p_reel uuid default null, p_limit integer default 8, p_room uuid default null)
returns table (id uuid, author_id uuid, username text, display_name text, avatar_path text, caption text,
               poster_path text, duration_ms integer, created_at timestamptz, like_count integer,
               comment_count integer, liked_by_me boolean)
language sql stable security definer set search_path = '' as $$
  select r.id, r.author_id, p.username, p.display_name, p.avatar_path,
         r.caption, r.poster_path, r.duration_ms, r.created_at,
         (select count(*) from public.reel_likes l where l.reel_id = r.id)::int,
         (select count(*) from public.reel_comments c where c.reel_id = r.id)::int,
         exists (select 1 from public.reel_likes l where l.reel_id = r.id and l.user_id = auth.uid())
  from public.reels r join public.profiles p on p.id = r.author_id
  where public.in_room(r.room_id)
    and (p_reel is not null or r.room_id = coalesce(p_room, public.main_room()))
    and (p_before is null or r.created_at < p_before)
    and (p_author is null or r.author_id = p_author)
    and (p_reel is null or r.id = p_reel)
  order by r.created_at desc
  limit least(greatest(coalesce(p_limit, 8), 1), 60);
$$;

drop function public.active_stories();
create function public.active_stories(p_room uuid default null)
returns table (author_id uuid, username text, display_name text, avatar_path text, latest timestamptz,
               total integer, unseen integer)
language sql stable security definer set search_path = '' as $$
  select * from (
    select p.id, p.username, p.display_name, p.avatar_path, max(s.created_at), count(*)::int,
           (count(*) filter (where s.author_id <> auth.uid() and not exists (
              select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid())))::int as unseen
    from public.stories s join public.profiles p on p.id = s.author_id
    where s.expires_at > now() and public.in_room(s.room_id)
      and s.room_id = coalesce(p_room, public.main_room())
    group by p.id
  ) x
  order by (x.id = auth.uid()) desc, (x.unseen > 0) desc, x.max desc;
$$;

-- Birthdays and @mentions only reach people who share a room.
create or replace function public.send_birthday_notifications()
returns void language plpgsql security definer set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Dhaka')::date;
  leap  boolean := extract(day from (date_trunc('year', today) + interval '2 months' - interval '1 day')) = 29;
begin
  insert into public.notifications (user_id, actor_id, kind)
  select m.id, b.id, 'birthday'
  from public.profile_private pp
  join public.profiles b on b.id = pp.id
  cross join public.profiles m
  where pp.show_birthdate and pp.birthdate is not null and m.id <> b.id
    and exists (select 1 from public.room_members x join public.room_members y on y.room_id = x.room_id
                where x.user_id = m.id and y.user_id = b.id)
    and (
      (extract(month from pp.birthdate) = extract(month from today) and extract(day from pp.birthdate) = extract(day from today))
      or (not leap and extract(month from today) = 2 and extract(day from today) = 28
          and extract(month from pp.birthdate) = 2 and extract(day from pp.birthdate) = 29)
    );
end $$;

create or replace function public._notify_mentions(p_text text, p_actor uuid, p_post uuid default null,
  p_reel uuid default null, p_conv uuid default null, p_skip uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
  rm uuid := coalesce((select room_id from public.posts where id = p_post),
                      (select room_id from public.reels where id = p_reel));
begin
  if p_text is null or position('@' in p_text) = 0 then return; end if;
  for r in
    select distinct p.id
    from regexp_matches(lower(p_text), '(^|[^a-z0-9_.])@([a-z0-9_.]{3,20})', 'g') as m
    join public.profiles p on p.username in (m[2], rtrim(m[2], '.'))
    where p.id is distinct from p_skip
      and (p_conv is null or exists (select 1 from public.conversation_members cm
                                     where cm.conversation_id = p_conv and cm.user_id = p.id))
      and (rm is null or exists (select 1 from public.room_members x where x.room_id = rm and x.user_id = p.id))
    limit 20
  loop
    perform public._notify(r.id, p_actor, 'mention', p_post := p_post, p_reel := p_reel,
                           p_conv := p_conv, p_snippet := p_text);
  end loop;
end $$;

-- ---------- Room actions -------------------------------------------------------
create or replace function public.my_rooms()
returns table (id uuid, name text, is_main boolean, my_role text, member_count integer)
language sql stable security definer set search_path = '' as $$
  select r.id, r.name, r.is_main,
         case when public.is_admin() then 'admin' else rm.role end,
         (select count(*) from public.room_members x where x.room_id = r.id)::int
  from public.rooms r
  left join public.room_members rm on rm.room_id = r.id and rm.user_id = auth.uid()
  where public.is_member() and (rm.user_id is not null or public.is_admin())
  order by r.is_main desc, r.created_at;
$$;

-- Any member can create a room; they become its admin (the overall admin is added too).
create or replace function public.create_room(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me   uuid := auth.uid();
  rid  uuid;
  code text;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  if p_name is null or char_length(trim(p_name)) not between 1 and 40 then
    raise exception 'Room name must be 1–40 characters';
  end if;
  if (select count(*) from public.rooms where created_by = me) >= 10 then
    raise exception 'You can create up to 10 rooms';
  end if;
  loop
    code := substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
    exit when not exists (select 1 from public.rooms where lower(invite_code) = code);
  end loop;

  insert into public.rooms (name, invite_code, created_by) values (trim(p_name), code, me) returning id into rid;
  insert into public.conversations (kind, created_by, room_id) values ('everyone', me, rid);
  insert into public.room_members (room_id, user_id, role)
  select rid, p.id, 'admin' from public.profiles p where p.id = me or p.is_admin
  on conflict do nothing;
  return rid;
end $$;

-- Existing members join another room with its invite code.
create or replace function public.join_room(p_code text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  select id into rid from public.rooms where invite_code = trim(coalesce(p_code, ''));
  if rid is null then
    perform pg_sleep(1);                                  -- slow down guessing
    raise exception 'That invite code is not right';
  end if;
  insert into public.room_members (room_id, user_id) values (rid, auth.uid()) on conflict do nothing;
  return rid;
end $$;

create or replace function public.room_get_code(p_room uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_room_admin(p_room) then raise exception 'Only room admins can see the invite code'; end if;
  return (select invite_code from public.rooms where id = p_room);
end $$;

create or replace function public.room_set_code(p_room uuid, p_code text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_room_admin(p_room) then raise exception 'Only room admins can change the invite code'; end if;
  if p_code is null or char_length(trim(p_code)) < 6 then raise exception 'Invite code must be at least 6 characters'; end if;
  update public.rooms set invite_code = trim(p_code) where id = p_room;
exception when unique_violation then
  raise exception 'Another room already uses that code. Pick a different one.';
end $$;

create or replace function public.room_rename(p_room uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_room_admin(p_room) then raise exception 'Only room admins can rename the room'; end if;
  if p_name is null or char_length(trim(p_name)) not between 1 and 40 then
    raise exception 'Room name must be 1–40 characters';
  end if;
  update public.rooms set name = trim(p_name) where id = p_room;
end $$;

-- Room admins can make other members admins. Only the overall admin can take it away again.
create or replace function public.room_set_admin(p_room uuid, p_user uuid, p_admin boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_room_admin(p_room) then raise exception 'Only room admins can do this'; end if;
  if not p_admin and not public.is_admin() then raise exception 'Only the overall admin can remove a room admin'; end if;
  if not p_admin and exists (select 1 from public.profiles where id = p_user and is_admin) then
    raise exception 'The overall admin stays admin of every room';
  end if;
  update public.room_members set role = case when p_admin then 'admin' else 'member' end
  where room_id = p_room and user_id = p_user;
  if not found then raise exception 'That person is not in this room'; end if;
end $$;

-- The Main room's code (Admin page) — same functions as before, now reading the room.
create or replace function public.admin_get_invite_code()
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the admin can do this'; end if;
  return (select invite_code from public.rooms where is_main);
end $$;

create or replace function public.admin_set_invite_code(new_code text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the admin can do this'; end if;
  perform public.room_set_code(public.main_room(), new_code);
end $$;

-- ---------- Who may call what -----------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'public.main_room()', 'public.in_room(uuid)', 'public.is_room_admin(uuid)', 'public.shares_room(uuid)',
    'public.can_view_media(text, text)', 'public.get_or_create_dm(uuid, uuid)', 'public.create_group(text, uuid[], uuid)',
    'public.my_conversations(uuid)', 'public.get_feed(timestamptz, uuid, uuid, integer, uuid)',
    'public.get_reels(timestamptz, uuid, uuid, integer, uuid)', 'public.active_stories(uuid)', 'public.my_rooms()',
    'public.create_room(text)', 'public.join_room(text)', 'public.room_get_code(uuid)', 'public.room_set_code(uuid, text)',
    'public.room_rename(uuid, text)', 'public.room_set_admin(uuid, uuid, boolean)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.trg_room_member_added()', 'public.trg_room_member_removed()'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

