import { Link } from 'react-router-dom';
import { convTitle, useChats } from '../lib/chats';
import { useAuth } from '../lib/auth';
import { shortTime } from '../lib/format';
import { ConvAvatar } from '../components/Avatar';
import { PlusIcon } from '../components/Icons';
import StatusBar from '../components/StatusBar';

function preview(c, myId) {
  if (!c.last_sender_id) return c.kind === 'everyone' ? 'Say hi to everyone 👋' : 'No messages yet';
  const who = c.last_sender_id === myId ? 'You: ' : '';
  return who + (c.last_body?.trim() || (c.last_has_image ? '📷 Photo' : c.last_sender_id ? '🎬 Shared a reel' : ''));
}

export default function Chats() {
  const { conversations } = useChats();
  const { profile } = useAuth();

  return (
    <div className="page">
      <div className="page-head">
        <h2>Chats</h2>
        <div className="row-buttons">
          <Link to="/chats/new" className="btn small">New message</Link>
          <Link to="/chats/new-group" className="btn small"><PlusIcon /> Group</Link>
        </div>
      </div>

      <StatusBar />

      {conversations === null ? (
        <div className="spinner" />
      ) : (
        <ul className="list">
          {conversations.map((c) => (
            <li key={c.id}>
              <Link to={`/chats/${c.id}`} className={`list-row chat-row${c.unread ? ' unread' : ''}`}>
                <ConvAvatar conv={c} size={52} />
                <span className="list-text">
                  <strong>{convTitle(c)}</strong>
                  <span className="muted small">{preview(c, profile.id)}</span>
                </span>
                <span className="chat-meta">
                  {c.last_sender_id && <span className="muted small">{shortTime(c.last_message_at)}</span>}
                  {c.unread > 0 && <span className="count">{c.unread > 99 ? '99+' : c.unread}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
