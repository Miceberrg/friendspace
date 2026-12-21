-- Migration 012: Games — chess, checkers (1-on-1 challenges, live with a clock or slow without one)
-- and Impostor (secret-word party game) inside game rooms. Game rooms have their own chat + call
-- (a conversation of kind 'game'), and a call can open a game room for everyone in it.
--
-- Who changes what:
--   * Chess/checkers MOVES go through the Edge Function "games" (it checks the move is legal).
--   * Everything else (challenges, resign, draws, rooms, impostor) goes through the RPCs below.
--   * Clients can only READ games; there are no client insert/update/delete rights.

-- ---------- Game room chats are conversations of kind 'game' (hidden from the Chats list) ----------
alter table public.conversations drop constraint conversations_kind_check;
alter table public.conversations add constraint conversations_kind_check
  check (kind in ('everyone', 'group', 'dm', 'game'));

-- ---------- Tables ----------
create table public.game_rooms (
  id                     uuid primary key default gen_random_uuid(),
  room_id                uuid not null references public.rooms(id) on delete cascade,
  name                   text not null check (char_length(trim(name)) between 1 and 40),
  host_id                uuid references public.profiles(id) on delete set null,
  conversation_id        uuid not null references public.conversations(id) on delete cascade,
  source_conversation_id uuid references public.conversations(id) on delete set null,
  current_game_id        uuid,
  created_at             timestamptz not null default now(),
  last_active_at         timestamptz not null default now()
);
create index game_rooms_room on public.game_rooms (room_id, last_active_at desc);
create index game_rooms_source on public.game_rooms (source_conversation_id);

create table public.games (
  id             uuid primary key default gen_random_uuid(),
  room_id        uuid not null references public.rooms(id) on delete cascade,
  game_room_id   uuid references public.game_rooms(id) on delete set null,
  kind           text not null check (kind in ('chess', 'checkers', 'impostor')),
  status         text not null default 'invited'
                 check (status in ('invited', 'active', 'finished', 'declined', 'cancelled')),
  created_by     uuid references public.profiles(id) on delete set null,
  clock_ms       integer check (clock_ms between 60000 and 7200000),      -- null = no clock (slow game)
  increment_ms   integer not null default 0 check (increment_ms between 0 and 60000),
  clocks         integer[],                                                -- time left per seat (ms)
  turn           smallint not null default 0,                              -- seat to move (chess/checkers)
  turn_started_at timestamptz,
  ply            integer not null default 0,                               -- moves made so far
  state          jsonb not null default '{}'::jsonb,                       -- public board / round state
  draw_offer_by  uuid references public.profiles(id) on delete set null,
  rated          boolean not null default true,
  result         text,                -- '1-0' (seat 0 won), '0-1', '1/2', or impostor: 'group' | 'impostor'
  winner_id      uuid references public.profiles(id) on delete set null,
  end_reason     text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  finished_at    timestamptz
);
create index games_room on public.games (room_id, created_at desc);
alter table public.game_rooms add constraint game_rooms_current_game
  foreign key (current_game_id) references public.games(id) on delete set null;

create table public.game_players (
  game_id       uuid not null references public.games(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  seat          smallint not null,
  rating_before integer,
  rating_after  integer,
  primary key (game_id, user_id),
  unique (game_id, seat)
);
create index game_players_user on public.game_players (user_id);

-- What each Impostor player secretly sees (the word, or "you are the impostor").
create table public.game_secrets (
  game_id uuid not null references public.games(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  data    jsonb not null,
  primary key (game_id, user_id)
);
-- The answer + votes, never readable by clients while the game runs.
create table public.impostor_answers (
  game_id     uuid primary key references public.games(id) on delete cascade,
  word        text not null,
  impostor_id uuid references public.profiles(id) on delete cascade
);
create table public.game_votes (
  game_id uuid not null references public.games(id) on delete cascade,
  voter   uuid not null references public.profiles(id) on delete cascade,
  target  uuid not null references public.profiles(id) on delete cascade,
  primary key (game_id, voter)
);
create table public.game_ratings (
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind    text not null check (kind in ('chess', 'checkers')),
  rating  integer not null default 1200,
  games   integer not null default 0,
  wins    integer not null default 0,
  losses  integer not null default 0,
  draws   integer not null default 0,
  primary key (user_id, kind)
);
create table public.impostor_words (
  category text not null,
  word     text not null,
  primary key (category, word)
);

-- A chat message can announce a game room ("tap to join").
alter table public.messages add column game_room_id uuid references public.game_rooms(id) on delete set null;

-- ---------- Visibility helpers ----------
create or replace function public._is_game_player(p_game uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.game_players where game_id = p_game and user_id = auth.uid());
$$;
create or replace function public._can_see_game(p_game uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.games g where g.id = p_game
                 and (public.in_room(g.room_id) or public._is_game_player(g.id)));
$$;
create or replace function public._in_game_room(p_gr uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.game_rooms gr join public.conversation_members cm
                   on cm.conversation_id = gr.conversation_id
                 where gr.id = p_gr and cm.user_id = auth.uid());
$$;

alter table public.game_rooms       enable row level security;
alter table public.games            enable row level security;
alter table public.game_players     enable row level security;
alter table public.game_secrets     enable row level security;
alter table public.impostor_answers enable row level security;
alter table public.game_votes       enable row level security;
alter table public.game_ratings     enable row level security;
alter table public.impostor_words   enable row level security;

create policy "game rooms in my rooms" on public.game_rooms for select to authenticated
  using (public.is_member() and public.in_room(room_id));
create policy "games in my rooms or mine" on public.games for select to authenticated
  using (public.is_member() and (public.in_room(room_id) or public._is_game_player(id)));
create policy "players of games I can see" on public.game_players for select to authenticated
  using (public._can_see_game(game_id));
create policy "my own secret" on public.game_secrets for select to authenticated
  using (user_id = auth.uid());
create policy "my own vote" on public.game_votes for select to authenticated
  using (voter = auth.uid());
create policy "ratings of people I share a room with" on public.game_ratings for select to authenticated
  using (user_id = auth.uid() or public.shares_room(user_id));
-- impostor_answers / impostor_words: no policies = no client access.

revoke all on public.game_rooms, public.games, public.game_players, public.game_secrets,
  public.impostor_answers, public.game_votes, public.game_ratings, public.impostor_words from anon, authenticated;
grant select on public.game_rooms, public.games, public.game_players, public.game_secrets,
  public.game_votes, public.game_ratings to authenticated;

-- ---------- Notifications: game invites and "your move" ----------
alter table public.notifications add column game_id uuid references public.games(id) on delete cascade;
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('post_like', 'post_comment', 'reel_like', 'reel_comment', 'reel_share',
                  'group_add', 'story_view', 'birthday', 'mention', 'follow', 'new_post', 'new_reel',
                  'game_invite', 'game_turn'));

create or replace function public._notify_game(p_user uuid, p_actor uuid, p_kind text, p_game uuid, p_snippet text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_user is null or p_user = p_actor then return; end if;
  delete from public.notifications where user_id = p_user and game_id = p_game and kind = p_kind;
  insert into public.notifications (user_id, actor_id, kind, game_id, snippet)
  values (p_user, p_actor, p_kind, p_game, left(p_snippet, 120));
end $$;

-- ---------- Chats list: game room chats stay out of it ----------
create or replace function public.my_conversations(p_room uuid default null)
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
    and c.kind <> 'game'
    and not (c.kind = 'dm' and lm.sender_id is null and c.created_by <> auth.uid())
  order by (c.kind = 'everyone') desc, c.last_message_at desc;
$$;

create or replace function public.server_now()
returns timestamptz language sql stable as $$ select now(); $$;

-- ---------- Starting positions ----------
create or replace function public._game_start_state(p_kind text)
returns jsonb language sql immutable as $$
  select case p_kind
    when 'chess' then jsonb_build_object('fen', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'moves', '[]'::jsonb)
    -- 32 dark squares, top to bottom. b = black man (moves first, downwards), w = white man.
    when 'checkers' then jsonb_build_object('board', 'bbbbbbbbbbbb........wwwwwwwwwwww', 'moves', '[]'::jsonb, 'quiet', 0)
    else '{}'::jsonb end;
$$;

-- ---------- Finishing a game (+ ratings) ----------
create or replace function public._finish_game(p_game uuid, p_result text, p_winner uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.games;
  a uuid; b uuid; ra integer; rb integer; ea float8; sa float8; na integer; nb integer;
begin
  update public.games set status = 'finished', result = p_result, winner_id = p_winner, end_reason = p_reason,
         finished_at = now(), updated_at = now(), draw_offer_by = null
  where id = p_game and status = 'active' returning * into g;
  if not found then return; end if;
  if g.game_room_id is not null then
    update public.game_rooms set last_active_at = now() where id = g.game_room_id;
  end if;
  if g.kind in ('chess', 'checkers') and g.rated then
    select user_id into a from public.game_players where game_id = g.id and seat = 0;
    select user_id into b from public.game_players where game_id = g.id and seat = 1;
    if a is null or b is null then return; end if;
    insert into public.game_ratings (user_id, kind) values (a, g.kind), (b, g.kind) on conflict do nothing;
    select rating into ra from public.game_ratings where user_id = a and kind = g.kind;
    select rating into rb from public.game_ratings where user_id = b and kind = g.kind;
    ea := 1 / (1 + power(10, (rb - ra) / 400.0));
    sa := case p_result when '1-0' then 1 when '0-1' then 0 else 0.5 end;
    na := round(ra + 32 * (sa - ea));
    nb := round(rb + 32 * ((1 - sa) - (1 - ea)));
    update public.game_ratings set rating = greatest(100, na), games = games + 1,
      wins = wins + (sa = 1)::int, losses = losses + (sa = 0)::int, draws = draws + (sa = 0.5)::int
    where user_id = a and kind = g.kind;
    update public.game_ratings set rating = greatest(100, nb), games = games + 1,
      wins = wins + (sa = 0)::int, losses = losses + (sa = 1)::int, draws = draws + (sa = 0.5)::int
    where user_id = b and kind = g.kind;
    update public.game_players set rating_before = ra, rating_after = greatest(100, na) where game_id = g.id and user_id = a;
    update public.game_players set rating_before = rb, rating_after = greatest(100, nb) where game_id = g.id and user_id = b;
  end if;
end $$;

-- ---------- 1-on-1 challenges (chess / checkers) ----------
create or replace function public.create_challenge(p_kind text, p_opponent uuid, p_clock_ms integer,
  p_increment_ms integer, p_color text default 'random', p_room uuid default null, p_rated boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me uuid := auth.uid();
  r  uuid := coalesce(p_room, public.main_room());
  gid uuid;
  first_me boolean;
begin
  if p_kind not in ('chess', 'checkers') then raise exception 'Pick chess or checkers'; end if;
  if not public.is_member() or not public.in_room(r) then raise exception 'Not a member of this room'; end if;
  if p_opponent is null or p_opponent = me
     or not exists (select 1 from public.room_members where room_id = r and user_id = p_opponent) then
    raise exception 'Pick someone in this room';
  end if;
  if (select count(*) from public.games g join public.game_players gp on gp.game_id = g.id
      where gp.user_id = me and g.status = 'invited' and g.created_by = me) >= 20 then
    raise exception 'Too many open challenges';
  end if;
  first_me := case p_color when 'first' then true when 'white' then true when 'second' then false
                           when 'black' then false else random() < 0.5 end;
  insert into public.games (room_id, kind, status, created_by, clock_ms, increment_ms, clocks, state, rated)
  values (r, p_kind, 'invited', me, p_clock_ms, coalesce(p_increment_ms, 0),
          case when p_clock_ms is null then null else array[p_clock_ms, p_clock_ms] end,
          public._game_start_state(p_kind), coalesce(p_rated, true))
  returning id into gid;
  insert into public.game_players (game_id, user_id, seat) values
    (gid, me, case when first_me then 0 else 1 end), (gid, p_opponent, case when first_me then 1 else 0 end);
  perform public._notify_game(p_opponent, me, 'game_invite', gid, p_kind);
  return gid;
end $$;

create or replace function public.respond_challenge(p_game uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.status <> 'invited' then raise exception 'This challenge is no longer open'; end if;
  if g.created_by = auth.uid() then
    if p_accept then raise exception 'Wait for the other player'; end if;
    update public.games set status = 'cancelled', updated_at = now() where id = p_game;
  elsif public._is_game_player(p_game) then
    update public.games set status = case when p_accept then 'active' else 'declined' end,
      turn_started_at = case when p_accept then now() end, updated_at = now()
    where id = p_game;
  else
    raise exception 'Not your challenge';
  end if;
  delete from public.notifications where game_id = p_game and kind = 'game_invite';
end $$;

create or replace function public._my_seat(p_game uuid)
returns smallint language sql stable security definer set search_path = '' as $$
  select seat from public.game_players where game_id = p_game and user_id = auth.uid();
$$;

create or replace function public.game_resign(p_game uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games; s smallint := public._my_seat(p_game); other uuid;
begin
  select * into g from public.games where id = p_game;
  if s is null or g.status <> 'active' or g.kind not in ('chess', 'checkers') then raise exception 'Nothing to resign'; end if;
  select user_id into other from public.game_players where game_id = p_game and seat = 1 - s;
  perform public._finish_game(p_game, case when s = 0 then '0-1' else '1-0' end, other, 'resign');
end $$;

create or replace function public.game_abort(p_game uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game for update;
  if public._my_seat(p_game) is null or g.status <> 'active' or g.kind not in ('chess', 'checkers') then
    raise exception 'Nothing to abort';
  end if;
  if g.ply >= 2 then raise exception 'Too late to abort — resign instead'; end if;
  update public.games set status = 'cancelled', end_reason = 'aborted', finished_at = now(), updated_at = now()
  where id = p_game;
end $$;

create or replace function public.game_offer_draw(p_game uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game for update;
  if public._my_seat(p_game) is null or g.status <> 'active' or g.kind not in ('chess', 'checkers') then
    raise exception 'No game to offer a draw in';
  end if;
  update public.games set draw_offer_by = auth.uid(), updated_at = now() where id = p_game;
end $$;

create or replace function public.game_answer_draw(p_game uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game for update;
  if public._my_seat(p_game) is null or g.status <> 'active' or g.draw_offer_by is null
     or g.draw_offer_by = auth.uid() then
    raise exception 'No draw offer to answer';
  end if;
  if p_accept then
    perform public._finish_game(p_game, '1/2', null, 'agreement');
  else
    update public.games set draw_offer_by = null, updated_at = now() where id = p_game;
  end if;
end $$;

-- Ends a game whose player to move ran out of time. Anyone who can see it may ask.
create or replace function public.game_check_time(p_game uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare g public.games; loser smallint; winner uuid;
begin
  select * into g from public.games where id = p_game;
  if not found or not public._can_see_game(p_game) then return false; end if;
  if g.status <> 'active' or g.clock_ms is null or g.ply < 2 or g.turn_started_at is null then return false; end if;
  if g.clocks[g.turn + 1] - extract(epoch from (now() - g.turn_started_at)) * 1000 > 0 then return false; end if;
  loser := g.turn;
  select user_id into winner from public.game_players where game_id = p_game and seat = 1 - loser;
  perform public._finish_game(p_game, case when loser = 0 then '0-1' else '1-0' end, winner, 'time');
  return true;
end $$;

-- Hourly: finish timed-out live games nobody claimed, drop stale invites and empty old game rooms.
create or replace function public._games_housekeeping()
returns void language plpgsql security definer set search_path = '' as $$
declare g record; winner uuid;
begin
  for g in select * from public.games where status = 'active' and clock_ms is not null and ply >= 2
             and turn_started_at + make_interval(secs => clocks[turn + 1] / 1000.0) < now() loop
    select user_id into winner from public.game_players where game_id = g.id and seat = 1 - g.turn;
    perform public._finish_game(g.id, case when g.turn = 0 then '0-1' else '1-0' end, winner, 'time');
  end loop;
  update public.games set status = 'cancelled', end_reason = 'aborted', updated_at = now()
  where status = 'active' and kind <> 'impostor' and ply < 2 and clock_ms is not null
    and turn_started_at < now() - interval '1 hour';
  update public.games set status = 'cancelled', updated_at = now()
  where status = 'invited' and created_at < now() - interval '7 days';
  update public.games set status = 'cancelled', updated_at = now()
  where status = 'active' and kind = 'impostor' and updated_at < now() - interval '1 day';
  delete from public.game_rooms where last_active_at < now() - interval '3 days';
end $$;

-- ---------- Game rooms ----------
create or replace function public.create_game_room(p_name text, p_room uuid default null, p_source_conv uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  me  uuid := auth.uid();
  r   uuid := coalesce(p_room, public.main_room());
  cid uuid; gid uuid;
begin
  if not public.is_member() or not public.in_room(r) then raise exception 'Not a member of this room'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 40 then raise exception 'Give the room a name'; end if;
  if p_source_conv is not null then
    if not exists (select 1 from public.conversation_members where conversation_id = p_source_conv and user_id = me) then
      raise exception 'Not in that chat';
    end if;
    select room_id into r from public.conversations where id = p_source_conv;
  end if;
  insert into public.conversations (kind, name, created_by, room_id) values ('game', trim(p_name), me, r) returning id into cid;
  insert into public.conversation_members (conversation_id, user_id, role) values (cid, me, 'admin');
  insert into public.game_rooms (room_id, name, host_id, conversation_id, source_conversation_id)
  values (r, trim(p_name), me, cid, p_source_conv) returning id into gid;
  if p_source_conv is not null then
    insert into public.messages (conversation_id, sender_id, body, game_room_id)
    values (p_source_conv, me, '🎮 Opened a game room — tap to join', gid);
  end if;
  return gid;
end $$;

-- From a call: reuse the call chat's open game room (last 12 h) or make one, and tell everyone.
create or replace function public.game_room_for_chat(p_conv uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare gid uuid; nm text; k text;
begin
  if not exists (select 1 from public.conversation_members where conversation_id = p_conv and user_id = auth.uid()) then
    raise exception 'Not in that chat';
  end if;
  select id into gid from public.game_rooms where source_conversation_id = p_conv
    and last_active_at > now() - interval '12 hours' order by created_at desc limit 1;
  if gid is not null then
    perform public.join_game_room(gid);
    insert into public.messages (conversation_id, sender_id, body, game_room_id)
    values (p_conv, auth.uid(), '🎮 Come to the game room', gid);
    return gid;
  end if;
  select kind, name into k, nm from public.conversations where id = p_conv;
  return public.create_game_room(case when k = 'group' and nm is not null then left(nm, 30) || ' games'
                                      when k = 'everyone' then 'Everyone games' else 'Game room' end,
                                 null, p_conv);
end $$;

create or replace function public.join_game_room(p_gr uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare gr public.game_rooms;
begin
  select * into gr from public.game_rooms where id = p_gr;
  if not found or not public.is_member() or not public.in_room(gr.room_id) then raise exception 'Game room not found'; end if;
  insert into public.conversation_members (conversation_id, user_id) values (gr.conversation_id, auth.uid())
  on conflict do nothing;
  update public.game_rooms set last_active_at = now() where id = p_gr;
end $$;

create or replace function public.leave_game_room(p_gr uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare gr public.game_rooms; nxt uuid;
begin
  select * into gr from public.game_rooms where id = p_gr;
  if not found then return; end if;
  delete from public.conversation_members where conversation_id = gr.conversation_id and user_id = auth.uid();
  select user_id into nxt from public.conversation_members where conversation_id = gr.conversation_id
    order by joined_at limit 1;
  if nxt is null then
    delete from public.game_rooms where id = p_gr;
  elsif gr.host_id = auth.uid() or gr.host_id is null then
    update public.game_rooms set host_id = nxt where id = p_gr;
  end if;
end $$;

create or replace function public.game_room_members(p_gr uuid)
returns table (id uuid, username text, display_name text, avatar_path text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.username, p.display_name, p.avatar_path
  from public.game_rooms gr join public.conversation_members cm on cm.conversation_id = gr.conversation_id
  join public.profiles p on p.id = cm.user_id
  where gr.id = p_gr and public.is_member() and public.in_room(gr.room_id)
  order by cm.joined_at;
$$;

-- Host starts a game in the room. Chess/checkers: exactly 2 players (first = moves first).
-- Impostor: 3–12 players, p_category = a word pack name or null for random.
create or replace function public.game_room_start(p_gr uuid, p_kind text, p_players uuid[],
  p_clock_ms integer default null, p_increment_ms integer default 0, p_category text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  gr public.game_rooms;
  ps uuid[];
  gid uuid; cat text; w text; imp uuid; ord uuid[]; i integer;
begin
  select * into gr from public.game_rooms where id = p_gr for update;
  if not found then raise exception 'Game room not found'; end if;
  if gr.host_id is distinct from auth.uid() then raise exception 'Only the host can start a game'; end if;
  if exists (select 1 from public.games where id = gr.current_game_id and status = 'active') then
    raise exception 'A game is still going';
  end if;
  select array_agg(u order by o) into ps from (
    select distinct on (u) u, o from unnest(p_players) with ordinality x(u, o)
    where exists (select 1 from public.conversation_members cm where cm.conversation_id = gr.conversation_id and cm.user_id = x.u)
    order by u, o) y;
  if p_kind in ('chess', 'checkers') then
    if coalesce(array_length(ps, 1), 0) <> 2 then raise exception 'Pick 2 players from the room'; end if;
    insert into public.games (room_id, game_room_id, kind, status, created_by, clock_ms, increment_ms, clocks,
                              state, turn_started_at)
    values (gr.room_id, p_gr, p_kind, 'active', auth.uid(), p_clock_ms, coalesce(p_increment_ms, 0),
            case when p_clock_ms is null then null else array[p_clock_ms, p_clock_ms] end,
            public._game_start_state(p_kind), now())
    returning id into gid;
    insert into public.game_players (game_id, user_id, seat) values (gid, ps[1], 0), (gid, ps[2], 1);
  elsif p_kind = 'impostor' then
    if coalesce(array_length(ps, 1), 0) not between 3 and 12 then raise exception 'Impostor needs 3 to 12 players'; end if;
    cat := coalesce(nullif(p_category, ''), (select category from public.impostor_words group by category order by random() limit 1));
    select word into w from public.impostor_words where category = cat order by random() limit 1;
    if w is null then raise exception 'Unknown word pack'; end if;
    select array_agg(u order by random()) into ord from unnest(ps) u;
    imp := ord[1 + floor(random() * array_length(ord, 1))::int];
    insert into public.games (room_id, game_room_id, kind, status, created_by, rated, state)
    values (gr.room_id, p_gr, 'impostor', 'active', auth.uid(), false,
            jsonb_build_object('category', cat, 'phase', 'clues', 'round', 1, 'rounds', 2,
                               'order', to_jsonb(ord), 'turn', 0, 'clues', '[]'::jsonb, 'voted', '[]'::jsonb))
    returning id into gid;
    for i in 1 .. array_length(ord, 1) loop
      insert into public.game_players (game_id, user_id, seat) values (gid, ord[i], i - 1);
      insert into public.game_secrets (game_id, user_id, data) values (gid, ord[i],
        case when ord[i] = imp then jsonb_build_object('impostor', true, 'category', cat)
             else jsonb_build_object('impostor', false, 'category', cat, 'word', w) end);
    end loop;
    insert into public.impostor_answers (game_id, word, impostor_id) values (gid, w, imp);
  else
    raise exception 'Unknown game';
  end if;
  update public.game_rooms set current_game_id = gid, last_active_at = now() where id = p_gr;
  return gid;
end $$;

create or replace function public.impostor_categories()
returns table (category text, words integer) language sql stable security definer set search_path = '' as $$
  select category, count(*)::int from public.impostor_words where public.is_member() group by category order by category;
$$;

-- ---------- Impostor turns ----------
create or replace function public._impostor_end(p_game uuid, p_result text, p_reason text, p_extra jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.impostor_answers; votes jsonb;
begin
  select * into a from public.impostor_answers where game_id = p_game;
  select coalesce(jsonb_object_agg(voter, target), '{}'::jsonb) into votes from public.game_votes where game_id = p_game;
  update public.games set state = state || p_extra || jsonb_build_object('phase', 'done', 'word', a.word,
           'impostor', a.impostor_id, 'votes', votes), updated_at = now()
  where id = p_game;
  perform public._finish_game(p_game, p_result, case when p_result = 'impostor' then a.impostor_id end, p_reason);
end $$;

create or replace function public._impostor_tally(p_game uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare top uuid; top_n integer; second_n integer; imp uuid;
begin
  select target, n into top, top_n from (select target, count(*) n from public.game_votes where game_id = p_game
    group by target order by count(*) desc, target limit 1) x;
  select coalesce(max(n), 0) into second_n from (select target, count(*) n from public.game_votes where game_id = p_game
    group by target order by count(*) desc offset 1 limit 1) x;
  select impostor_id into imp from public.impostor_answers where game_id = p_game;
  if top is null or top_n = second_n then
    perform public._impostor_end(p_game, 'impostor', 'tie', jsonb_build_object('accused', null));
  elsif top <> imp then
    perform public._impostor_end(p_game, 'impostor', 'wrong_person', jsonb_build_object('accused', top));
  else
    update public.games set state = state || jsonb_build_object('phase', 'guess', 'accused', top), updated_at = now()
    where id = p_game;
  end if;
end $$;

create or replace function public._impostor_advance(p_game uuid, p_clue text)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games; n integer; t integer; rnd integer;
begin
  select * into g from public.games where id = p_game for update;
  n := jsonb_array_length(g.state->'order');
  t := (g.state->>'turn')::int + 1;
  rnd := (g.state->>'round')::int;
  g.state := jsonb_set(g.state, '{clues}', (g.state->'clues') || jsonb_build_array(jsonb_build_object(
    'u', g.state->'order'->>(t - 1), 't', p_clue, 'r', rnd)));
  if t >= n then
    if rnd < (g.state->>'rounds')::int then
      g.state := g.state || jsonb_build_object('round', rnd + 1, 'turn', 0);
    else
      g.state := g.state || jsonb_build_object('phase', 'vote', 'turn', 0);
    end if;
  else
    g.state := g.state || jsonb_build_object('turn', t);
  end if;
  update public.games set state = g.state, ply = ply + 1, updated_at = now() where id = p_game;
end $$;

create or replace function public.impostor_clue(p_game uuid, p_text text)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games; txt text := trim(coalesce(p_text, ''));
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.kind <> 'impostor' or g.status <> 'active' or g.state->>'phase' <> 'clues' then
    raise exception 'Not time for clues';
  end if;
  if g.state->'order'->>((g.state->>'turn')::int) <> auth.uid()::text then raise exception 'Not your turn'; end if;
  if char_length(txt) not between 1 and 30 then raise exception 'Give a short clue (up to 30 letters)'; end if;
  if exists (select 1 from public.impostor_answers a where a.game_id = p_game
             and position(lower(a.word) in lower(txt)) > 0) then
    raise exception 'You can''t say the secret word!';
  end if;
  perform public._impostor_advance(p_game, txt);
end $$;

create or replace function public.impostor_vote(p_game uuid, p_target uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games; voted jsonb;
begin
  select * into g from public.games where id = p_game for update;
  if not found or g.kind <> 'impostor' or g.status <> 'active' or g.state->>'phase' <> 'vote' then
    raise exception 'Not time to vote';
  end if;
  if public._my_seat(p_game) is null then raise exception 'You are watching this game'; end if;
  if p_target = auth.uid() or not exists (select 1 from public.game_players where game_id = p_game and user_id = p_target) then
    raise exception 'Vote for another player';
  end if;
  insert into public.game_votes (game_id, voter, target) values (p_game, auth.uid(), p_target)
  on conflict (game_id, voter) do update set target = excluded.target;
  select coalesce(jsonb_agg(voter), '[]'::jsonb) into voted from public.game_votes where game_id = p_game;
  update public.games set state = state || jsonb_build_object('voted', voted), updated_at = now() where id = p_game;
  if jsonb_array_length(voted) >= (select count(*) from public.game_players where game_id = p_game) then
    perform public._impostor_tally(p_game);
  end if;
end $$;

create or replace function public.impostor_guess(p_game uuid, p_word text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare g public.games; a public.impostor_answers; ok boolean;
begin
  select * into g from public.games where id = p_game for update;
  select * into a from public.impostor_answers where game_id = p_game;
  if not found or g.status <> 'active' or g.state->>'phase' <> 'guess' then raise exception 'Not time to guess'; end if;
  if a.impostor_id <> auth.uid() then raise exception 'Only the impostor guesses'; end if;
  ok := lower(regexp_replace(trim(coalesce(p_word, '')), '\s+', ' ', 'g')) = lower(a.word);
  perform public._impostor_end(p_game, case when ok then 'impostor' else 'group' end,
    case when ok then 'guessed' else 'caught' end, jsonb_build_object('guess', left(trim(coalesce(p_word, '')), 40)));
  return ok;
end $$;

-- Host can skip a player who's away (clues), or close voting with the votes so far.
create or replace function public.impostor_host_skip(p_game uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game;
  if not found or g.kind <> 'impostor' or g.status <> 'active' then raise exception 'No game'; end if;
  if not exists (select 1 from public.game_rooms where id = g.game_room_id and host_id = auth.uid()) then
    raise exception 'Only the host can skip';
  end if;
  if g.state->>'phase' = 'clues' then perform public._impostor_advance(p_game, '(skipped)');
  elsif g.state->>'phase' = 'vote' then perform public._impostor_tally(p_game);
  elsif g.state->>'phase' = 'guess' then perform public._impostor_end(p_game, 'group', 'caught', '{}'::jsonb);
  end if;
end $$;

create or replace function public.game_room_end_game(p_gr uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare gr public.game_rooms;
begin
  select * into gr from public.game_rooms where id = p_gr;
  if gr.host_id is distinct from auth.uid() then raise exception 'Only the host can end the game'; end if;
  update public.games set status = 'cancelled', end_reason = 'ended by host', finished_at = now(), updated_at = now()
  where id = gr.current_game_id and status = 'active';
end $$;

-- ---------- Leaderboard ----------
create or replace function public.game_leaderboard(p_kind text, p_room uuid default null)
returns table (id uuid, username text, display_name text, avatar_path text, rating integer,
               games integer, wins integer, losses integer, draws integer)
language sql stable security definer set search_path = '' as $$
  select p.id, p.username, p.display_name, p.avatar_path, gr.rating, gr.games, gr.wins, gr.losses, gr.draws
  from public.game_ratings gr
  join public.room_members rm on rm.user_id = gr.user_id and rm.room_id = coalesce(p_room, public.main_room())
  join public.profiles p on p.id = gr.user_id
  where gr.kind = p_kind and gr.games > 0 and public.is_member() and public.in_room(coalesce(p_room, public.main_room()))
  order by gr.rating desc, gr.wins desc
  limit 100;
$$;

-- ---------- Housekeeping trigger: a deleted game room takes its chat with it ----------
create or replace function public.trg_game_room_deleted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.conversations where id = old.conversation_id;
  return null;
end $$;
create trigger game_rooms_delete_chat after delete on public.game_rooms
  for each row execute function public.trg_game_room_deleted();

select cron.schedule('games-housekeeping', '29 * * * *', $$ select public._games_housekeeping(); $$);

-- ---------- Realtime ----------
alter publication supabase_realtime add table public.games;
alter publication supabase_realtime add table public.game_rooms;

-- ---------- Word packs for Impostor ----------
insert into public.impostor_words (category, word)
select c, w from (values
  ('Food', array['Pizza','Burger','Sushi','Pasta','Pancake','Ice cream','Chocolate','Popcorn','Sandwich','Noodles',
                 'Fried chicken','Salad','Soup','Taco','Donut','Cheese','Steak','Dumplings','Omelette','French fries',
                 'Cake','Mango','Watermelon','Honey','Curry']),
  ('Animals', array['Elephant','Tiger','Penguin','Giraffe','Dolphin','Kangaroo','Snake','Owl','Monkey','Crocodile',
                    'Panda','Camel','Shark','Butterfly','Horse','Rabbit','Lion','Parrot','Frog','Octopus',
                    'Bat','Zebra','Cow','Goat','Duck']),
  ('Places', array['Beach','Hospital','School','Airport','Library','Cinema','Gym','Supermarket','Museum','Zoo',
                   'Restaurant','Train station','Mosque','Park','Bank','Hotel','Stadium','Farm','Jungle','Desert',
                   'Mountain','Island','Prison','Space station','Shopping mall']),
  ('Jobs', array['Doctor','Teacher','Pilot','Chef','Police officer','Firefighter','Farmer','Engineer','Nurse','Lawyer',
                 'Artist','Singer','Dentist','Barber','Driver','Photographer','Scientist','Soldier','Tailor','Cricketer',
                 'Shopkeeper','Programmer','Journalist','Mechanic','Actor']),
  ('Sports', array['Cricket','Football','Badminton','Tennis','Basketball','Swimming','Boxing','Chess','Volleyball','Hockey',
                   'Table tennis','Golf','Cycling','Wrestling','Running','Kabaddi','Baseball','Skiing','Surfing','Karate',
                   'Archery','Bowling','Skateboarding','Rugby','Carrom']),
  ('Things', array['Umbrella','Phone','Laptop','Mirror','Pillow','Toothbrush','Clock','Keys','Glasses','Backpack',
                   'Candle','Camera','Guitar','Scissors','Wallet','Bicycle','Television','Fan','Bed','Shoes',
                   'Headphones','Watch','Book','Chair','Refrigerator']),
  ('Bangladesh', array['Biryani','Fuchka','Rickshaw','Cox''s Bazar','Sundarbans','Hilsa','Pohela Boishakh','Shaheed Minar',
                       'Jamdani','Cha','Mishti','Padma Bridge','Launch','CNG','Bhorta','Khichuri','Eid','Pitha',
                       'Lungi','Saree','Royal Bengal Tiger','Sylhet tea garden','Dhakai','Haleem','Kacchi']),
  ('Movies & TV', array['Superhero','Zombie','Cartoon','Wizard','Pirate','Detective','Dinosaur','Robot','Alien','Vampire',
                        'Princess','Spy','Ghost','Dragon','Cowboy','Ninja','Time machine','Monster','Mermaid','Knight',
                        'Clown','Astronaut','Genie','Werewolf','Mummy'])
) v(c, ws), unnest(ws) w;

-- ---------- Rights ----------
do $$
declare f text;
begin
  foreach f in array array[
    'public.my_conversations(uuid)', 'public.server_now()',
    'public.create_challenge(text, uuid, integer, integer, text, uuid, boolean)', 'public.respond_challenge(uuid, boolean)',
    'public.game_resign(uuid)', 'public.game_abort(uuid)', 'public.game_offer_draw(uuid)',
    'public.game_answer_draw(uuid, boolean)', 'public.game_check_time(uuid)',
    'public.create_game_room(text, uuid, uuid)', 'public.game_room_for_chat(uuid)', 'public.join_game_room(uuid)',
    'public.leave_game_room(uuid)', 'public.game_room_members(uuid)',
    'public.game_room_start(uuid, text, uuid[], integer, integer, text)', 'public.impostor_categories()',
    'public.impostor_clue(uuid, text)', 'public.impostor_vote(uuid, uuid)', 'public.impostor_guess(uuid, text)',
    'public.impostor_host_skip(uuid)', 'public.game_room_end_game(uuid)', 'public.game_leaderboard(text, uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'public._finish_game(uuid, text, uuid, text)', 'public._notify_game(uuid, uuid, text, uuid, text)',
    'public._games_housekeeping()', 'public._impostor_end(uuid, text, text, jsonb)', 'public._impostor_tally(uuid)',
    'public._impostor_advance(uuid, text)', 'public.trg_game_room_deleted()', 'public._game_start_state(text)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;
