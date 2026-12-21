-- 013: Game Points (replace the 1200 rating) + knockout tournaments.
--
-- Points per finished game that counts (not casual, not aborted / cancelled):
--   everyone who played: +10
--   chess:    win +50, loss -50, draw 0
--   checkers: win +25, loss -25, draw 0
--   impostor (3+ players): each winner +25 x number of players, each loser -25
-- Points start at 0 and can go below 0. Master "Game Points" = the sum over all games.

-- ---------- Points instead of ratings ----------
drop function if exists public.game_leaderboard(text, uuid);
drop table if exists public.game_ratings;

create table public.game_points (
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind    text not null check (kind in ('chess', 'checkers', 'impostor')),
  points  integer not null default 0,
  games   integer not null default 0,
  wins    integer not null default 0,
  losses  integer not null default 0,
  draws   integer not null default 0,
  primary key (user_id, kind)
);
alter table public.game_points enable row level security;
create policy "points of people I share a room with" on public.game_points for select to authenticated
  using (user_id = auth.uid() or public.shares_room(user_id));
revoke all on public.game_points from anon, authenticated;
grant select on public.game_points to authenticated;

alter table public.game_players drop column rating_before, drop column rating_after;
alter table public.game_players add column points integer;   -- points this game gave / took (null = didn't count)

-- ---------- Tournaments (knockout) ----------
create table public.tournaments (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid not null references public.rooms(id) on delete cascade,
  kind          text not null check (kind in ('chess', 'checkers')),
  name          text not null check (char_length(trim(name)) between 1 and 40),
  created_by    uuid references public.profiles(id) on delete set null,
  status        text not null default 'open' check (status in ('open', 'running', 'finished', 'cancelled')),
  clock_ms      integer check (clock_ms between 60000 and 7200000),   -- null = no clock
  increment_ms  integer not null default 0 check (increment_ms between 0 and 60000),
  max_players   integer not null default 16 check (max_players between 3 and 32),
  round         integer not null default 0,
  winner_id     uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  started_at    timestamptz,
  finished_at   timestamptz
);
create index tournaments_room on public.tournaments (room_id, created_at desc);

create table public.tournament_players (
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  joined_at     timestamptz not null default now(),
  out_round     integer,                         -- round they were knocked out in (null = still in)
  primary key (tournament_id, user_id)
);
create index tournament_players_user on public.tournament_players (user_id);

create table public.tournament_matches (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments(id) on delete cascade,
  round         integer not null,
  slot          integer not null,
  p1            uuid references public.profiles(id) on delete set null,
  p2            uuid references public.profiles(id) on delete set null,   -- null = free pass (bye)
  game_id       uuid,
  winner_id     uuid references public.profiles(id) on delete set null,
  games_played  integer not null default 0,
  decided_by    text,                            -- 'game' | 'bye' | 'host' | 'draws'
  unique (tournament_id, round, slot)
);

alter table public.games add column tournament_id uuid references public.tournaments(id) on delete set null;
alter table public.tournament_matches add constraint tournament_matches_game
  foreign key (game_id) references public.games(id) on delete set null;

alter table public.tournaments        enable row level security;
alter table public.tournament_players enable row level security;
alter table public.tournament_matches enable row level security;
create policy "tournaments in my rooms" on public.tournaments for select to authenticated
  using (public.in_room(room_id));
create policy "players of tournaments in my rooms" on public.tournament_players for select to authenticated
  using (exists (select 1 from public.tournaments t where t.id = tournament_id and public.in_room(t.room_id)));
create policy "matches of tournaments in my rooms" on public.tournament_matches for select to authenticated
  using (exists (select 1 from public.tournaments t where t.id = tournament_id and public.in_room(t.room_id)));
revoke all on public.tournaments, public.tournament_players, public.tournament_matches from anon, authenticated;
grant select on public.tournaments, public.tournament_players, public.tournament_matches to authenticated;

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('post_like', 'post_comment', 'reel_like', 'reel_comment', 'reel_share',
                  'group_add', 'story_view', 'birthday', 'mention', 'follow', 'new_post', 'new_reel',
                  'game_invite', 'game_turn', 'tournament_match'));

-- ---------- Finishing a game: points + tournament progress ----------
create or replace function public._finish_game(p_game uuid, p_result text, p_winner uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  g public.games; p record; n integer; imp uuid; won boolean; lost boolean; d integer; base integer;
begin
  update public.games set status = 'finished', result = p_result, winner_id = p_winner, end_reason = p_reason,
         finished_at = now(), updated_at = now(), draw_offer_by = null
  where id = p_game and status = 'active' returning * into g;
  if not found then return; end if;
  if g.game_room_id is not null then
    update public.game_rooms set last_active_at = now() where id = g.game_room_id;
  end if;
  if g.rated then
    select count(*) into n from public.game_players where game_id = g.id;
    if g.kind = 'impostor' then select impostor_id into imp from public.impostor_answers where game_id = g.id; end if;
    base := case g.kind when 'chess' then 50 else 25 end;
    for p in select user_id, seat from public.game_players where game_id = g.id loop
      if g.kind = 'impostor' then
        won  := (p_result = 'group' and p.user_id is distinct from imp) or (p_result = 'impostor' and p.user_id = imp);
        lost := not won;
        d := 10 + case when won then 25 * n else -25 end;
      else
        won  := (p_result = '1-0' and p.seat = 0) or (p_result = '0-1' and p.seat = 1);
        lost := (p_result = '1-0' and p.seat = 1) or (p_result = '0-1' and p.seat = 0);
        d := 10 + case when won then base when lost then -base else 0 end;
      end if;
      insert into public.game_points as gp (user_id, kind, points, games, wins, losses, draws)
      values (p.user_id, g.kind, d, 1, won::int, lost::int, (not won and not lost)::int)
      on conflict (user_id, kind) do update set points = gp.points + excluded.points, games = gp.games + 1,
        wins = gp.wins + excluded.wins, losses = gp.losses + excluded.losses, draws = gp.draws + excluded.draws;
      update public.game_players set points = d where game_id = g.id and user_id = p.user_id;
    end loop;
  end if;
  if g.tournament_id is not null then perform public._tournament_game_done(g.id); end if;
end $$;

-- Aborting isn't allowed in tournaments (the bracket would get stuck); the host can decide a match instead.
create or replace function public.game_abort(p_game uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games;
begin
  select * into g from public.games where id = p_game for update;
  if public._my_seat(p_game) is null or g.status <> 'active' or g.kind not in ('chess', 'checkers') then
    raise exception 'Nothing to abort';
  end if;
  if g.tournament_id is not null then raise exception 'Tournament games can''t be aborted — resign instead'; end if;
  if g.ply >= 2 then raise exception 'Too late to abort — resign instead'; end if;
  update public.games set status = 'cancelled', end_reason = 'aborted', finished_at = now(), updated_at = now()
  where id = p_game;
end $$;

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
  where status = 'active' and kind <> 'impostor' and ply < 2 and clock_ms is not null and tournament_id is null
    and turn_started_at < now() - interval '1 hour';
  update public.games set status = 'cancelled', updated_at = now()
  where status = 'invited' and created_at < now() - interval '7 days';
  update public.games set status = 'cancelled', updated_at = now()
  where status = 'active' and kind = 'impostor' and updated_at < now() - interval '1 day';
  delete from public.game_rooms where last_active_at < now() - interval '3 days';
end $$;

-- ---------- Game rooms: host can start a casual game ----------
drop function if exists public.game_room_start(uuid, text, uuid[], integer, integer, text);
create or replace function public.game_room_start(p_gr uuid, p_kind text, p_players uuid[],
  p_clock_ms integer default null, p_increment_ms integer default 0, p_category text default null,
  p_rated boolean default true)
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
                              state, turn_started_at, rated)
    values (gr.room_id, p_gr, p_kind, 'active', auth.uid(), p_clock_ms, coalesce(p_increment_ms, 0),
            case when p_clock_ms is null then null else array[p_clock_ms, p_clock_ms] end,
            public._game_start_state(p_kind), now(), coalesce(p_rated, true))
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
    values (gr.room_id, p_gr, 'impostor', 'active', auth.uid(), coalesce(p_rated, true),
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

-- ---------- Leaderboards ('master' = all games added up) ----------
create or replace function public.game_leaderboard(p_kind text, p_room uuid default null)
returns table (id uuid, username text, display_name text, avatar_path text, points integer,
               games integer, wins integer, losses integer, draws integer)
language sql stable security definer set search_path = '' as $$
  select p.id, p.username, p.display_name, p.avatar_path, sum(gp.points)::int, sum(gp.games)::int,
         sum(gp.wins)::int, sum(gp.losses)::int, sum(gp.draws)::int
  from public.game_points gp
  join public.room_members rm on rm.user_id = gp.user_id and rm.room_id = coalesce(p_room, public.main_room())
  join public.profiles p on p.id = gp.user_id
  where (p_kind = 'master' or gp.kind = p_kind) and public.is_member() and public.in_room(coalesce(p_room, public.main_room()))
  group by p.id, p.username, p.display_name, p.avatar_path
  having sum(gp.games) > 0
  order by sum(gp.points) desc, sum(gp.wins) desc
  limit 100;
$$;

-- ---------- Tournament engine ----------
create or replace function public._tournament_new_game(p_match uuid, p_first uuid, p_second uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.tournaments; gid uuid;
begin
  select t2.* into t from public.tournaments t2 join public.tournament_matches m on m.tournament_id = t2.id where m.id = p_match;
  insert into public.games (room_id, kind, status, created_by, clock_ms, increment_ms, clocks, state,
                            turn_started_at, rated, tournament_id)
  values (t.room_id, t.kind, 'active', t.created_by, t.clock_ms, t.increment_ms,
          case when t.clock_ms is null then null else array[t.clock_ms, t.clock_ms] end,
          public._game_start_state(t.kind), now(), true, t.id)
  returning id into gid;
  insert into public.game_players (game_id, user_id, seat) values (gid, p_first, 0), (gid, p_second, 1);
  update public.tournament_matches set game_id = gid, games_played = games_played + 1 where id = p_match;
  perform public._notify_game(p_first, p_second, 'tournament_match', gid, t.name);
  perform public._notify_game(p_second, p_first, 'tournament_match', gid, t.name);
  return gid;
end $$;

-- Pair up players for a round (in order; an odd one out gets a free pass). One left = champion.
create or replace function public._tournament_make_round(p_t uuid, p_round integer, p_players uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare n integer := coalesce(array_length(p_players, 1), 0); i integer; a uuid; b uuid; mid uuid;
begin
  if n <= 1 then
    update public.tournaments set status = 'finished', winner_id = p_players[1], finished_at = now() where id = p_t;
    return;
  end if;
  update public.tournaments set round = p_round where id = p_t;
  for i in 0 .. ((n + 1) / 2) - 1 loop
    a := p_players[2 * i + 1];
    b := p_players[2 * i + 2];
    insert into public.tournament_matches (tournament_id, round, slot, p1, p2, winner_id, decided_by)
    values (p_t, p_round, i, a, b, case when b is null then a end, case when b is null then 'bye' end)
    returning id into mid;
    if b is not null then
      if random() < 0.5 then perform public._tournament_new_game(mid, a, b);
      else perform public._tournament_new_game(mid, b, a); end if;
    end if;
  end loop;
  perform public._tournament_check_round(p_t, p_round);
end $$;

create or replace function public._tournament_check_round(p_t uuid, p_round integer)
returns void language plpgsql security definer set search_path = '' as $$
declare winners uuid[]; byes integer;
begin
  if exists (select 1 from public.tournament_matches where tournament_id = p_t and round = p_round and winner_id is null) then
    return;
  end if;
  if exists (select 1 from public.tournament_matches where tournament_id = p_t and round = p_round + 1) then return; end if;
  -- Whoever got a free pass this round plays first next round, so the same person doesn't get two passes in a row.
  select array_agg(winner_id order by (decided_by = 'bye') desc, slot) into winners
  from public.tournament_matches where tournament_id = p_t and round = p_round;
  perform public._tournament_make_round(p_t, p_round + 1, winners);
end $$;

create or replace function public._tournament_decide(p_match uuid, p_winner uuid, p_how text)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.tournament_matches; loser uuid;
begin
  update public.tournament_matches set winner_id = p_winner, decided_by = p_how
  where id = p_match and winner_id is null returning * into m;
  if not found then return; end if;
  loser := case when m.p1 = p_winner then m.p2 else m.p1 end;
  update public.tournament_players set out_round = m.round where tournament_id = m.tournament_id and user_id = loser;
  perform public._tournament_check_round(m.tournament_id, m.round);
end $$;

create or replace function public._tournament_game_done(p_game uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare g public.games; m public.tournament_matches; s0 uuid; s1 uuid;
begin
  select * into g from public.games where id = p_game;
  perform 1 from public.tournaments where id = g.tournament_id and status = 'running' for update;  -- one at a time
  if not found then return; end if;
  select * into m from public.tournament_matches where game_id = p_game and winner_id is null;
  if not found then return; end if;
  if g.result = '1/2' then
    select user_id into s0 from public.game_players where game_id = p_game and seat = 0;
    select user_id into s1 from public.game_players where game_id = p_game and seat = 1;
    if m.games_played >= 4 then   -- 4 draws in a row: a coin flip decides
      perform public._tournament_decide(m.id, case when random() < 0.5 then s0 else s1 end, 'draws');
    else
      perform public._tournament_new_game(m.id, s1, s0);   -- replay with colours swapped
    end if;
  else
    perform public._tournament_decide(m.id, g.winner_id, 'game');
  end if;
end $$;

-- ---------- Tournament RPCs ----------
create or replace function public.create_tournament(p_name text, p_kind text, p_clock_ms integer default null,
  p_increment_ms integer default 0, p_max integer default 16, p_room uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r uuid := coalesce(p_room, public.main_room()); tid uuid;
begin
  if p_kind not in ('chess', 'checkers') then raise exception 'Tournaments are for chess or checkers'; end if;
  if not public.is_member() or not public.in_room(r) then raise exception 'Not a member of this room'; end if;
  if (select count(*) from public.tournaments where created_by = auth.uid() and status in ('open', 'running')) >= 3 then
    raise exception 'You already run 3 tournaments — finish one first';
  end if;
  insert into public.tournaments (room_id, kind, name, created_by, clock_ms, increment_ms, max_players)
  values (r, p_kind, trim(p_name), auth.uid(), p_clock_ms, coalesce(p_increment_ms, 0), coalesce(p_max, 16))
  returning id into tid;
  insert into public.tournament_players (tournament_id, user_id) values (tid, auth.uid());
  return tid;
end $$;

create or replace function public.join_tournament(p_t uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or not public.in_room(t.room_id) then raise exception 'Tournament not found'; end if;
  if not exists (select 1 from public.room_members where room_id = t.room_id and user_id = auth.uid()) then
    raise exception 'Not a member of this room';
  end if;
  if t.status <> 'open' then raise exception 'This tournament has already started'; end if;
  if (select count(*) from public.tournament_players where tournament_id = p_t) >= t.max_players then
    raise exception 'The tournament is full';
  end if;
  insert into public.tournament_players (tournament_id, user_id) values (p_t, auth.uid()) on conflict do nothing;
end $$;

create or replace function public.leave_tournament(p_t uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or t.status <> 'open' then raise exception 'You can only leave before it starts'; end if;
  if t.created_by = auth.uid() then raise exception 'You made it — cancel it instead'; end if;
  delete from public.tournament_players where tournament_id = p_t and user_id = auth.uid();
end $$;

create or replace function public.start_tournament(p_t uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments; ps uuid[];
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found or t.created_by is distinct from auth.uid() then raise exception 'Only the organiser can start it'; end if;
  if t.status <> 'open' then raise exception 'Already started'; end if;
  select array_agg(user_id order by random()) into ps from public.tournament_players where tournament_id = p_t;
  if coalesce(array_length(ps, 1), 0) < 3 then raise exception 'A tournament needs at least 3 players'; end if;
  update public.tournaments set status = 'running', started_at = now() where id = p_t;
  perform public._tournament_make_round(p_t, 1, ps);
end $$;

-- Organiser (or room admin) cancels; running games stop and count for nothing.
create or replace function public.cancel_tournament(p_t uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tournaments;
begin
  select * into t from public.tournaments where id = p_t for update;
  if not found then raise exception 'Tournament not found'; end if;
  if t.created_by is distinct from auth.uid() and not public.is_room_admin(t.room_id) then
    raise exception 'Only the organiser can cancel it';
  end if;
  if t.status not in ('open', 'running') then raise exception 'It''s already over'; end if;
  update public.tournaments set status = 'cancelled', finished_at = now() where id = p_t;
  update public.games set status = 'cancelled', end_reason = 'tournament cancelled', finished_at = now(), updated_at = now()
  where tournament_id = p_t and status = 'active';
end $$;

-- Organiser decides a stuck match (someone never shows up). Its running game stops without points.
create or replace function public.tournament_decide(p_match uuid, p_winner uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.tournament_matches; t public.tournaments;
begin
  select * into m from public.tournament_matches where id = p_match;
  if not found then raise exception 'Match not found'; end if;
  select * into t from public.tournaments where id = m.tournament_id for update;
  if t.created_by is distinct from auth.uid() then raise exception 'Only the organiser can decide a match'; end if;
  if t.status <> 'running' or m.winner_id is not null then raise exception 'This match is already decided'; end if;
  if p_winner is null or p_winner not in (m.p1, m.p2) then raise exception 'Pick one of the two players'; end if;
  update public.games set status = 'cancelled', end_reason = 'decided by organiser', finished_at = now(), updated_at = now()
  where id = m.game_id and status = 'active';
  perform public._tournament_decide(p_match, p_winner, 'host');
end $$;

alter publication supabase_realtime add table public.tournaments;
alter publication supabase_realtime add table public.tournament_matches;
alter publication supabase_realtime add table public.tournament_players;

-- ---------- Rights ----------
do $$
declare f text;
begin
  foreach f in array array[
    'public.game_room_start(uuid, text, uuid[], integer, integer, text, boolean)', 'public.game_leaderboard(text, uuid)',
    'public.game_abort(uuid)',
    'public.create_tournament(text, text, integer, integer, integer, uuid)', 'public.join_tournament(uuid)',
    'public.leave_tournament(uuid)', 'public.start_tournament(uuid)', 'public.cancel_tournament(uuid)',
    'public.tournament_decide(uuid, uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array[
    'public._finish_game(uuid, text, uuid, text)', 'public._games_housekeeping()',
    'public._tournament_new_game(uuid, uuid, uuid)', 'public._tournament_make_round(uuid, integer, uuid[])',
    'public._tournament_check_round(uuid, integer)', 'public._tournament_decide(uuid, uuid, text)',
    'public._tournament_game_done(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
  end loop;
end $$;

-- ---------- Games already finished before this change count too ----------
do $$
declare g record; p record; n integer; imp uuid; won boolean; lost boolean; d integer; base integer;
begin
  for g in select * from public.games where status = 'finished' and rated loop
    select count(*) into n from public.game_players where game_id = g.id;
    imp := null;
    if g.kind = 'impostor' then select impostor_id into imp from public.impostor_answers where game_id = g.id; end if;
    base := case g.kind when 'chess' then 50 else 25 end;
    for p in select user_id, seat from public.game_players where game_id = g.id loop
      if g.kind = 'impostor' then
        won  := (g.result = 'group' and p.user_id is distinct from imp) or (g.result = 'impostor' and p.user_id = imp);
        lost := not won;
        d := 10 + case when won then 25 * n else -25 end;
      else
        won  := (g.result = '1-0' and p.seat = 0) or (g.result = '0-1' and p.seat = 1);
        lost := (g.result = '1-0' and p.seat = 1) or (g.result = '0-1' and p.seat = 0);
        d := 10 + case when won then base when lost then -base else 0 end;
      end if;
      insert into public.game_points as gp (user_id, kind, points, games, wins, losses, draws)
      values (p.user_id, g.kind, d, 1, won::int, lost::int, (not won and not lost)::int)
      on conflict (user_id, kind) do update set points = gp.points + excluded.points, games = gp.games + 1,
        wins = gp.wins + excluded.wins, losses = gp.losses + excluded.losses, draws = gp.draws + excluded.draws;
      update public.game_players set points = d where game_id = g.id and user_id = p.user_id;
    end loop;
  end loop;
end $$;
