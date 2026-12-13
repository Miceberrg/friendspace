import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { openDm } from '../lib/chats';
import Avatar from '../components/Avatar';

function formatBirthday(dateStr) {
  // Show day + month only (not the year) for privacy and readability.
  const d = new Date(`${dateStr}T00:00:00`);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
}

export default function Profile() {
  const { username } = useParams();
  const { profile: me } = useAuth();
  const navigate = useNavigate();
  const [person, setPerson] = useState(undefined);
  const [details, setDetails] = useState(null);

  useEffect(() => {
    let alive = true;
    setPerson(undefined);
    setDetails(null);
    (async () => {
      const { data } = await supabase.from('profiles').select('*').eq('username', username).maybeSingle();
      if (!alive) return;
      setPerson(data ?? null);
      if (data) {
        const { data: d } = await supabase.rpc('get_profile_details', { p_id: data.id });
        if (alive) setDetails(d?.[0] ?? null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [username]);

  if (person === undefined) return <div className="page"><div className="spinner" /></div>;
  if (person === null) return <div className="page"><p className="muted center">No member called @{username}.</p></div>;

  const isMe = person.id === me.id;
  // Keep my own header fresh right after editing.
  const p = isMe ? me : person;

  return (
    <div className="page">
      <section className="profile-head">
        <Avatar profile={p} size={96} />
        <div className="profile-info">
          <h2>{p.display_name || p.username}</h2>
          <p className="muted">@{p.username}{p.is_admin && <span className="badge">admin</span>}</p>
        </div>
      </section>

      {p.bio && <p className="bio">{p.bio}</p>}

      {(details?.birthdate || details?.gender) && (
        <ul className="facts">
          {details.birthdate && <li>🎂 {formatBirthday(details.birthdate)}</li>}
          {details.gender && <li>{details.gender}</li>}
        </ul>
      )}

      <div className="row-buttons">
        {isMe ? (
          <Link className="btn" to="/settings">Edit profile</Link>
        ) : (
          <button
            className="btn primary"
            onClick={async () => {
              try {
                navigate(`/chats/${await openDm(person.id)}`);
              } catch (err) {
                alert(err.message);
              }
            }}
          >
            Message
          </button>
        )}
      </div>

      <div className="empty-grid muted">Posts will show up here (Phase 3).</div>
    </div>
  );
}
