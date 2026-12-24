import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { roomId } from '../lib/rooms';
import { useSignedUrl } from '../lib/storage';
import { eventTime, upcomingEvents } from '../lib/events';
import { CalendarIcon } from './Icons';

const ago = (m) => (m >= 12 ? `${m / 12} year${m === 12 ? '' : 's'} ago today` : `${m} month${m === 1 ? '' : 's'} ago today`);

function Memory({ m }) {
  const url = useSignedUrl(m.kind === 'reel' ? 'reels' : 'posts', m.media_path);
  return (
    <Link to={m.kind === 'reel' ? `/reels/${m.id}` : `/p/${m.id}`} className="memory">
      {url ? <img src={url} alt="" /> : <span className="memory-blank" />}
      <span className="memory-when">{ago(m.months)}</span>
      <span className="memory-by">{m.kind === 'reel' && '🎬 '}{m.username}</span>
    </Link>
  );
}

// Next event + "on this day" memories, above the feed.
export default function HomeExtras() {
  const [next, setNext] = useState(undefined);
  const [memories, setMemories] = useState([]);
  useEffect(() => {
    let on = true;
    upcomingEvents(1).then((r) => on && setNext(r[0] ?? null)).catch(() => {});
    supabase.rpc('get_memories', { p_room: roomId() }).then(({ data }) => on && setMemories(data ?? []));
    return () => { on = false; };
  }, []);
  return (
    <>
      {next !== undefined && (
        <Link to="/events" className="event-strip">
          <CalendarIcon />
          <span className="list-text">
            <strong>{next ? next.title : 'Events'}</strong>
            <span className="muted small">{next ? `${eventTime(next.starts_at)}${next.place ? ` · ${next.place}` : ''}` : 'Plan something with your friends'}</span>
          </span>
          <span className="muted" aria-hidden>›</span>
        </Link>
      )}
      {memories.length > 0 && (
        <section className="memories">
          <h3>Memories</h3>
          <div className="memories-row">{memories.map((m) => <Memory key={`${m.kind}${m.id}`} m={m} />)}</div>
        </section>
      )}
    </>
  );
}
