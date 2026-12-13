-- =====================================================================
-- Friendspace — Phase 3: photo posts (likes, comments) and 24h stories
-- =====================================================================

-- ---------- Posts -------------------------------------------------------
create table public.posts (
  id          uuid primary key default gen_random_uuid(),
  author_id   uuid not null references public.profiles(id) on delete cascade,
  caption     text not null default '' check (char_length(caption) <= 2200),
  image_paths text[] not null check (cardinality(image_paths) between 1 and 10),  -- "posts" bucket
  aspect      real not null default 1 check (aspect between 0.5 and 2),          -- width / height of photos
  created_at  timestamptz not null default now()
);
create index posts_created_idx on public.posts (created_at desc);
create index posts_author_idx on public.posts (author_id, created_at desc);

create table public.post_likes (
  post_id    uuid not null references public.posts(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.post_comments (
  id         bigint generated always as identity primary key,
  post_id    uuid not null references public.posts(id) on delete cascade,
  author_id  uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(trim(body)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index post_comments_post_idx on public.post_comments (post_id, id);

alter table public.posts         enable row level security;
alter table public.post_likes    enable row level security;
alter table public.post_comments enable row level security;

-- Every member sees all posts, likes and comments.
create policy "members read posts" on public.posts for select to authenticated using (public.is_member());
create policy "members create own posts" on public.posts for insert to authenticated
  with check (
    author_id = auth.uid() and public.is_member()
    and not exists (select 1 from unnest(image_paths) p where p not like auth.uid()::text || '/%')
  );
create policy "author edits caption" on public.posts for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "author or admin deletes post" on public.posts for delete to authenticated
  using (author_id = auth.uid() or public.is_admin());

revoke all on public.posts from anon, authenticated;
grant select, delete on public.posts to authenticated;
grant insert (author_id, caption, image_paths, aspect) on public.posts to authenticated;
grant update (caption) on public.posts to authenticated;

create policy "members read likes" on public.post_likes for select to authenticated using (public.is_member());
create policy "members like as themselves" on public.post_likes for insert to authenticated
  with check (user_id = auth.uid() and public.is_member());
create policy "members unlike own like" on public.post_likes for delete to authenticated
  using (user_id = auth.uid());

revoke all on public.post_likes from anon, authenticated;
grant select, delete on public.post_likes to authenticated;
grant insert (post_id, user_id) on public.post_likes to authenticated;

create policy "members read comments" on public.post_comments for select to authenticated using (public.is_member());
create policy "members comment as themselves" on public.post_comments for insert to authenticated
  with check (author_id = auth.uid() and public.is_member());
create policy "comment author, post author or admin deletes comment" on public.post_comments
  for delete to authenticated
  using (
    author_id = auth.uid() or public.is_admin()
    or exists (select 1 from public.posts p where p.id = post_id and p.author_id = auth.uid())
  );

revoke all on public.post_comments from anon, authenticated;
grant select, delete on public.post_comments to authenticated;
grant insert (post_id, author_id, body) on public.post_comments to authenticated;

-- Feed with counts. Filters: before a time (paging), one author (profile grid), one post.
create or replace function public.get_feed(
  p_before timestamptz default null, p_author uuid default null, p_post uuid default null, p_limit int default 10
)
returns table (
  id uuid, author_id uuid, username text, display_name text, avatar_path text,
  caption text, image_paths text[], aspect real, created_at timestamptz,
  like_count int, comment_count int, liked_by_me boolean
)
language sql stable security definer set search_path = '' as $$
  select po.id, po.author_id, p.username, p.display_name, p.avatar_path,
         po.caption, po.image_paths, po.aspect, po.created_at,
         (select count(*) from public.post_likes l where l.post_id = po.id)::int,
         (select count(*) from public.post_comments c where c.post_id = po.id)::int,
         exists (select 1 from public.post_likes l where l.post_id = po.id and l.user_id = auth.uid())
  from public.posts po join public.profiles p on p.id = po.author_id
  where public.is_member()
    and (p_before is null or po.created_at < p_before)
    and (p_author is null or po.author_id = p_author)
    and (p_post is null or po.id = p_post)
  order by po.created_at desc
  limit least(greatest(coalesce(p_limit, 10), 1), 60);
$$;

-- ---------- Stories -------------------------------------------------------
create table public.stories (
  id          uuid primary key default gen_random_uuid(),
  author_id   uuid not null references public.profiles(id) on delete cascade,
  media_path  text not null,                                   -- "stories" bucket
  media_type  text not null check (media_type in ('image', 'video')),
  duration_ms int check (duration_ms between 0 and 16000),     -- videos only
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '24 hours'
);
create index stories_active_idx on public.stories (expires_at, author_id);

create table public.story_views (
  story_id  uuid not null references public.stories(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (story_id, viewer_id)
);

alter table public.stories     enable row level security;
alter table public.story_views enable row level security;

-- Expired stories are invisible right away, even before the hourly cleanup deletes them.
create policy "members see live stories" on public.stories for select to authenticated
  using (public.is_member() and expires_at > now());
create policy "members post own stories" on public.stories for insert to authenticated
  with check (author_id = auth.uid() and public.is_member()
              and media_path like auth.uid()::text || '/%');
create policy "author or admin deletes story" on public.stories for delete to authenticated
  using (author_id = auth.uid() or public.is_admin());

revoke all on public.stories from anon, authenticated;
grant select, delete on public.stories to authenticated;
grant insert (author_id, media_path, media_type, duration_ms) on public.stories to authenticated;

-- Viewers record their own view. Only the story's author sees who viewed it.
create policy "record my own view" on public.story_views for insert to authenticated
  with check (viewer_id = auth.uid() and public.is_member()
              and exists (select 1 from public.stories s where s.id = story_id and s.expires_at > now()));
create policy "see my own views, author sees all views" on public.story_views for select to authenticated
  using (viewer_id = auth.uid()
         or exists (select 1 from public.stories s where s.id = story_id and s.author_id = auth.uid()));

revoke all on public.story_views from anon, authenticated;
grant select on public.story_views to authenticated;
grant insert (story_id, viewer_id) on public.story_views to authenticated;

-- One row per person who has live stories (for the story bar and the rings).
create or replace function public.active_stories()
returns table (author_id uuid, username text, display_name text, avatar_path text,
               latest timestamptz, total int, unseen int)
language sql stable security definer set search_path = '' as $$
  select * from (
    select p.id, p.username, p.display_name, p.avatar_path, max(s.created_at), count(*)::int,
           (count(*) filter (where s.author_id <> auth.uid() and not exists (
              select 1 from public.story_views v where v.story_id = s.id and v.viewer_id = auth.uid())))::int as unseen
    from public.stories s join public.profiles p on p.id = s.author_id
    where s.expires_at > now() and public.is_member()
    group by p.id
  ) x
  order by (x.id = auth.uid()) desc, (x.unseen > 0) desc, x.max desc;
$$;

revoke execute on function public.get_feed(timestamptz, uuid, uuid, int) from public, anon;
revoke execute on function public.active_stories() from public, anon;
grant execute on function public.get_feed(timestamptz, uuid, uuid, int) to authenticated;
grant execute on function public.active_stories() to authenticated;

-- ---------- Storage buckets ----------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('posts',   'posts',   false, 2097152,  array['image/webp', 'image/jpeg', 'image/png']),
  ('stories', 'stories', false, 10485760, array['image/webp', 'image/jpeg', 'image/png', 'video/mp4', 'video/webm'])
on conflict (id) do nothing;

-- Files live at "<user id>/<file>". Members view; you upload to your own folder;
-- you (or the admin) delete.
create policy "posts+stories: members view" on storage.objects for select to authenticated
  using (bucket_id in ('posts', 'stories') and public.is_member());
create policy "posts+stories: upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id in ('posts', 'stories') and public.is_member()
              and (storage.foldername(name))[1] = auth.uid()::text);
create policy "posts+stories: owner or admin deletes" on storage.objects for delete to authenticated
  using (bucket_id in ('posts', 'stories')
         and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- ---------- Hourly cleanup of expired stories (and their files) -----------
-- pg_cron calls the "cleanup-stories" Edge Function every hour with a secret,
-- because files can only be deleted through the Storage API.
create extension if not exists pg_cron;
create extension if not exists pg_net;

insert into public.app_settings (key, value)
values ('cron_secret', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (key) do nothing;

select cron.schedule(
  'cleanup-expired-stories',
  '17 * * * *',   -- every hour at :17
  $$
  select net.http_post(
    url     := 'https://lzuakjrwqoncskxreuft.supabase.co/functions/v1/cleanup-stories',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select value from public.app_settings where key = 'cron_secret')
    ),
    body    := '{}'::jsonb
  );
  $$
);
