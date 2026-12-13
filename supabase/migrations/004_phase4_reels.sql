-- =====================================================================
-- Friendspace — Phase 4: reels (short vertical videos)
-- Videos live in Backblaze B2 (free 10 GB), NOT in Supabase storage.
-- Only the "reels" Edge Function talks to Backblaze: it uploads, makes
-- short-lived viewing links and deletes. It also creates/deletes reel rows,
-- so a row and its video file always go together.
-- The small cover picture (poster) lives in Supabase bucket "reels".
-- =====================================================================

create table public.reels (
  id          uuid primary key default gen_random_uuid(),
  author_id   uuid not null references public.profiles(id) on delete cascade,
  video_key   text not null unique,                             -- Backblaze object key "<user id>/<id>.mp4"
  poster_path text not null,                                    -- Supabase "reels" bucket
  caption     text not null default '' check (char_length(caption) <= 2200),
  duration_ms int  not null check (duration_ms between 500 and 31000),
  size_bytes  int  not null check (size_bytes between 1 and 15728640),   -- max 15 MB
  created_at  timestamptz not null default now()
);
create index reels_created_idx on public.reels (created_at desc);
create index reels_author_idx on public.reels (author_id, created_at desc);

create table public.reel_likes (
  reel_id    uuid not null references public.reels(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (reel_id, user_id)
);

create table public.reel_comments (
  id         bigint generated always as identity primary key,
  reel_id    uuid not null references public.reels(id) on delete cascade,
  author_id  uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index reel_comments_reel_idx on public.reel_comments (reel_id, id);

alter table public.reels         enable row level security;
alter table public.reel_likes    enable row level security;
alter table public.reel_comments enable row level security;

-- Members read all reels. Creating and deleting goes through the Edge Function
-- (service role), so clients get no insert/delete rights. Authors may edit the caption.
create policy "members read reels" on public.reels for select to authenticated using (public.is_member());
create policy "author edits reel caption" on public.reels for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
revoke all on public.reels from anon, authenticated;
grant select on public.reels to authenticated;
grant update (caption) on public.reels to authenticated;

create policy "members read reel likes" on public.reel_likes for select to authenticated using (public.is_member());
create policy "members like reels as themselves" on public.reel_likes for insert to authenticated
  with check (user_id = auth.uid() and public.is_member());
create policy "members unlike own reel like" on public.reel_likes for delete to authenticated
  using (user_id = auth.uid());
revoke all on public.reel_likes from anon, authenticated;
grant select, delete on public.reel_likes to authenticated;
grant insert (reel_id, user_id) on public.reel_likes to authenticated;

create policy "members read reel comments" on public.reel_comments for select to authenticated using (public.is_member());
create policy "members comment on reels as themselves" on public.reel_comments for insert to authenticated
  with check (author_id = auth.uid() and public.is_member());
create policy "comment author, reel author or admin deletes reel comment" on public.reel_comments
  for delete to authenticated
  using (
    author_id = auth.uid() or public.is_admin()
    or exists (select 1 from public.reels r where r.id = reel_id and r.author_id = auth.uid())
  );
revoke all on public.reel_comments from anon, authenticated;
grant select, delete on public.reel_comments to authenticated;
grant insert (reel_id, author_id, body) on public.reel_comments to authenticated;

-- Reels feed with counts. Filters: before a time (paging), one author, one reel.
create or replace function public.get_reels(
  p_before timestamptz default null, p_author uuid default null, p_reel uuid default null, p_limit int default 8
)
returns table (
  id uuid, author_id uuid, username text, display_name text, avatar_path text,
  caption text, poster_path text, duration_ms int, created_at timestamptz,
  like_count int, comment_count int, liked_by_me boolean
)
language sql stable security definer set search_path = '' as $$
  select r.id, r.author_id, p.username, p.display_name, p.avatar_path,
         r.caption, r.poster_path, r.duration_ms, r.created_at,
         (select count(*) from public.reel_likes l where l.reel_id = r.id)::int,
         (select count(*) from public.reel_comments c where c.reel_id = r.id)::int,
         exists (select 1 from public.reel_likes l where l.reel_id = r.id and l.user_id = auth.uid())
  from public.reels r join public.profiles p on p.id = r.author_id
  where public.is_member()
    and (p_before is null or r.created_at < p_before)
    and (p_author is null or r.author_id = p_author)
    and (p_reel is null or r.id = p_reel)
  order by r.created_at desc
  limit least(greatest(coalesce(p_limit, 8), 1), 60);
$$;

-- How much of the Backblaze 10 GB the reels use (admin page).
create or replace function public.admin_reel_storage()
returns table (used_bytes bigint, reel_count int)
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(size_bytes), 0)::bigint, count(*)::int from public.reels where public.is_admin();
$$;

revoke execute on function public.get_reels(timestamptz, uuid, uuid, int) from public, anon;
revoke execute on function public.admin_reel_storage() from public, anon;
grant execute on function public.get_reels(timestamptz, uuid, uuid, int) to authenticated;
grant execute on function public.admin_reel_storage() to authenticated;

-- ---------- Sharing a reel into a chat -----------------------------------
-- A chat message can carry a reel. If the reel is later deleted, reel_id becomes
-- null and "shared" stays true, so the chat shows "Reel unavailable".
alter table public.messages add column reel_id uuid references public.reels(id) on delete set null;
alter table public.messages add column shared  boolean not null default false;

do $$
declare c text;
begin
  select conname into c from pg_constraint
  where conrelid = 'public.messages'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%image_path IS NOT NULL%';
  if c is not null then execute format('alter table public.messages drop constraint %I', c); end if;
end $$;
alter table public.messages add constraint messages_has_content
  check (char_length(trim(body)) > 0 or image_path is not null or shared);
-- A share must point at a reel when it is sent (later the reel may be deleted).
create policy "shares point at a reel" on public.messages as restrictive for insert to authenticated
  with check (not shared or reel_id is not null);

grant insert (reel_id, shared) on public.messages to authenticated;

-- ---------- Poster pictures (Supabase storage) ----------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('reels', 'reels', false, 524288, array['image/webp', 'image/jpeg'])
on conflict (id) do nothing;

create policy "reels: members view posters" on storage.objects for select to authenticated
  using (bucket_id = 'reels' and public.is_member());
create policy "reels: upload poster to own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'reels' and public.is_member()
              and (storage.foldername(name))[1] = auth.uid()::text);
create policy "reels: owner or admin deletes poster" on storage.objects for delete to authenticated
  using (bucket_id = 'reels'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));
