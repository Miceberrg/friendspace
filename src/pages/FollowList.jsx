import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { followList } from '../lib/follows';
import Avatar from '../components/Avatar';

// /u/:username/followers and /u/:username/following
export default function FollowList({ which }) {
  const { username } = useParams();
  const [people, setPeople] = useState(null);

  useEffect(() => {
    let alive = true;
    setPeople(null);
    (async () => {
      const { data: p } = await supabase.from('profiles').select('id').eq('username', username).maybeSingle();
      const list = p ? await followList(p.id, which).catch(() => []) : [];
      if (alive) setPeople(list);
    })();
    return () => { alive = false; };
  }, [username, which]);

  return (
    <div className="page narrow">
      <div className="row-buttons follow-tabs">
        <Link className={`btn small${which === 'followers' ? ' primary' : ''}`} to={`/u/${username}/followers`} replace>Followers</Link>
        <Link className={`btn small${which === 'following' ? ' primary' : ''}`} to={`/u/${username}/following`} replace>Following</Link>
      </div>
      {people === null ? <div className="spinner" /> : people.length === 0 ? (
        <p className="muted center">{which === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'}</p>
      ) : (
        <ul className="list">
          {people.map((p) => (
            <li key={p.id}>
              <Link to={`/u/${p.username}`} className="list-row">
                <Avatar profile={p} size={44} />
                <span className="list-text">
                  <strong>{p.display_name || p.username}</strong>
                  <span className="muted small">@{p.username}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
