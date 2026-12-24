-- 016: reactions, voice messages, polls, edit / pin messages, statuses (24 h notes), events, memories,
--      "who has notifications on" for the admin, and helpers for the weekly backup.

-- ---------- Polls + new message columns ----------
create table public.polls (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  created_by      uuid references public.profiles(id) on delete cascade,
  question        text not null check (char_length(trim(question)) between 1 and 200),
  options         text[] not null check (cardinality(options) between 2 and 10),
  multi           boolean not null default false,
  created_at      timestamptz not null default now()
);
create index polls_conv on public.polls (conversation_id);

alter table public.messages
  add column audio_path text,
  add column audio_ms   integer check (audio_ms between 0 and 200000),
  add column poll_id    uuid references public.polls(id) on delete set null,
  add column edited_at  timestamptz,
  add column pinned_at  timestamptz,
  add column pinned_by  uuid references public.profiles(id) on delete set null;
create index messages_pinned on public.messages (conversation_id, pinned_at desc) where pinned_at is not null;
create index messages_poll on public.messages (poll_id) where poll_id is not null;

-- Clients may send voice messages (from their own folder of that chat); polls, edits and pins go through functions.
grant insert (audio_path, audio_ms) on public.messages to authenticated;
create policy "voice files are mine" on public.messages as restrictive for insert to authenticated
  with check (audio_path is null or audio_path like conversation_id::text || '/' || auth.uid()::text || '/%');
update storage.buckets
  set allowed_mime_types = array['image/webp','image/jpeg','image/png','audio/mp4','audio/webm','audio/ogg']
  where id = 'chat-media';

-- ---------- Reactions (one per person per message) ----------
create table public.message_reactions (
  message_id      bigint not null references public.messages(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  emoji           text not null check (emoji in ('❤️','😂','👍','😮','😢','🔥')),
  created_at      timestamptz not null default now(),
  primary key (message_id, user_id)
);
create index message_reactions_conv on public.message_reactions (conversation_id);
alter table public.message_reactions enable row level security;
revoke all on public.message_reactions from anon, authenticated;
grant select on public.message_reactions to authenticated;
create policy "reactions in my chats" on public.message_reactions for select to authenticated
  using (public.is_conv_member(conversation_id));

create function public.react_to_message(p_message bigint, p_emoji text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  select conversation_id into c from public.messages where id = p_message;
  if c is null or not public.is_conv_member(c) then raise exception 'Message not found'; end if;
  if p_emoji is null then
    delete from public.message_reactions where message_id = p_message and user_id = auth.uid();
  else
    insert into public.message_reactions (message_id, user_id, conversation_id, emoji)
    values (p_message, auth.uid(), c, p_emoji)
    on conflict (message_id, user_id) do update set emoji = excluded.emoji, created_at = now();
  end if;
end $$;

-- ---------- Poll votes ----------
create table public.poll_votes (
  poll_id         uuid not null references public.polls(id) on delete cascade,
  option          integer not null,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  created_at      timestamptz not null default now(),
  primary key (poll_id, option, user_id)
);
create index poll_votes_conv on public.poll_votes (conversation_id);
alter table public.polls enable row level security;
alter table public.poll_votes enable row level security;
revoke all on public.polls, public.poll_votes from anon, authenticated;
grant select on public.polls, public.poll_votes to authenticated;
create policy "polls in my chats" on public.polls for select to authenticated using (public.is_conv_member(conversation_id));
create policy "votes in my chats" on public.poll_votes for select to authenticated using (public.is_conv_member(conversation_id));

create function public.create_poll(p_conv uuid, p_question text, p_options text[], p_multi boolean default false)
returns bigint language plpgsql security definer set search_path = '' as $$
declare opts text[]; pid uuid; mid bigint;
begin
  if not public.is_conv_member(p_conv) then raise exception 'You''re not in this chat'; end if;
  if (select kind from public.conversations where id = p_conv) = 'game' then raise exception 'No polls in game rooms'; end if;
  select array_agg(left(trim(t.o), 100) order by t.n) into opts
    from unnest(p_options) with ordinality as t(o, n) where trim(coalesce(t.o, '')) <> '';
  if coalesce(cardinality(opts), 0) not between 2 and 10 then raise exception 'Add 2 to 10 choices'; end if;
  if char_length(trim(coalesce(p_question, ''))) not between 1 and 200 then raise exception 'Write a question (up to 200 letters)'; end if;
  insert into public.polls (conversation_id, created_by, question, options, multi)
  values (p_conv, auth.uid(), trim(p_question), opts, coalesce(p_multi, false)) returning id into pid;
  insert into public.messages (conversation_id, sender_id, body, poll_id)
  values (p_conv, auth.uid(), '📊 Poll: ' || trim(p_question), pid) returning id into mid;
  return mid;
end $$;

-- Tap = vote, tap again = take the vote back. Single-choice polls move your vote.
create function public.vote_poll(p_poll uuid, p_option integer)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.polls;
begin
  select * into p from public.polls where id = p_poll for update;
  if not found or not public.is_conv_member(p.conversation_id) then raise exception 'Poll not found'; end if;
  if p_option is null or p_option < 1 or p_option > cardinality(p.options) then raise exception 'No such choice'; end if;
  delete from public.poll_votes where poll_id = p_poll and option = p_option and user_id = auth.uid();
  if found then return; end if;
  if not p.multi then delete from public.poll_votes where poll_id = p_poll and user_id = auth.uid(); end if;
  insert into public.poll_votes (poll_id, option, user_id, conversation_id) values (p_poll, p_option, auth.uid(), p.conversation_id);
end $$;

-- Deleting the message deletes its poll.
create function public.trg_message_poll_gone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.polls where id = old.poll_id;
  return null;
end $$;
create trigger messages_poll_gone after delete on public.messages
  for each row when (old.poll_id is not null) execute function public.trg_message_poll_gone();

-- ---------- Edit + pin ----------
create function public.edit_message(p_message bigint, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.messages; b text := trim(coalesce(p_body, ''));
begin
  select * into m from public.messages where id = p_message;
  if not found or m.sender_id <> auth.uid() or not public.is_conv_member(m.conversation_id) then
    raise exception 'You can only edit your own messages';
  end if;
  if m.gif is not null or m.audio_path is not null or m.poll_id is not null or m.call is not null
     or m.shared or m.game_room_id is not null then
    raise exception 'Only text can be edited';
  end if;
  if char_length(b) > 4000 then raise exception 'That message is too long'; end if;
  if b = '' and m.image_path is null then raise exception 'Write something, or delete the message'; end if;
  if b = m.body then return; end if;
  update public.messages set body = b, edited_at = now() where id = p_message;
end $$;

-- Owner's rule: groups = group admins only, DMs = either person, Everyone (and game rooms) = nobody.
create function public.can_pin(c uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case (select kind from public.conversations where id = c)
    when 'group' then public.is_group_admin(c)
    when 'dm' then public.is_conv_member(c)
    else false end;
$$;
create function public.pin_message(p_message bigint, p_pin boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  select conversation_id into c from public.messages where id = p_message;
  if c is null or not public.is_conv_member(c) then raise exception 'Message not found'; end if;
  if not coalesce(public.can_pin(c), false) then
    raise exception 'Only group admins (or the two people in a DM) can pin messages';
  end if;
  if p_pin and (select count(*) from public.messages where conversation_id = c and pinned_at is not null and id <> p_message) >= 10 then
    raise exception 'Up to 10 pinned messages. Unpin one first.';
  end if;
  update public.messages set pinned_at = case when p_pin then now() end, pinned_by = case when p_pin then auth.uid() end
  where id = p_message;
end $$;

-- ---------- Statuses: a short note per person per room, gone after 24 hours ----------
create table public.status_notes (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  room_id    uuid not null references public.rooms(id) on delete cascade,
  body       text not null check (char_length(trim(body)) between 1 and 60),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  primary key (user_id, room_id)
);
alter table public.status_notes enable row level security;
revoke all on public.status_notes from anon, authenticated;
grant select on public.status_notes to authenticated;
create policy "statuses in my rooms" on public.status_notes for select to authenticated
  using (expires_at > now() and public.in_room(room_id));

create function public.set_status(p_room uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare r uuid := coalesce(p_room, public.main_room()); b text := trim(coalesce(p_body, ''));
begin
  if not public.in_room(r) then raise exception 'You''re not in that room'; end if;
  if b = '' then
    delete from public.status_notes where user_id = auth.uid() and room_id = r;
    return;
  end if;
  if char_length(b) > 60 then raise exception 'Statuses can be up to 60 letters'; end if;
  insert into public.status_notes (user_id, room_id, body) values (auth.uid(), r, b)
  on conflict (user_id, room_id) do update set body = excluded.body, created_at = now(), expires_at = now() + interval '24 hours';
end $$;

-- ---------- Events ----------
create table public.events (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid not null references public.rooms(id) on delete cascade,
  created_by    uuid references public.profiles(id) on delete cascade,
  title         text not null check (char_length(trim(title)) between 1 and 80),
  place         text not null default '' check (char_length(place) <= 120),
  details       text not null default '' check (char_length(details) <= 1000),
  starts_at     timestamptz not null,
  created_at    timestamptz not null default now(),
  day_reminded  boolean not null default false,
  hour_reminded boolean not null default false
);
create index events_room on public.events (room_id, starts_at);
create table public.event_rsvps (
  event_id   uuid not null references public.events(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  status     text not null check (status in ('going', 'maybe', 'no')),
  updated_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
alter table public.events enable row level security;
alter table public.event_rsvps enable row level security;
revoke all on public.events, public.event_rsvps from anon, authenticated;
grant select on public.events, public.event_rsvps to authenticated;
create policy "events in my rooms" on public.events for select to authenticated using (public.in_room(room_id));
create policy "answers to events in my rooms" on public.event_rsvps for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and public.in_room(e.room_id)));

alter table public.notifications add column event_id uuid references public.events(id) on delete cascade;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('post_like','post_comment','reel_like','reel_comment','reel_share','group_add','story_view','birthday',
                  'mention','follow','new_post','new_reel','game_invite','game_turn','tournament_match','event_new','event_reminder'));

-- Create (p_id null) or change an event. New events tell everyone in the room.
create function public.save_event(p_id uuid, p_room uuid, p_title text, p_starts timestamptz, p_place text default '', p_details text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.events; r uuid := coalesce(p_room, public.main_room()); eid uuid;
begin
  if p_starts is null or p_starts < now() - interval '5 minutes' then raise exception 'Pick a time in the future'; end if;
  if p_starts > now() + interval '2 years' then raise exception 'That''s too far away'; end if;
  if trim(coalesce(p_title, '')) = '' then raise exception 'Give the event a name'; end if;
  if p_id is not null then
    select * into e from public.events where id = p_id;
    if not found or e.created_by is distinct from auth.uid() then raise exception 'Only the person who made the event can change it'; end if;
    if not public.in_room(e.room_id) then raise exception 'You''re not in that room'; end if;
    update public.events set title = trim(p_title), place = trim(coalesce(p_place, '')), details = trim(coalesce(p_details, '')),
      day_reminded = day_reminded and starts_at = p_starts, hour_reminded = hour_reminded and starts_at = p_starts,
      starts_at = p_starts where id = p_id;
    return p_id;
  end if;
  if not public.in_room(r) then raise exception 'You''re not in that room'; end if;
  if (select count(*) from public.events where created_by = auth.uid() and created_at > now() - interval '1 day') >= 10 then
    raise exception 'That''s a lot of events for one day. Try again tomorrow.';
  end if;
  insert into public.events (room_id, created_by, title, place, details, starts_at)
  values (r, auth.uid(), trim(p_title), trim(coalesce(p_place, '')), trim(coalesce(p_details, '')), p_starts) returning id into eid;
  insert into public.event_rsvps (event_id, user_id, status) values (eid, auth.uid(), 'going');
  insert into public.notifications (user_id, actor_id, kind, event_id, snippet)
  select rm.user_id, auth.uid(), 'event_new', eid, trim(p_title) from public.room_members rm
  where rm.room_id = r and rm.user_id <> auth.uid();
  return eid;
end $$;

create function public.rsvp_event(p_event uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.events where id = p_event and public.in_room(room_id)) then raise exception 'Event not found'; end if;
  if p_status is null then
    delete from public.event_rsvps where event_id = p_event and user_id = auth.uid();
  else
    insert into public.event_rsvps (event_id, user_id, status) values (p_event, auth.uid(), p_status)
    on conflict (event_id, user_id) do update set status = excluded.status, updated_at = now();
  end if;
end $$;

create function public.delete_event(p_event uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.events where id = p_event and public.in_room(room_id)
    and (created_by = auth.uid() or public.is_room_admin(room_id));
  if not found then raise exception 'Only the person who made the event or a room admin can delete it'; end if;
end $$;

-- Every 10 minutes: remind people who said going / maybe, a day before and an hour before. Also clears old statuses.
create function public._event_reminders()
returns void language plpgsql security definer set search_path = '' as $$
declare e record;
begin
  delete from public.status_notes where expires_at <= now();
  for e in update public.events set day_reminded = true
    where not day_reminded and starts_at > now() + interval '20 hours' and starts_at <= now() + interval '24 hours'
      and created_at < starts_at - interval '25 hours' returning * loop
    insert into public.notifications (user_id, actor_id, kind, event_id, snippet)
    select v.user_id, e.created_by, 'event_reminder', e.id,
           e.title || ' is tomorrow at ' || to_char(e.starts_at at time zone 'Asia/Dhaka', 'HH24:MI')
    from public.event_rsvps v join public.room_members rm on rm.user_id = v.user_id and rm.room_id = e.room_id
    where v.event_id = e.id and v.status in ('going', 'maybe');
  end loop;
  for e in update public.events set hour_reminded = true, day_reminded = true
    where not hour_reminded and starts_at > now() and starts_at <= now() + interval '1 hour' returning * loop
    insert into public.notifications (user_id, actor_id, kind, event_id, snippet)
    select v.user_id, e.created_by, 'event_reminder', e.id,
           e.title || ' starts at ' || to_char(e.starts_at at time zone 'Asia/Dhaka', 'HH24:MI')
    from public.event_rsvps v join public.room_members rm on rm.user_id = v.user_id and rm.room_id = e.room_id
    where v.event_id = e.id and v.status in ('going', 'maybe');
  end loop;
end $$;
select cron.schedule('event-reminders', '*/10 * * * *', $c$ select public._event_reminders(); $c$);

-- ---------- Memories: posts and reels from this day 1, 3, 6 months or some years ago ----------
create function public.get_memories(p_room uuid default null)
returns table (kind text, id uuid, username text, display_name text, caption text, media_path text, created_at timestamptz, months integer)
language sql stable security definer set search_path = '' as $$
  with m(months) as (
    select unnest(array[1, 3, 6]) union all select 12 * g from generate_series(1, 20) g
  ), d as (
    select m.months, ((now() at time zone 'Asia/Dhaka')::date - make_interval(months => m.months))::date as day from m
  ), items as (
    select 'post' as kind, po.id, po.author_id, po.caption, po.image_paths[1] as media_path, po.created_at, po.room_id from public.posts po
    union all
    select 'reel', r.id, r.author_id, r.caption, r.poster_path, r.created_at, r.room_id from public.reels r
  )
  select i.kind, i.id, p.username, p.display_name, i.caption, i.media_path, i.created_at, d.months
  from items i join d on (i.created_at at time zone 'Asia/Dhaka')::date = d.day
  join public.profiles p on p.id = i.author_id
  where i.room_id = coalesce(p_room, public.main_room()) and public.in_room(i.room_id)
  order by d.months desc, i.created_at limit 20;
$$;

-- ---------- Admin: who gets phone notifications ----------
create function public.admin_push_status()
returns table (user_id uuid, devices integer, app_devices integer)
language sql stable security definer set search_path = '' as $$
  select p.id, count(s.id)::int, count(s.fcm_token)::int
  from public.profiles p left join public.push_subscriptions s on s.user_id = p.id
  where public.is_admin() group by p.id;
$$;

-- ---------- Weekly backup (Edge Function `backup`, stores into the private Backblaze bucket) ----------
create function public._backup_tables()
returns setof text language sql stable security definer set search_path = '' as $$
  -- Left out on purpose: server keys, device addresses, and things that are meant to disappear or stay secret.
  select tablename::text from pg_catalog.pg_tables
  where schemaname = 'public' and tablename not in ('app_settings', 'push_subscriptions', 'stories', 'story_views',
    'snaps', 'snap_recipients', 'status_notes', 'game_secrets', 'impostor_answers')
  order by 1;
$$;
create function public._backup_table(p_table text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare j jsonb;
begin
  if p_table not in (select public._backup_tables()) then raise exception 'Unknown table'; end if;
  execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb) from public.%I t', p_table) into j;
  return j;
end $$;
create function public._backup_files()
returns jsonb language sql stable security definer set search_path = '' as $$
  -- Stories and snaps are meant to disappear, so they're never backed up. Reel videos already live in Backblaze.
  select coalesce(jsonb_agg(jsonb_build_object('b', bucket_id, 'n', name, 's', (metadata->>'size')::bigint)), '[]'::jsonb)
  from storage.objects where bucket_id in ('avatars', 'posts', 'chat-media', 'reels');
$$;
create function public.admin_backup_status()
returns jsonb language sql stable security definer set search_path = '' as $$
  select value::jsonb from public.app_settings where key = 'backup_status' and public.is_admin();
$$;
-- Fridays 03:40 in Bangladesh (Thursday 21:40 UTC).
select cron.schedule('weekly-backup', '40 21 * * 4', $c$
  select net.http_post(
    url     := 'https://lzuakjrwqoncskxreuft.supabase.co/functions/v1/backup',
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'x-cron-secret', (select value from public.app_settings where key = 'cron_secret')),
    body    := '{}'::jsonb, timeout_milliseconds := 140000);
$c$);

-- ---------- Live updates + who may call what ----------
alter publication supabase_realtime add table public.message_reactions, public.poll_votes;

do $$ declare f text; begin
  foreach f in array array['public._backup_tables()', 'public._backup_table(text)', 'public._backup_files()'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  foreach f in array array['public._event_reminders()', 'public.trg_message_poll_gone()'] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
  foreach f in array array['public.react_to_message(bigint, text)', 'public.create_poll(uuid, text, text[], boolean)',
    'public.vote_poll(uuid, integer)', 'public.edit_message(bigint, text)', 'public.can_pin(uuid)', 'public.pin_message(bigint, boolean)',
    'public.set_status(uuid, text)', 'public.save_event(uuid, uuid, text, timestamptz, text, text)', 'public.rsvp_event(uuid, text)',
    'public.delete_event(uuid)', 'public.get_memories(uuid)', 'public.admin_push_status()', 'public.admin_backup_status()'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
