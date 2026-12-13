-- =====================================================================
-- Friendspace — Phase 2: Everyone chat, groups, DMs
-- One model for all three: a "conversation" with members and messages.
-- =====================================================================

-- ---------- Tables ----------------------------------------------------

create table public.conversations (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('everyone', 'group', 'dm')),
  name            text check (char_length(name) <= 60),     -- groups only
  avatar_path     text,                                       -- groups only (chat-media bucket)
  dm_key          text unique,                                -- dms only: "<smaller id>:<bigger id>"
  created_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
-- Only one Everyone space can ever exist.
create unique index conversations_one_everyone on public.conversations (kind) where kind = 'everyone';

create table public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  role            text not null default 'member' check (role in ('admin', 'member')),
  joined_at       timestamptz not null default now(),
  last_read_at    timestamptz not null default now(),       -- for unread counts
  primary key (conversation_id, user_id)
);
create index conversation_members_user_idx on public.conversation_members (user_id);

create table public.messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id       uuid not null references public.profiles(id) on delete cascade,
  body            text not null default '' check (char_length(body) <= 4000),
  image_path      text,                                       -- chat-media bucket
  reply_to        bigint references public.messages(id) on delete set null,
  created_at      timestamptz not null default now(),
  check (char_length(trim(body)) > 0 or image_path is not null)
);
create index messages_conversation_idx on public.messages (conversation_id, id desc);
create index messages_sender_idx on public.messages (sender_id);

alter table public.conversations        enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages             enable row level security;

-- ---------- Helper functions -------------------------------------------

create or replace function public.is_conv_member(c uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_member() and exists (
    select 1 from public.conversation_members
    where conversation_id = c and user_id = auth.uid()
  );
$$;

create or replace function public.is_group_admin(c uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_member() and exists (
    select 1 from public.conversation_members cm
    join public.conversations cv on cv.id = cm.conversation_id
    where cm.conversation_id = c and cm.user_id = auth.uid()
      and cm.role = 'admin' and cv.kind = 'group'
  );
$$;

-- Files in chat-media live at "<conversation id>/<sender id>/<file>".
create or replace function public.can_access_chat_file(path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_member() and exists (
    select 1 from public.conversation_members
    where conversation_id::text = split_part(path, '/', 1) and user_id = auth.uid()
  );
$$;

-- ---------- Policies ----------------------------------------------------

-- conversations: you only see ones you're in. Group admins can rename / change picture.
create policy "see my conversations" on public.conversations
  for select to authenticated using (public.is_conv_member(id));
create policy "group admins edit group" on public.conversations
  for update to authenticated
  using (public.is_group_admin(id)) with check (public.is_group_admin(id));

revoke all on public.conversations from anon, authenticated;
grant select on public.conversations to authenticated;
grant update (name, avatar_path) on public.conversations to authenticated;

-- members: you see the member list of conversations you're in.
-- Adding/removing happens only through the functions below.
create policy "see members of my conversations" on public.conversation_members
  for select to authenticated using (public.is_conv_member(conversation_id));

revoke all on public.conversation_members from anon, authenticated;
grant select on public.conversation_members to authenticated;

-- messages: read + send only where you're a member; delete only your own.
create policy "read messages in my conversations" on public.messages
  for select to authenticated using (public.is_conv_member(conversation_id));
create policy "send messages in my conversations" on public.messages
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_conv_member(conversation_id)
    and (image_path is null
         or image_path like conversation_id::text || '/' || auth.uid()::text || '/%')
  );
create policy "delete my own messages" on public.messages
  for delete to authenticated using (sender_id = auth.uid());

revoke all on public.messages from anon, authenticated;
grant select, delete on public.messages to authenticated;
grant insert (conversation_id, sender_id, body, image_path, reply_to) on public.messages to authenticated;

-- ---------- Triggers ------------------------------------------------------

-- New message: bump the conversation, and count it as read for the sender.
create or replace function public.on_message_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations set last_message_at = new.created_at where id = new.conversation_id;
  update public.conversation_members set last_read_at = new.created_at
    where conversation_id = new.conversation_id and user_id = new.sender_id;
  return new;
end $$;
create trigger messages_after_insert after insert on public.messages
  for each row execute function public.on_message_insert();

-- The Everyone space, and auto-join it for every new member.
insert into public.conversations (kind, name) values ('everyone', 'Everyone');

create or replace function public.join_everyone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.conversation_members (conversation_id, user_id)
  select id, new.id from public.conversations where kind = 'everyone'
  on conflict do nothing;
  return new;
end $$;
create trigger profiles_join_everyone after insert on public.profiles
  for each row execute function public.join_everyone();

-- Existing members join too.
insert into public.conversation_members (conversation_id, user_id)
select c.id, p.id from public.conversations c cross join public.profiles p
where c.kind = 'everyone'
on conflict do nothing;

-- ---------- Functions the app calls ----------------------------------------

-- Open (or create) the DM between me and another member.
create or replace function public.get_or_create_dm(other uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  key text;
  cid uuid;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  if other = me then raise exception 'You cannot message yourself'; end if;
  if not exists (select 1 from public.profiles where id = other) then
    raise exception 'Member not found';
  end if;

  key := least(me::text, other::text) || ':' || greatest(me::text, other::text);
  select id into cid from public.conversations where dm_key = key;
  if cid is null then
    insert into public.conversations (kind, dm_key, created_by)
    values ('dm', key, me)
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

-- Create a group. The creator is its admin.
create or replace function public.create_group(p_name text, p_members uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  cid uuid;
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  if p_name is null or char_length(trim(p_name)) = 0 or char_length(trim(p_name)) > 60 then
    raise exception 'Group name must be 1–60 characters';
  end if;

  insert into public.conversations (kind, name, created_by)
  values ('group', trim(p_name), me) returning id into cid;

  insert into public.conversation_members (conversation_id, user_id, role) values (cid, me, 'admin');
  insert into public.conversation_members (conversation_id, user_id)
  select cid, p.id from public.profiles p
  where p.id = any (coalesce(p_members, '{}')) and p.id <> me
  on conflict do nothing;
  return cid;
end $$;

-- Group admin adds people.
create or replace function public.add_group_members(c uuid, p_members uuid[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_group_admin(c) then raise exception 'Only the group admin can add people'; end if;
  insert into public.conversation_members (conversation_id, user_id)
  select c, p.id from public.profiles p where p.id = any (coalesce(p_members, '{}'))
  on conflict do nothing;
end $$;

-- Group admin removes someone, or anyone leaves (p_user = themselves).
create or replace function public.remove_group_member(c uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.conversations where id = c and kind = 'group') then
    raise exception 'Not a group';
  end if;
  if not (public.is_group_admin(c) or (p_user = auth.uid() and public.is_conv_member(c))) then
    raise exception 'Only the group admin can remove people';
  end if;

  delete from public.conversation_members where conversation_id = c and user_id = p_user;

  -- Nobody left: delete the group. No admin left: the longest-standing member becomes admin.
  if not exists (select 1 from public.conversation_members where conversation_id = c) then
    delete from public.conversations where id = c;
  elsif not exists (select 1 from public.conversation_members where conversation_id = c and role = 'admin') then
    update public.conversation_members set role = 'admin'
    where conversation_id = c and user_id = (
      select user_id from public.conversation_members where conversation_id = c
      order by joined_at limit 1
    );
  end if;
end $$;

-- Mark a conversation as read up to now.
create or replace function public.mark_read(c uuid)
returns void language sql security definer set search_path = '' as $$
  update public.conversation_members set last_read_at = now()
  where conversation_id = c and user_id = auth.uid();
$$;

-- My inbox: every conversation I'm in, with last message and unread count.
create or replace function public.my_conversations()
returns table (
  id uuid, kind text, name text, avatar_path text,
  other_id uuid, other_username text, other_display_name text, other_avatar_path text,
  last_message_at timestamptz, last_body text, last_has_image boolean, last_sender_id uuid,
  unread int
)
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
    -- hide empty DMs nobody has written in yet (except ones I just opened)
    and not (c.kind = 'dm' and lm.sender_id is null and c.created_by <> auth.uid())
  order by (c.kind = 'everyone') desc, c.last_message_at desc;
$$;

-- ---------- Function permissions ----------------------------------------
revoke execute on function public.is_conv_member(uuid)             from public, anon;
revoke execute on function public.is_group_admin(uuid)             from public, anon;
revoke execute on function public.can_access_chat_file(text)       from public, anon;
revoke execute on function public.get_or_create_dm(uuid)           from public, anon;
revoke execute on function public.create_group(text, uuid[])       from public, anon;
revoke execute on function public.add_group_members(uuid, uuid[])  from public, anon;
revoke execute on function public.remove_group_member(uuid, uuid)  from public, anon;
revoke execute on function public.mark_read(uuid)                  from public, anon;
revoke execute on function public.my_conversations()               from public, anon;
revoke execute on function public.on_message_insert()              from public, anon, authenticated;
revoke execute on function public.join_everyone()                  from public, anon, authenticated;
grant execute on function public.is_conv_member(uuid)             to authenticated;
grant execute on function public.is_group_admin(uuid)             to authenticated;
grant execute on function public.can_access_chat_file(text)       to authenticated;
grant execute on function public.get_or_create_dm(uuid)           to authenticated;
grant execute on function public.create_group(text, uuid[])       to authenticated;
grant execute on function public.add_group_members(uuid, uuid[])  to authenticated;
grant execute on function public.remove_group_member(uuid, uuid)  to authenticated;
grant execute on function public.mark_read(uuid)                  to authenticated;
grant execute on function public.my_conversations()               to authenticated;

-- ---------- Realtime (live updates; still filtered by the rules above) ---
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.conversation_members;

-- ---------- Storage: private "chat-media" bucket --------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('chat-media', 'chat-media', false, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy "chat-media: members of the chat can view"
  on storage.objects for select to authenticated
  using (bucket_id = 'chat-media' and public.can_access_chat_file(name));

create policy "chat-media: upload into own folder of my chats"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'chat-media' and public.can_access_chat_file(name)
              and split_part(name, '/', 2) = auth.uid()::text);

create policy "chat-media: delete own files"
  on storage.objects for delete to authenticated
  using (bucket_id = 'chat-media' and split_part(name, '/', 2) = auth.uid()::text);
