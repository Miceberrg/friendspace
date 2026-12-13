-- @mentions: writing @username in a chat message, post caption, reel caption or comment
-- notifies that person (in-app + push). In chats, only people who are IN that chat are notified,
-- so a mention can never reveal a private chat to someone outside it.

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('post_like', 'post_comment', 'reel_like', 'reel_comment', 'reel_share',
                  'group_add', 'story_view', 'birthday', 'mention'));

-- Finds @usernames in p_text and notifies each (max 20, each person once).
-- p_skip: someone already notified by this same event (e.g. the post owner for a comment).
create or replace function public._notify_mentions(p_text text, p_actor uuid, p_post uuid default null,
  p_reel uuid default null, p_conv uuid default null, p_skip uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
  if p_text is null or position('@' in p_text) = 0 then return; end if;
  for r in
    select distinct p.id
    from regexp_matches(lower(p_text), '(^|[^a-z0-9_.])@([a-z0-9_.]{3,20})', 'g') as m
    join public.profiles p on p.username in (m[2], rtrim(m[2], '.'))
    where p.id is distinct from p_skip
      and (p_conv is null or exists (select 1 from public.conversation_members cm
                                     where cm.conversation_id = p_conv and cm.user_id = p.id))
    limit 20
  loop
    perform public._notify(r.id, p_actor, 'mention', p_post := p_post, p_reel := p_reel,
                           p_conv := p_conv, p_snippet := p_text);
  end loop;
end $$;

create or replace function public.trg_mention() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'messages' then
    perform public._notify_mentions(new.body, new.sender_id, p_conv := new.conversation_id);
  elsif tg_table_name = 'posts' then
    perform public._notify_mentions(new.caption, new.author_id, p_post := new.id);
  elsif tg_table_name = 'reels' then
    perform public._notify_mentions(new.caption, new.author_id, p_reel := new.id);
  elsif tg_table_name = 'post_comments' then
    perform public._notify_mentions(new.body, new.author_id, p_post := new.post_id,
      p_skip := (select author_id from public.posts where id = new.post_id));
  elsif tg_table_name = 'reel_comments' then
    perform public._notify_mentions(new.body, new.author_id, p_reel := new.reel_id,
      p_skip := (select author_id from public.reels where id = new.reel_id));
  end if;
  return null;
end $$;

create trigger messages_mention      after insert on public.messages      for each row execute function public.trg_mention();
create trigger posts_mention         after insert on public.posts         for each row execute function public.trg_mention();
create trigger reels_mention         after insert on public.reels         for each row execute function public.trg_mention();
create trigger post_comments_mention after insert on public.post_comments for each row execute function public.trg_mention();
create trigger reel_comments_mention after insert on public.reel_comments for each row execute function public.trg_mention();

revoke execute on function public._notify_mentions(text, uuid, uuid, uuid, uuid, uuid), public.trg_mention()
  from public, anon, authenticated;
