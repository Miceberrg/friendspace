import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import Avatar from '../components/Avatar';

// Placeholder home. The feed and stories arrive in Phase 3.
export default function Home() {
  const { profile } = useAuth();
  const [members, setMembers] = useState([]);

  useEffect(() => {
    supabase
      .from('profiles')
      .select('id, username, display_name, avatar_path')
      .order('created_at', { ascending: true })
      .then(({ data }) => setMembers(data ?? []));
  }, []);

  return (
    <div className="page">
      <h2>Hi {profile.display_name || profile.username} 👋</h2>

      <div className="member-strip" aria-label="Members">
        {members.map((m) => (
          <Link key={m.id} to={`/u/${m.username}`} className="member-chip">
            <Avatar profile={m} size={60} />
            <span className="small">{m.id === profile.id ? 'You' : m.display_name || m.username}</span>
          </Link>
        ))}
      </div>

      <div className="card">
        <p><strong>{members.length}</strong> {members.length === 1 ? 'member' : 'members'} so far.</p>
        <p className="muted">Posts, stories and reels are coming in the next phases.</p>
        <div className="row-buttons">
          <Link className="btn primary" to="/chats">Open chats</Link>
          {!profile.avatar_path && <Link className="btn" to="/settings">Add a profile picture</Link>}
        </div>
      </div>
    </div>
  );
}
