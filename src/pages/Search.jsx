import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import Avatar from '../components/Avatar';

export default function Search() {
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);

  useEffect(() => {
    // Wait a moment after typing stops, then search.
    const t = setTimeout(async () => {
      // Remove characters that have special meaning in the search filter.
      const term = q.trim().replace(/[%_,()*\\]/g, ' ').trim();
      let query = supabase
        .from('profiles')
        .select('id, username, display_name, avatar_path, bio')
        .order('display_name')
        .limit(50);
      if (term) query = query.or(`username.ilike.%${term}%,display_name.ilike.%${term}%`);
      const { data } = await query;
      setResults(data ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className="page">
      <input
        className="search-input"
        type="search"
        placeholder="Search by name or username"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoCapitalize="none"
        autoCorrect="off"
        aria-label="Search members"
      />
      {results === null ? (
        <div className="spinner" />
      ) : results.length === 0 ? (
        <p className="muted center">No one found.</p>
      ) : (
        <ul className="list">
          {results.map((p) => (
            <li key={p.id}>
              <Link to={`/u/${p.username}`} className="list-row">
                <Avatar profile={p} size={48} />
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
