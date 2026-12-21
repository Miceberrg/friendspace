-- 015: Game Points are separate for every room (owner's request).
-- Each room has its own points, per-game points and leaderboards. Existing points are moved to
-- the room each game was played in (rebuilt from game_players.points, which every rated game stored).

alter table public.game_points drop constraint game_points_pkey;
alter table public.game_points add column room_id uuid references public.rooms(id) on delete cascade;
delete from public.game_points;
insert into public.game_points (user_id, room_id, kind, points, games, wins, losses, draws)
select gp.user_id, g.room_id, g.kind, sum(gp.points), count(*),
       count(*) filter (where gp.points > 10), count(*) filter (where gp.points < 10), count(*) filter (where gp.points = 10)
from public.game_players gp
join public.games g on g.id = gp.game_id
where g.status = 'finished' and g.rated and gp.points is not null
group by gp.user_id, g.room_id, g.kind;
alter table public.game_points alter column room_id set not null;
alter table public.game_points add primary key (user_id, room_id, kind);

-- Points are visible to people in that room (and always to yourself).
drop policy "points of people I share a room with" on public.game_points;
create policy "points in my rooms" on public.game_points for select to authenticated
  using (user_id = auth.uid() or public.in_room(room_id));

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
      insert into public.game_points as gp (user_id, room_id, kind, points, games, wins, losses, draws)
      values (p.user_id, g.room_id, g.kind, d, 1, won::int, lost::int, (not won and not lost)::int)
      on conflict (user_id, room_id, kind) do update set points = gp.points + excluded.points, games = gp.games + 1,
        wins = gp.wins + excluded.wins, losses = gp.losses + excluded.losses, draws = gp.draws + excluded.draws;
      update public.game_players set points = d where game_id = g.id and user_id = p.user_id;
    end loop;
  end if;
  if g.tournament_id is not null then perform public._tournament_game_done(g.id); end if;
end $$;

create or replace function public.game_leaderboard(p_kind text, p_room uuid default null)
returns table (id uuid, username text, display_name text, avatar_path text, points integer,
               games integer, wins integer, losses integer, draws integer)
language sql stable security definer set search_path = '' as $$
  select p.id, p.username, p.display_name, p.avatar_path, sum(gp.points)::int, sum(gp.games)::int,
         sum(gp.wins)::int, sum(gp.losses)::int, sum(gp.draws)::int
  from public.game_points gp
  join public.room_members rm on rm.user_id = gp.user_id and rm.room_id = gp.room_id
  join public.profiles p on p.id = gp.user_id
  where gp.room_id = coalesce(p_room, public.main_room())
    and (p_kind = 'master' or gp.kind = p_kind) and public.is_member() and public.in_room(coalesce(p_room, public.main_room()))
  group by p.id, p.username, p.display_name, p.avatar_path
  having sum(gp.games) > 0
  order by sum(gp.points) desc, sum(gp.wins) desc
  limit 100;
$$;
