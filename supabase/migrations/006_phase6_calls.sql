-- =====================================================================
-- Friendspace — Phase 6: calls (Jitsi as a Service, embedded)
-- * Starting a call posts a "📞 Started a call" message (so it shows in the chat, the inbox
--   preview, unread counts, and is pushed to members' phones like any message).
-- * `messages.call` marks that message so the app draws a "Join call" card.
-- * Call tokens come from the `calls` Edge Function, only for members of that chat.
--   Its JaaS settings live in app_settings: jaas_app_id, jaas_key_id (not secret),
--   jaas_private (the signing key, generated on the server; never leaves it).
-- =====================================================================

alter table public.messages add column call text check (call in ('voice', 'video'));
grant insert (call) on public.messages to authenticated;
