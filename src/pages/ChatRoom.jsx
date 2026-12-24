import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { uploadChatImage, useChats } from '../lib/chats';
import { useSignedUrl } from '../lib/storage';
import { clockTime, dayLabel } from '../lib/format';
import Avatar, { ConvAvatar } from '../components/Avatar';
import { BackIcon, BellIcon, CloseIcon, GifIcon, ImageIcon, InfoIcon, MicIcon, PhoneIcon, PollIcon, SearchIcon, VideoIcon, ReplyIcon, SendIcon, TrashIcon } from '../components/Icons';
import { ChatSearch, PinnedBar, PollCard, PollComposer, REACTIONS, ReactionChips, VoiceMessage, VoiceRecorder, canRecord } from '../components/ChatExtras';
import GifPicker from '../components/GifPicker';
import { MentionField, MentionText } from '../components/Mentions';
import { gifsEnabled } from '../lib/gifs';

const PAGE = 50;

function ChatImage({ path, onOpen }) {
  const url = useSignedUrl('chat-media', path);
  if (!url) return <div className="msg-image placeholder" />;
  return (
    <button type="button" className="plain" onClick={() => onOpen(url)} aria-label="Open photo">
      <img className="msg-image" src={url} alt="Photo" loading="lazy" />
    </button>
  );
}

// A reel someone shared into the chat: its cover + who posted it. Tap to watch.
function SharedReel({ reelId }) {
  const [reel, setReel] = useState(undefined);
  useEffect(() => {
    if (!reelId) return setReel(null);
    supabase.from('reels').select('id, poster_path, caption, profiles(username)').eq('id', reelId).maybeSingle()
      .then(({ data }) => setReel(data ?? null));
  }, [reelId]);
  const poster = useSignedUrl('reels', reel?.poster_path);
  if (reel === null) return <div className="shared-reel gone">🎬 Reel unavailable</div>;
  return (
    <Link to={reel ? `/reels/${reel.id}` : '#'} className="shared-reel" onClick={(e) => e.stopPropagation()}>
      {poster ? <img src={poster} alt="" /> : <div className="shared-reel-blank" />}
      <span className="shared-reel-play" aria-hidden>▶</span>
      <span className="shared-reel-by">🎬 {reel?.profiles?.username ?? '…'}</span>
    </Link>
  );
}

export default function ChatRoom() {
  const { id } = useParams();
  const { profile: me } = useAuth();
  const { refresh: refreshInbox } = useChats();
  const navigate = useNavigate();

  const [conv, setConv] = useState(undefined); // undefined = loading, null = not found / no access
  const [people, setPeople] = useState({}); // every member's public profile, by id
  const [memberIds, setMemberIds] = useState([]);
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [active, setActive] = useState(null); // message whose action buttons are showing
  const [replyTo, setReplyTo] = useState(null);
  const [text, setText] = useState('');
  const [image, setImage] = useState(null); // { file, preview }
  const [sending, setSending] = useState(false);
  const [gifOpen, setGifOpen] = useState(false);
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState(null);
  const [reads, setReads] = useState({}); // user id -> when they last read this chat (for "Seen")
  const [typing, setTyping] = useState({}); // user id -> true while they're typing
  const [muted, setMuted] = useState(false); // no phone notifications from this chat
  const [myRole, setMyRole] = useState('member');
  const [reactions, setReactions] = useState({}); // message id -> { user id -> emoji }
  const [pollTick, setPollTick] = useState({}); // poll id -> bumped when someone votes
  const [pins, setPins] = useState([]);
  const [editing, setEditing] = useState(null); // message I'm changing
  const [recording, setRecording] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [detached, setDetached] = useState(false); // showing older messages (after a search / pin jump), not the newest
  const [flash, setFlash] = useState(null);

  async function toggleMute() {
    const next = !muted;
    setMuted(next);
    const { error: err } = await supabase.rpc('set_chat_muted', { c: id, p_muted: next });
    if (err) setMuted(!next);
  }

  const listRef = useRef(null);
  const fileRef = useRef(null);
  const inputRef = useRef(null);
  const nearBottom = useRef(true);
  const keepScroll = useRef(null); // used when loading older messages
  const readTimer = useRef(null);
  const channelRef = useRef(null);
  const lastTypingSent = useRef(0);
  const typingTimers = useRef({});
  const detachedRef = useRef(false);
  const jumpTo = useRef(null);
  detachedRef.current = detached;

  const loadReactions = useCallback(async (ids) => {
    if (!ids.length) return;
    const { data } = await supabase.from('message_reactions').select('message_id, user_id, emoji').in('message_id', ids);
    setReactions((prev) => {
      const next = { ...prev };
      ids.forEach((mid) => { next[mid] = {}; });
      (data ?? []).forEach((x) => { next[x.message_id][x.user_id] = x.emoji; });
      return next;
    });
  }, []);

  const loadPins = useCallback(async () => {
    const { data } = await supabase.from('messages').select('id, body, pinned_at')
      .eq('conversation_id', id).not('pinned_at', 'is', null).order('pinned_at', { ascending: false });
    setPins(data ?? []);
  }, [id]);

  const stopTyping = useCallback((uid) => {
    clearTimeout(typingTimers.current[uid]);
    setTyping((t) => {
      if (!t[uid]) return t;
      const next = { ...t };
      delete next[uid];
      return next;
    });
  }, []);

  const markRead = useCallback(() => {
    clearTimeout(readTimer.current);
    readTimer.current = setTimeout(async () => {
      await supabase.rpc('mark_read', { c: id });
      refreshInbox();
    }, 400);
  }, [id, refreshInbox]);

  const loadMembers = useCallback(async () => {
    const { data } = await supabase
      .from('conversation_members').select('user_id, last_read_at, muted, role').eq('conversation_id', id);
    const ids = (data ?? []).map((m) => m.user_id);
    if (!ids.includes(me.id)) setConv(null); // I was removed from this group
    setMuted(!!data?.find((m) => m.user_id === me.id)?.muted);
    setMyRole(data?.find((m) => m.user_id === me.id)?.role ?? 'member');
    setMemberIds(ids);
    setReads(Object.fromEntries((data ?? []).map((m) => [m.user_id, m.last_read_at])));
  }, [id, me.id]);

  const addMessage = useCallback((m) => {
    if (detachedRef.current) return; // looking at old messages: new ones show after "Back to newest"
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
  }, []);

  // Initial load.
  useEffect(() => {
    let alive = true;
    setConv(undefined);
    setMessages([]);
    setReplyTo(null);
    setActive(null);
    setReactions({});
    setPins([]);
    setEditing(null);
    setRecording(false);
    setPollOpen(false);
    setSearchOpen(false);
    setDetached(false);
    nearBottom.current = true;
    (async () => {
      const { data: c } = await supabase.from('conversations').select('*').eq('id', id).maybeSingle();
      if (!alive) return;
      if (!c) return setConv(null);
      if (c.kind === 'game') {
        // A game room's chat lives on the game room screen.
        const { data: gr } = await supabase.from('game_rooms').select('id').eq('conversation_id', id).maybeSingle();
        if (alive && gr) return navigate(`/games/room/${gr.id}`, { replace: true });
      }
      const [{ data: profs }, { data: msgs }] = await Promise.all([
        supabase.from('profiles').select('id, username, display_name, avatar_path'),
        supabase.from('messages').select('*').eq('conversation_id', id).order('id', { ascending: false }).limit(PAGE),
      ]);
      if (!alive) return;
      setPeople(Object.fromEntries((profs ?? []).map((p) => [p.id, p])));
      setMessages((msgs ?? []).reverse());
      setHasMore((msgs ?? []).length === PAGE);
      loadReactions((msgs ?? []).map((m) => m.id));
      loadPins();
      await loadMembers();
      setConv(c);
      markRead();
    })();
    return () => {
      alive = false;
    };
  }, [id, loadMembers, loadPins, loadReactions, markRead, navigate]);

  const putReaction = useCallback((mid, uid, emoji) => {
    setReactions((prev) => {
      if (!emoji && !prev[mid]?.[uid]) return prev;
      const one = { ...prev[mid] };
      if (emoji) one[uid] = emoji; else delete one[uid];
      return { ...prev, [mid]: one };
    });
  }, []);

  // Live updates for this conversation.
  useEffect(() => {
    const channel = supabase
      .channel(`room:${id}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` },
        ({ new: m }) => {
          addMessage(m);
          stopTyping(m.sender_id);
          if (m.sender_id !== me.id && document.visibilityState === 'visible') markRead();
        })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, ({ old }) => {
        setMessages((prev) => prev.filter((x) => x.id !== old.id));
        setPins((prev) => prev.filter((x) => x.id !== old.id));
      })
      // Edited, pinned or unpinned.
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` },
        ({ new: m }) => {
          setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, ...m } : x)));
          loadPins();
        })
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'message_reactions', filter: `conversation_id=eq.${id}` },
        ({ new: x }) => putReaction(x.message_id, x.user_id, x.emoji))
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'message_reactions', filter: `conversation_id=eq.${id}` },
        ({ new: x }) => putReaction(x.message_id, x.user_id, x.emoji))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'message_reactions' },
        ({ old }) => putReaction(old.message_id, old.user_id, null))
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'poll_votes', filter: `conversation_id=eq.${id}` },
        ({ new: v }) => setPollTick((t) => ({ ...t, [v.poll_id]: (t[v.poll_id] ?? 0) + 1 })))
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'poll_votes' },
        ({ old }) => setPollTick((t) => ({ ...t, [old.poll_id]: (t[old.poll_id] ?? 0) + 1 })))
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'conversation_members', filter: `conversation_id=eq.${id}` },
        loadMembers)
      // "is typing…" signals go straight between phones; nothing is saved in the database.
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        const uid = payload?.user_id;
        if (!uid || uid === me.id) return;
        setTyping((t) => (t[uid] ? t : { ...t, [uid]: true }));
        clearTimeout(typingTimers.current[uid]);
        typingTimers.current[uid] = setTimeout(() => stopTyping(uid), 4000);
      })
      .subscribe();
    channelRef.current = channel;
    const onVisible = () => document.visibilityState === 'visible' && markRead();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      supabase.removeChannel(channel);
      channelRef.current = null;
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(readTimer.current);
      Object.values(typingTimers.current).forEach(clearTimeout);
      typingTimers.current = {};
      setTyping({});
    };
  }, [id, me.id, addMessage, markRead, loadMembers, loadPins, putReaction, stopTyping]);

  // Tell the others I'm typing (at most every 2.5 seconds).
  function onTextChange(e) {
    setText(e.target.value);
    const now = Date.now();
    if (e.target.value && now - lastTypingSent.current > 2500 && channelRef.current) {
      lastTypingSent.current = now;
      channelRef.current.send({ type: 'broadcast', event: 'typing', payload: { user_id: me.id } });
    }
  }

  // Scrolling: stay at the bottom for new messages, keep position when loading older ones.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (jumpTo.current != null) {
      const target = document.getElementById(`m-${jumpTo.current}`);
      if (target) { target.scrollIntoView({ block: 'center' }); jumpTo.current = null; }
    } else if (keepScroll.current != null) {
      el.scrollTop = el.scrollHeight - keepScroll.current;
      keepScroll.current = null;
    } else if (nearBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, conv, typing, reads]);

  function onScroll() {
    const el = listRef.current;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }

  async function loadOlder() {
    if (!messages.length) return;
    const { data } = await supabase
      .from('messages').select('*').eq('conversation_id', id)
      .lt('id', messages[0].id).order('id', { ascending: false }).limit(PAGE);
    keepScroll.current = listRef.current.scrollHeight - listRef.current.scrollTop;
    loadReactions((data ?? []).map((m) => m.id));
    setMessages((prev) => [...(data ?? []).reverse(), ...prev]);
    setHasMore((data ?? []).length === PAGE);
  }

  // Go to one message (from search or the pinned bar), loading that part of the chat if needed.
  async function jump(mid) {
    setSearchOpen(false);
    setFlash(mid);
    setTimeout(() => setFlash((x) => (x === mid ? null : x)), 2000);
    if (messages.some((m) => m.id === mid)) {
      document.getElementById(`m-${mid}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const q = () => supabase.from('messages').select('*').eq('conversation_id', id);
    const [{ data: before }, { data: after }] = await Promise.all([
      q().lte('id', mid).order('id', { ascending: false }).limit(PAGE),
      q().gt('id', mid).order('id').limit(PAGE),
    ]);
    if (!before?.length) return;
    const all = [...before.reverse(), ...(after ?? [])];
    nearBottom.current = false;
    jumpTo.current = mid;
    setDetached((after ?? []).length === PAGE);
    setHasMore(before.length === PAGE);
    setMessages(all);
    loadReactions(all.map((m) => m.id));
  }

  async function backToNewest() {
    const { data } = await supabase.from('messages').select('*').eq('conversation_id', id).order('id', { ascending: false }).limit(PAGE);
    detachedRef.current = false;
    nearBottom.current = true;
    setDetached(false);
    setHasMore((data ?? []).length === PAGE);
    setMessages((data ?? []).reverse());
    loadReactions((data ?? []).map((m) => m.id));
    markRead();
  }

  // Show a message I just sent (coming back to the newest ones first if I was looking at old ones).
  async function sent(m) {
    if (detachedRef.current) await backToNewest();
    nearBottom.current = true;
    addMessage(m);
    refreshInbox();
  }

  async function react(m, emoji) {
    setActive(null);
    const before = reactions[m.id]?.[me.id] ?? null;
    putReaction(m.id, me.id, emoji);
    const { error: err } = await supabase.rpc('react_to_message', { p_message: m.id, p_emoji: emoji });
    if (err) { putReaction(m.id, me.id, before); setError(err.message); }
  }

  async function togglePin(m) {
    setActive(null);
    setError('');
    const { error: err } = await supabase.rpc('pin_message', { p_message: m.id, p_pin: !m.pinned_at });
    if (err) return setError(err.message);
    setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, pinned_at: m.pinned_at ? null : new Date().toISOString() } : x)));
    loadPins();
  }

  function startEdit(m) {
    setActive(null);
    setReplyTo(null);
    setImage(null);
    setGifOpen(false);
    setPollOpen(false);
    setEditing(m);
    setText(m.body);
    inputRef.current?.focus();
  }

  async function sendVoice(blob, ms) {
    setError('');
    const ext = blob.type === 'audio/mp4' ? 'm4a' : blob.type === 'audio/ogg' ? 'ogg' : 'webm';
    const path = `${id}/${me.id}/voice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error: upErr } = await supabase.storage.from('chat-media').upload(path, blob, { contentType: blob.type });
    if (upErr) { setRecording(false); return setError('Voice message not sent. Try again.'); }
    const { data, error: err } = await supabase.from('messages')
      .insert({ conversation_id: id, sender_id: me.id, body: '🎤 Voice message', audio_path: path, audio_ms: Math.round(ms), reply_to: replyTo?.id ?? null })
      .select().single();
    setRecording(false);
    if (err) {
      supabase.storage.from('chat-media').remove([path]);
      return setError(err.message);
    }
    setReplyTo(null);
    sent(data);
  }

  async function pollSent(mid) {
    setPollOpen(false);
    const { data } = await supabase.from('messages').select('*').eq('id', mid).maybeSingle();
    if (data) sent(data);
  }

  function pickImage(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) setImage({ file, preview: URL.createObjectURL(file) });
  }

  async function send(e) {
    e?.preventDefault();
    const body = text.trim();
    if ((!body && !image) || sending) return;
    setSending(true);
    setError('');
    if (editing) {
      const { error: err } = await supabase.rpc('edit_message', { p_message: editing.id, p_body: body });
      setSending(false);
      if (err) return setError(err.message);
      setMessages((prev) => prev.map((x) => (x.id === editing.id && x.body !== body ? { ...x, body, edited_at: new Date().toISOString() } : x)));
      setEditing(null);
      setText('');
      refreshInbox();
      return;
    }
    try {
      const image_path = image ? await uploadChatImage(id, me.id, image.file) : null;
      const { data, error: err } = await supabase
        .from('messages')
        .insert({ conversation_id: id, sender_id: me.id, body, image_path, reply_to: replyTo?.id ?? null })
        .select()
        .single();
      if (err) throw err;
      setText('');
      setImage(null);
      setReplyTo(null);
      await sent(data);
    } catch (err) {
      setError(err.message || 'Message not sent.');
    }
    setSending(false);
    inputRef.current?.focus();
  }

  async function sendGif(g) {
    if (sending) return;
    setSending(true);
    setError('');
    const { data, error: err } = await supabase
      .from('messages')
      .insert({ conversation_id: id, sender_id: me.id, body: 'GIF', gif: g.full.url, reply_to: replyTo?.id ?? null })
      .select()
      .single();
    setSending(false);
    if (err) return setError(err.message || 'GIF not sent.');
    setGifOpen(false);
    setReplyTo(null);
    sent(data);
  }

  function onKeyDown(e) {
    // On a computer: Enter sends, Shift+Enter makes a new line. On phones Enter is a new line.
    if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) {
      e.preventDefault();
      send();
    }
  }

  async function remove(m) {
    if (!confirm('Delete this message for everyone?')) return;
    const { error: err } = await supabase.from('messages').delete().eq('id', m.id);
    if (err) return setError(err.message);
    const files = [m.image_path, m.audio_path].filter(Boolean);
    if (files.length) await supabase.storage.from('chat-media').remove(files);
    setPins((prev) => prev.filter((x) => x.id !== m.id));
    if (editing?.id === m.id) { setEditing(null); setText(''); }
    setMessages((prev) => prev.filter((x) => x.id !== m.id));
    setActive(null);
    refreshInbox();
  }

  if (conv === undefined) return <div className="room"><div className="spinner" /></div>;
  if (conv === null) {
    return (
      <div className="page">
        <p className="muted center">This chat doesn't exist or you're not in it.</p>
        <p className="center"><Link to="/chats">Back to chats</Link></p>
      </div>
    );
  }

  const other = conv.kind === 'dm' ? people[memberIds.find((x) => x !== me.id)] : null;
  const title = conv.kind === 'everyone' ? 'Everyone' : conv.kind === 'dm' ? (other?.display_name || other?.username || 'Removed member') : conv.name;
  const subtitle = conv.kind === 'dm' ? (other ? `@${other.username}` : '') : `${memberIds.length} members`;
  const showNames = conv.kind !== 'dm';
  // Pinning: group admins in groups, either person in a DM, nobody in Everyone (the server checks this too).
  const canPin = conv.kind === 'dm' || (conv.kind === 'group' && myRole === 'admin');
  const isText = (m) => !m.gif && !m.audio_path && !m.poll_id && !m.call && !m.shared && !m.game_room_id;
  const byId = Object.fromEntries(messages.map((m) => [m.id, m]));
  const nameOf = (uid) => (uid === me.id ? 'You' : people[uid]?.display_name || people[uid]?.username || 'Former member');
  const firstName = (uid) => nameOf(uid).split(' ')[0];

  // "Seen" goes under my most recent message, if it is the last message in the chat.
  const lastMsg = messages[messages.length - 1];
  let seenLabel = '';
  if (lastMsg && !detached && lastMsg.sender_id === me.id) {
    const seenBy = memberIds.filter(
      (uid) => uid !== me.id && reads[uid] && new Date(reads[uid]) >= new Date(lastMsg.created_at),
    );
    if (conv.kind === 'dm') seenLabel = seenBy.length ? 'Seen' : '';
    else if (seenBy.length && seenBy.length === memberIds.length - 1) seenLabel = 'Seen by everyone';
    else if (seenBy.length) {
      const names = seenBy.slice(0, 3).map(firstName).join(', ');
      seenLabel = `Seen by ${names}${seenBy.length > 3 ? ` +${seenBy.length - 3}` : ''}`;
    }
  }

  const typingIds = Object.keys(typing).filter((uid) => memberIds.includes(uid));
  const typingLabel =
    typingIds.length === 0 ? '' :
    conv.kind === 'dm' ? 'typing…' :
    typingIds.length === 1 ? `${firstName(typingIds[0])} is typing…` :
    typingIds.length === 2 ? `${firstName(typingIds[0])} and ${firstName(typingIds[1])} are typing…` :
    'Several people are typing…';

  return (
    <div className="room">
      <header className="room-head">
        <button className="icon-btn" onClick={() => navigate('/chats')} aria-label="Back to chats"><BackIcon /></button>
        {conv.kind === 'dm' && other ? (
          <Link to={`/u/${other.username}`} className="room-title">
            <Avatar profile={other} size={36} />
            <span className="list-text"><strong>{title}</strong><span className="muted small">{subtitle}</span></span>
          </Link>
        ) : conv.kind === 'group' ? (
          <Link to={`/chats/${id}/info`} className="room-title">
            <ConvAvatar conv={conv} size={36} />
            <span className="list-text"><strong>{title}</strong><span className="muted small">{subtitle}</span></span>
          </Link>
        ) : (
          <div className="room-title">
            <ConvAvatar conv={conv} size={36} />
            <span className="list-text"><strong>{title}</strong><span className="muted small">{subtitle}</span></span>
          </div>
        )}
        <button className="icon-btn" onClick={() => setSearchOpen((o) => !o)} title="Search this chat" aria-label="Search this chat" aria-expanded={searchOpen}><SearchIcon /></button>
        <button className={`icon-btn${muted ? ' muted-on' : ''}`} onClick={toggleMute}
          title={muted ? 'Muted: no phone notifications from this chat' : 'Mute this chat'}
          aria-label={muted ? 'Unmute chat' : 'Mute chat'} aria-pressed={muted}>
          <BellIcon off={muted} />
        </button>
        <Link className="icon-btn" to={`/chats/${id}/call?start=1`} title="Voice call" aria-label="Start a voice call"><PhoneIcon /></Link>
        <Link className="icon-btn" to={`/chats/${id}/call?video=1&start=1`} title="Video call" aria-label="Start a video call"><VideoIcon /></Link>
        {conv.kind === 'group' && (
          <Link className="icon-btn" to={`/chats/${id}/info`} aria-label="Group info"><InfoIcon /></Link>
        )}
      </header>
      {searchOpen && <ChatSearch convId={id} nameOf={nameOf} onPick={jump} onClose={() => setSearchOpen(false)} />}
      <PinnedBar pins={pins} onJump={jump} />

      <div className="room-list" ref={listRef} onScroll={onScroll} onClick={(e) => e.target === e.currentTarget && setActive(null)}>
        {hasMore && <button className="btn small load-older" onClick={loadOlder}>Load older messages</button>}
        {messages.length === 0 && <p className="muted center empty-chat">No messages yet. Say hi! 👋</p>}
        {messages.map((m, i) => {
          const prev = messages[i - 1];
          const mine = m.sender_id === me.id;
          const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString();
          const firstOfRun = newDay || !prev || prev.sender_id !== m.sender_id;
          const quoted = m.reply_to ? byId[m.reply_to] : null;
          return (
            <div key={m.id} id={`m-${m.id}`} className={flash === m.id ? 'msg-flash' : undefined}>
              {newDay && <div className="day-sep"><span>{dayLabel(m.created_at)}</span></div>}
              <div className={`msg-row${mine ? ' mine' : ''}${firstOfRun ? ' first' : ''}`}>
                {!mine && showNames && (
                  <span className="msg-avatar">{firstOfRun && <Avatar profile={people[m.sender_id]} size={28} />}</span>
                )}
                <div className="msg-col">
                  {!mine && showNames && firstOfRun && <span className="msg-name">{nameOf(m.sender_id)}</span>}
                  <div className="msg-bubble" onClick={() => setActive(active === m.id ? null : m.id)}>
                    {m.reply_to && (
                      <div className="msg-quote">
                        <strong>{quoted ? nameOf(quoted.sender_id) : 'Reply'}</strong>
                        <span>{quoted ? quoted.body || (quoted.image_path ? '📷 Photo' : '🎬 Reel') : 'Original message'}</span>
                      </div>
                    )}
                    {m.image_path && <ChatImage path={m.image_path} onOpen={setLightbox} />}
                    {m.shared && <SharedReel reelId={m.reel_id} />}
                    {m.gif && <img className="msg-gif" src={m.gif} alt="GIF" loading="lazy" />}
                    {m.audio_path && <VoiceMessage path={m.audio_path} ms={m.audio_ms} />}
                    {m.poll_id && <PollCard pollId={m.poll_id} tick={pollTick[m.poll_id]} myId={me.id} nameOf={nameOf} />}
                    {m.body && !m.gif && !m.audio_path && !m.poll_id && <p className="msg-text"><MentionText text={m.body} /></p>}
                    {m.call && Date.now() - new Date(m.created_at).getTime() < 2 * 60 * 60 * 1000 && (
                      <Link className="btn small primary call-join" to={`/chats/${id}/call${m.call === 'video' ? '?video=1' : ''}`}
                        onClick={(e) => e.stopPropagation()}>
                        Join call
                      </Link>
                    )}
                    {m.game_room_id && (
                      <Link className="btn small primary call-join" to={`/games/room/${m.game_room_id}`}
                        onClick={(e) => e.stopPropagation()}>
                        🎮 Join game room
                      </Link>
                    )}
                    <span className="msg-time">{m.pinned_at && '📌 '}{m.edited_at && 'edited · '}{clockTime(m.created_at)}</span>
                  </div>
                  <ReactionChips byUser={reactions[m.id]} myId={me.id} nameOf={nameOf} onReact={(e) => react(m, e)} />
                  {active === m.id && (
                    <div className="msg-actions">
                      <div className="reaction-picker" role="group" aria-label="React">
                        {REACTIONS.map((e) => {
                          const on = reactions[m.id]?.[me.id] === e;
                          return (
                            <button key={e} type="button" className={on ? 'on' : ''} aria-pressed={on} aria-label={`React ${e}`}
                              onClick={() => react(m, on ? null : e)}>{e}</button>
                          );
                        })}
                      </div>
                      <button className="btn small" onClick={() => { setReplyTo(m); setActive(null); inputRef.current?.focus(); }}>
                        <ReplyIcon /> Reply
                      </button>
                      {canPin && <button className="btn small" onClick={() => togglePin(m)}>📌 {m.pinned_at ? 'Unpin' : 'Pin'}</button>}
                      {mine && isText(m) && <button className="btn small" onClick={() => startEdit(m)}>✏️ Edit</button>}
                      {mine && <button className="btn small danger" onClick={() => remove(m)}><TrashIcon /> Delete</button>}
                    </div>
                  )}
                  {m === lastMsg && seenLabel && <span className="msg-seen">{seenLabel}</span>}
                </div>
              </div>
            </div>
          );
        })}
        {typingLabel && (
          <div className="typing" aria-live="polite">
            <span className="dots"><i /><i /><i /></span> {typingLabel}
          </div>
        )}
      </div>

      {detached && <button type="button" className="btn small back-newest" onClick={backToNewest}>↓ Back to newest</button>}
      <form className="composer" onSubmit={send}>
        {error && <p className="error small">{error}</p>}
        {replyTo && (
          <div className="composer-extra">
            <span className="list-text">
              <strong className="small">Replying to {nameOf(replyTo.sender_id)}</strong>
              <span className="muted small">{replyTo.body || '📷 Photo'}</span>
            </span>
            <button type="button" className="icon-btn" onClick={() => setReplyTo(null)} aria-label="Cancel reply"><CloseIcon /></button>
          </div>
        )}
        {editing && (
          <div className="composer-extra">
            <span className="list-text"><strong className="small">Editing message</strong><span className="muted small">{editing.body}</span></span>
            <button type="button" className="icon-btn" onClick={() => { setEditing(null); setText(''); }} aria-label="Cancel editing"><CloseIcon /></button>
          </div>
        )}
        {pollOpen && <PollComposer convId={id} onDone={pollSent} onClose={() => setPollOpen(false)} />}
        {gifOpen && <GifPicker customerId={me.id} onPick={sendGif} onClose={() => setGifOpen(false)} />}
        {image && (
          <div className="composer-extra">
            <img src={image.preview} alt="" className="composer-thumb" />
            <span className="muted small grow">Photo ready to send</span>
            <button type="button" className="icon-btn" onClick={() => setImage(null)} aria-label="Remove photo"><CloseIcon /></button>
          </div>
        )}
        {recording ? (
          <VoiceRecorder onSend={sendVoice} onCancel={() => setRecording(false)} onError={(t) => { setRecording(false); setError(t); }} />
        ) : (
        <div className="composer-row">
          {!editing && <button type="button" className="icon-btn" onClick={() => fileRef.current.click()} aria-label="Add photo"><ImageIcon /></button>}
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickImage} />
          {!text && !editing && (
            <button type="button" className={`icon-btn${pollOpen ? ' active' : ''}`} onClick={() => { setPollOpen((o) => !o); setGifOpen(false); }} aria-label="New poll"><PollIcon /></button>
          )}
          {gifsEnabled && !text && !editing && (
            <button type="button" className={`icon-btn${gifOpen ? ' active' : ''}`} onClick={() => { setGifOpen((o) => !o); setPollOpen(false); }} aria-label="GIFs"><GifIcon /></button>
          )}
          <MentionField
            as="textarea"
            className="grow"
            only={memberIds}
            ref={inputRef}
            rows={1}
            value={text}
            onChange={onTextChange}
            onKeyDown={onKeyDown}
            placeholder="Message…"
            maxLength={4000}
            aria-label="Message"
          />
          {!text.trim() && !image && !editing && canRecord() ? (
            <button type="button" className="icon-btn send" onClick={() => { setError(''); setGifOpen(false); setPollOpen(false); setRecording(true); }} aria-label="Record a voice message"><MicIcon /></button>
          ) : (
            <button className="icon-btn send" disabled={sending || (!text.trim() && !image && !editing)} aria-label={editing ? 'Save' : 'Send'}><SendIcon /></button>
          )}
        </div>
        )}
      </form>

      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(null)} role="dialog" aria-label="Photo">
          <img src={lightbox} alt="" />
          <button className="icon-btn lightbox-close" aria-label="Close"><CloseIcon /></button>
        </div>
      )}
    </div>
  );
}
