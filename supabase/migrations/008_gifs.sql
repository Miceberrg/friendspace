-- GIF messages (KLIPY). We store only the GIF's web address, never the file.
-- Only KLIPY addresses are allowed, so nobody can make everyone's app load some other site.
alter table public.messages add column gif text
  check (gif is null or (char_length(gif) <= 600 and gif ~ '^https://([a-z0-9-]+\.)*klipy\.com/'));
grant insert (gif) on public.messages to authenticated;
