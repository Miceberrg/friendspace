-- =====================================================================
-- Friendspace — Phase 1: members, profiles, invite code, avatars
-- Paste this whole file into Supabase -> SQL Editor -> New query -> Run.
-- Safe to run once on a fresh project.
-- =====================================================================

-- ---------- Tables ----------------------------------------------------

-- Public profile: every member can see these columns.
create table public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  username     text not null unique check (username ~ '^[a-z0-9_.]{3,20}$'),
  display_name text not null default '' check (char_length(display_name) <= 50),
  bio          text not null default '' check (char_length(bio) <= 300),
  avatar_path  text,                      -- path inside the private "avatars" bucket
  is_admin     boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- Optional private details. Only the owner can read/write this table directly.
-- Other members see them only through get_profile_details(), which respects the toggles.
create table public.profile_private (
  id             uuid primary key references public.profiles(id) on delete cascade,
  birthdate      date,
  show_birthdate boolean not null default false,
  gender         text check (char_length(gender) <= 40),
  show_gender    boolean not null default false
);

-- App-wide settings (the invite code lives here). NO client access at all.
create table public.app_settings (
  key   text primary key,
  value text not null
);
insert into public.app_settings (key, value) values ('invite_code', 'friendspace-start');

alter table public.profiles        enable row level security;
alter table public.profile_private enable row level security;
alter table public.app_settings    enable row level security;

-- ---------- Helper functions (used by RLS everywhere) -----------------

-- True if the logged-in user is a (not removed) member.
create or replace function public.is_member()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid());
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and is_admin);
$$;

-- ---------- Policies: profiles ----------------------------------------

create policy "members can read profiles"
  on public.profiles for select to authenticated
  using (public.is_member());

create policy "members can update their own profile"
  on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Column-level lock: users may only change these columns (not username / is_admin).
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name, bio, avatar_path) on public.profiles to authenticated;

-- ---------- Policies: profile_private ---------------------------------

create policy "owner reads own private details"
  on public.profile_private for select to authenticated
  using (id = auth.uid());

create policy "owner updates own private details"
  on public.profile_private for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

revoke all on public.profile_private from anon, authenticated;
grant select on public.profile_private to authenticated;
grant update (birthdate, show_birthdate, gender, show_gender) on public.profile_private to authenticated;

-- ---------- app_settings: locked down completely ----------------------
revoke all on public.app_settings from anon, authenticated;

-- ---------- Triggers ---------------------------------------------------

-- When the signup Edge Function creates a login, create the profile.
-- The very first member becomes admin.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  first_member boolean;
begin
  perform pg_advisory_xact_lock(424242);           -- avoid two "first" admins at once
  select not exists (select 1 from public.profiles) into first_member;

  insert into public.profiles (id, username, display_name, is_admin)
  values (
    new.id,
    lower(new.raw_user_meta_data ->> 'username'),
    coalesce(new.raw_user_meta_data ->> 'display_name', ''),
    first_member
  );
  insert into public.profile_private (id) values (new.id);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ---------- RPC functions the app calls -------------------------------

-- Another member's optional details, only if they chose to show them.
create or replace function public.get_profile_details(p_id uuid)
returns table (birthdate date, gender text)
language sql stable security definer set search_path = '' as $$
  select
    case when pp.show_birthdate or pp.id = auth.uid() then pp.birthdate end,
    case when pp.show_gender    or pp.id = auth.uid() then pp.gender    end
  from public.profile_private pp
  where pp.id = p_id and public.is_member();
$$;

-- Admin only: read and change the invite code.
create or replace function public.admin_get_invite_code()
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the admin can do this'; end if;
  return (select value from public.app_settings where key = 'invite_code');
end $$;

create or replace function public.admin_set_invite_code(new_code text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only the admin can do this'; end if;
  if new_code is null or char_length(trim(new_code)) < 6 then
    raise exception 'Invite code must be at least 6 characters';
  end if;
  update public.app_settings set value = trim(new_code) where key = 'invite_code';
end $$;

-- Lock down who may call functions (Supabase lets "anon" call everything by default).
revoke execute on function public.is_member()                  from public, anon;
revoke execute on function public.is_admin()                   from public, anon;
revoke execute on function public.get_profile_details(uuid)    from public, anon;
revoke execute on function public.admin_get_invite_code()      from public, anon;
revoke execute on function public.admin_set_invite_code(text)  from public, anon;
revoke execute on function public.handle_new_user()            from public, anon, authenticated;
grant  execute on function public.is_member()                  to authenticated;
grant  execute on function public.is_admin()                   to authenticated;
grant  execute on function public.get_profile_details(uuid)    to authenticated;
grant  execute on function public.admin_get_invite_code()      to authenticated;
grant  execute on function public.admin_set_invite_code(text)  to authenticated;

-- ---------- Storage: private "avatars" bucket -------------------------
-- Private bucket (not public). Max 1 MB per file; images are compressed in the browser first.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

-- Files live at  avatars/<user id>/<file name>
create policy "avatars: members can view"
  on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and public.is_member());

create policy "avatars: upload into own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and public.is_member()
              and (storage.foldername(name))[1] = auth.uid()::text);

create policy "avatars: update own files"
  on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "avatars: delete own files"
  on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);
