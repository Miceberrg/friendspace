-- Phase 7: a harmless "are you awake?" call. A free GitHub Actions timer calls it every 3 days so the
-- free Supabase project is never paused for inactivity (it pauses after 7 quiet days).
create or replace function public.ping()
returns text language sql stable set search_path = '' as $$ select 'pong'::text $$;
grant execute on function public.ping() to anon, authenticated;
