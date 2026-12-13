import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { uploadChatImage, useChats } from '../lib/chats';
import { useSignedUrl } from '../lib/storage';
import { clockTime, dayLabel } from '../lib/format';
import Avatar, { ConvAvatar } from '../components/Avatar';
import { BackIcon, CloseIcon, ImageIcon, InfoIcon, PhoneIcon, ReplyIcon, SendIcon, TrashIcon } from '../components/Icons';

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
  const [error, setError] = useState('');
  const [lightbox, setLightbox] = useState(null);

  const listRef = useRef(null);
  const fileRef = useRef(null);
  const inputRef = useRef(null);
  const nearBottom = useRef(true);
  const keepScroll = useRef(null); // used when loading older messages
  const readTimer = useRef(null);

  const markRead = useCallback(() => {
    clearTimeout(readTimer.current);
    readTimer.current = setTimeout(async () => {
      await supabase.rpc('mark_read', { c: id });
      refreshInbox();
    }, 400);
  }, [id, refreshInbox]);

  const loadMembers = useCallback(async () => {
    const { data } = await supabase.from('conversation_members').select('user_id').eq('conversation_id', id);
    const ids = (data ?? []).map((m) => m.user_id);
    if (!ids.includes(me.id)) setConv(null); // I was removed from this group
    setMemberIds(ids);
  }, [id, me.id]);

  const addMessage = useCallback((m) => {
    setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
  }, []);

  // Initial load.
  useEffect(() => {
    let alive = true;
    setConv(undefined);
    setMessages([]);
    setReplyTo(null);
    setActive(null);
    nearBottom.current = true;
    (async () => {
      const { data: c } = await supabase.from('conversations').select('*').eq('id', id).maybeSingle();
      if (!alive) return;
      if (!c) return setConv(null);
      const [{ data: profs }, { data: msgs }] = await Promise.all([
        supabase.from('profiles').select('id, username, display_name, avatar_path'),
        supabase.from('messages').select('*').eq('conversation_id', id).order('id', { ascending: false }).limit(PAGE),
      ]);
      if (!alive) return;
      setPeople(Object.fromEntries((profs ?? []).map((p) => [p.id, p])));
      setMessages((msgs ?? []).reverse());
      setHasMore((msgs ?? []).length === PAGE);
      await loadMembers();
      setConv(c);
      markRead();
    })();
    return () => {
      alive = false;
    };
  }, [id, loadMembers, markRead]);

  // Live updates for this conversation.
  useEffect(() => {
    const channel = supabase
      .channel(`room:${id}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'messages', filter: `conversation_id=eq.${id}` },
        ({ new: m }) => {
          addMessage(m);
          if (m.sender_id !== me.id && document.visibilityState === 'visible') markRead();
        })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, ({ old }) => {
        setMessages((prev) => prev.filter((x) => x.id !== old.id));
      })
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'conversation_members', filter: `conversation_id=eq.${id}` },
        loadMembers)
      .subscribe();
    const onVisible = () => document.visibilityState === 'visible' && markRead();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      supabase.removeChannel(channel);
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(readTimer.current);
    };
  }, [id, me.id, addMessage, markRead, loadMembers]);

  // Scrolling: stay at the bottom for new messages, keep position when loading older ones.
  useLayoutEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (keepScroll.current != null) {
      el.scrollTop = el.scrollHeight - keepScroll.current;
      keepScroll.current = null;
    } else if (nearBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, conv]);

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
    setMessages((prev) => [...(data ?? []).reverse(), ...prev]);
    setHasMore((data ?? []).length === PAGE);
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
    try {
      const image_path = image ? await uploadChatImage(id, me.id, image.file) : null;
      const { data, error: err } = await supabase
        .from('messages')
        .insert({ conversation_id: id, sender_id: me.id, body, image_path, reply_to: replyTo?.id ?? null })
        .select()
        .single();
      if (err) throw err;
      nearBottom.current = true;
      addMessage(data);
      setText('');
      setImage(null);
      setReplyTo(null);
      refreshInbox();
    } catch (err) {
      setError(err.message || 'Message not sent.');
    }
    setSending(false);
    inputRef.current?.focus();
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
    if (m.image_path) await supabase.storage.from('chat-media').remove([m.image_path]);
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
  const byId = Object.fromEntries(messages.map((m) => [m.id, m]));
  const nameOf = (uid) => (uid === me.id ? 'You' : people[uid]?.display_name || people[uid]?.username || 'Former member');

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
        <button className="icon-btn" disabled title="Calls are coming in Phase 6" aria-label="Call (coming soon)"><PhoneIcon /></button>
        {conv.kind === 'group' && (
          <Link className="icon-btn" to={`/chats/${id}/info`} aria-label="Group info"><InfoIcon /></Link>
        )}
      </header>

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
            <div key={m.id}>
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
                        <span>{quoted ? quoted.body || '📷 Photo' : 'Original message'}</span>
                      </div>
                    )}
                    {m.image_path && <ChatImage path={m.image_path} onOpen={setLightbox} />}
                    {m.body && <p className="msg-text">{m.body}</p>}
                    <span className="msg-time">{clockTime(m.created_at)}</span>
                  </div>
                  {active === m.id && (
                    <div className="msg-actions">
                      <button className="btn small" onClick={() => { setReplyTo(m); setActive(null); inputRef.current?.focus(); }}>
                        <ReplyIcon /> Reply
                      </button>
                      {mine && <button className="btn small danger" onClick={() => remove(m)}><TrashIcon /> Delete</button>}
                    </div>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>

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
        {image && (
          <div className="composer-extra">
            <img src={image.preview} alt="" className="composer-thumb" />
            <span className="muted small grow">Photo ready to send</span>
            <button type="button" className="icon-btn" onClick={() => setImage(null)} aria-label="Remove photo"><CloseIcon /></button>
          </div>
        )}
        <div className="composer-row">
          <button type="button" className="icon-btn" onClick={() => fileRef.current.click()} aria-label="Add photo"><ImageIcon /></button>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickImage} />
          <textarea
            ref={inputRef}
            rows={1}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Message…"
            maxLength={4000}
            aria-label="Message"
          />
          <button className="icon-btn send" disabled={sending || (!text.trim() && !image)} aria-label="Send"><SendIcon /></button>
        </div>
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
