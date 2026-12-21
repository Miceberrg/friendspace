-- 014: push notifications for the Android app (Firebase Cloud Messaging).
-- A device row is now EITHER a Web Push subscription (endpoint + keys, as before)
-- OR a Firebase token from the Android app. Clients still can't insert directly.
alter table public.push_subscriptions
  alter column endpoint drop not null,
  alter column p256dh drop not null,
  alter column auth drop not null,
  add column fcm_token text unique check (fcm_token is null or char_length(fcm_token) between 20 and 4096);
alter table public.push_subscriptions add constraint push_subscriptions_one_kind check (
  (fcm_token is null and endpoint is not null and p256dh is not null and auth is not null)
  or (fcm_token is not null and endpoint is null and p256dh is null and auth is null));

-- Register this phone's Firebase token (also moves it to whoever is logged in now).
create or replace function public.save_fcm_token(p_token text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_member() then raise exception 'Not a member'; end if;
  insert into public.push_subscriptions (user_id, fcm_token) values (auth.uid(), p_token)
  on conflict (fcm_token) do update set user_id = excluded.user_id, created_at = now();
end $$;
revoke execute on function public.save_fcm_token(text) from public, anon;
grant execute on function public.save_fcm_token(text) to authenticated;
