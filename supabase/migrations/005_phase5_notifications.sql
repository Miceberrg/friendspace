-- =====================================================================
-- Friendspace — Phase 5: notifications (in-app list + Web Push)
-- * notifications: the in-app list (likes, comments, shares, group adds,
--   story views, birthdays). Rows are made by database triggers, never by clients.
-- * Chat messages don't go in the list (chats have their own unread counts),
--   but every message is pushed to the other members' phones unless they muted that chat.
-- * Pushing: triggers call the "push" Edge Function through pg_net with the internal secret.
-- =====================================================================

create table public.notifications (
  id              bigint generated always as identity primary key,
  user_id         uuid not null references public.profiles(id) on delete cascade,   -- who gets it
  actor_id        uuid references public.profiles(id) on delete cascade,            -- who did it
  kind            text not null check (kind in ('post_like', 'post_comment', 'reel_like', 'reel_comment',
                                                'reel_share', 'group_add', 'story_view', 'birthday')),
  post_id         uuid references public.posts(id) on delete cascade,
  reel_id         uuid references public.reels(id) on delete cascade,
  story_id        uuid references public.stories(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete cascade,
  snippet         text check (char_length(snippet) <= 120),                          -- comment text
  created_at      timestamptz not null default now(),
  read_at         timestamptz
);
create index notifications_user_idx on public.notifications (user_id, id desc);

alter table public.notifications enable row level security;
create policy "see my notifications" on public.notifications for select to authenticated using (user_id = auth.uid());
create policy "clear my notifications" on public.notifications for delete to authenticated using (user_id = auth.uid());
revoke all on public.notifications from anon, authenticated;
grant select, delete on public.notifications to authenticated;

create or replace function public.mark_notifications_read()
returns void language sql security definer set search_path = '' as $$
  update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null;
$$;

-- ---------- Push subscriptions (one per browser/phone) ---------------------
create table public.push_subscriptions (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  endpoint   text not null unique check (endpoint like 'https://%'),
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy "see my devices" on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
create policy "remove my devices" on public.push_subscriptions for delete to authenticated using (user_id = auth.uid());
revoke all on public.push_subscriptions from anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;

-- Register this device (also moves an endpoint to whoever is logged in now).
create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth;
end $$;

-- The public half of the push key (the private half never leaves the server).
create or replace function public.get_push_public_key()
returns text language sql stable security definer set search_path = '' as $$
  select value from public.app_settings where key = 'vapid_public' and public.is_member();
$$;

-- ---------- Mute a chat --------------------------------------------------
alter table public.conversation_members add column muted boolean not null default false;
create or replace function public.set_chat_muted(c uuid, p_muted boolean)
returns void language sql security definer set search_path = '' as $$
  update public.conversation_members set muted = p_muted where conversation_id = c and user_id = auth.uid();
$$;

-- ---------- Calling the push function ------------------------------------
create or replace function public._push(payload jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform net.http_post(
    url     := 'https://lzuakjrwqoncskxreuft.supabase.co/functions/v1/push',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-secret', (select value from public.app_settings where key = 'cron_secret')),
    body    := payload
  );
exception when others then
  null; -- a push problem must never break liking, commenting or messaging
end $$;

create or replace function public.on_notification_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public._push(jsonb_build_object('notification_id', new.id));
  return new;
end $$;
create trigger notifications_push after insert on public.notifications
  for each row execute function public.on_notification_insert();

create or replace function public.on_message_push()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public._push(jsonb_build_object('message_id', new.id));
  return new;
end $$;
create trigger messages_push after insert on public.messages
  for each row execute function public.on_message_push();

-- ---------- Making notifications ------------------------------------------
-- One helper: skip notifying yourself, and replace an older identical one (e.g. like → unlike → like).
create or replace function public._notify(p_user uuid, p_actor uuid, p_kind text, p_post uuid default null,
  p_reel uuid default null, p_story uuid default null, p_conv uuid default null, p_snippet text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_user = p_actor then return; end if;
  if p_kind in ('post_like', 'reel_like', 'story_view', 'reel_share') then
    delete from public.notifications
    where user_id = p_user and actor_id = p_actor and kind = p_kind
      and post_id is not distinct from p_post and reel_id is not distinct from p_reel
      and story_id is not distinct from p_story;
  end if;
  insert into public.notifications (user_id, actor_id, kind, post_id, reel_id, story_id, conversation_id, snippet)
  values (p_user, p_actor, p_kind, p_post, p_reel, p_story, p_conv, left(p_snippet, 120));
end $$;

create or replace function public.trg_post_like() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public._notify((select author_id from public.posts where id = new.post_id), new.user_id, 'post_like', p_post := new.post_id);
  else
    delete from public.notifications where kind = 'post_like' and actor_id = old.user_id and post_id = old.post_id;
  end if;
  return null;
end $$;
create trigger post_likes_notify after insert or delete on public.post_likes for each row execute function public.trg_post_like();

create or replace function public.trg_reel_like() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform public._notify((select author_id from public.reels where id = new.reel_id), new.user_id, 'reel_like', p_reel := new.reel_id);
  else
    delete from public.notifications where kind = 'reel_like' and actor_id = old.user_id and reel_id = old.reel_id;
  end if;
  return null;
end $$;
create trigger reel_likes_notify after insert or delete on public.reel_likes for each row execute function public.trg_reel_like();

create or replace function public.trg_post_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public._notify((select author_id from public.posts where id = new.post_id), new.author_id, 'post_comment',
                         p_post := new.post_id, p_snippet := new.body);
  return null;
end $$;
create trigger post_comments_notify after insert on public.post_comments for each row execute function public.trg_post_comment();

create or replace function public.trg_reel_comment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public._notify((select author_id from public.reels where id = new.reel_id), new.author_id, 'reel_comment',
                         p_reel := new.reel_id, p_snippet := new.body);
  return null;
end $$;
create trigger reel_comments_notify after insert on public.reel_comments for each row execute function public.trg_reel_comment();

create or replace function public.trg_reel_share() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.shared and new.reel_id is not null then
    perform public._notify((select author_id from public.reels where id = new.reel_id), new.sender_id, 'reel_share',
                           p_reel := new.reel_id, p_conv := new.conversation_id);
  end if;
  return null;
end $$;
create trigger messages_share_notify after insert on public.messages for each row execute function public.trg_reel_share();

create or replace function public.trg_group_add() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select kind from public.conversations where id = new.conversation_id) = 'group' and auth.uid() is not null then
    perform public._notify(new.user_id, auth.uid(), 'group_add', p_conv := new.conversation_id);
  end if;
  return null;
end $$;
create trigger members_group_add_notify after insert on public.conversation_members for each row execute function public.trg_group_add();

create or replace function public.trg_story_view() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform public._notify((select author_id from public.stories where id = new.story_id), new.viewer_id, 'story_view',
                         p_story := new.story_id);
  return null;
end $$;
create trigger story_views_notify after insert on public.story_views for each row execute function public.trg_story_view();

-- ---------- Birthdays (daily at midnight Bangladesh time = 18:00 UTC) -----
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
    and (
      (extract(month from pp.birthdate) = extract(month from today) and extract(day from pp.birthdate) = extract(day from today))
      -- Feb 29 birthdays are celebrated on Feb 28 in other years
      or (not leap and extract(month from today) = 2 and extract(day from today) = 28
          and extract(month from pp.birthdate) = 2 and extract(day from pp.birthdate) = 29)
    );
end $$;

select cron.schedule('birthday-notifications', '0 18 * * *', $$ select public.send_birthday_notifications(); $$);

-- ---------- Permissions + realtime -----------------------------------------
revoke execute on function public.mark_notifications_read() from public, anon;
revoke execute on function public.save_push_subscription(text, text, text) from public, anon;
revoke execute on function public.get_push_public_key() from public, anon;
revoke execute on function public.set_chat_muted(uuid, boolean) from public, anon;
grant execute on function public.mark_notifications_read() to authenticated;
grant execute on function public.save_push_subscription(text, text, text) to authenticated;
grant execute on function public.get_push_public_key() to authenticated;
grant execute on function public.set_chat_muted(uuid, boolean) to authenticated;
-- internal helpers: nobody calls these directly
revoke execute on function public._push(jsonb) from public, anon, authenticated;
revoke execute on function public._notify(uuid, uuid, text, uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
revoke execute on function public.send_birthday_notifications() from public, anon, authenticated;

alter publication supabase_realtime add table public.notifications;

-- Trigger functions: only the database runs these.
revoke execute on function public.on_notification_insert(), public.on_message_push(), public.trg_post_like(),
  public.trg_reel_like(), public.trg_post_comment(), public.trg_reel_comment(), public.trg_reel_share(),
  public.trg_group_add(), public.trg_story_view() from public, anon, authenticated;
