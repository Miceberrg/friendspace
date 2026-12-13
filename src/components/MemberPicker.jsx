import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import Avatar from './Avatar';

// List of members with a filter box.
// mode="multi": checkboxes (selected = array of ids). mode="single": tap calls onPick(profile).
export default function MemberPicker({ mode = 'multi', selected = [], onChange, onPick, exclude = [] }) {
  const [all, setAll] = useState(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    supabase
      .from('profiles')
      .select('id, username, display_name, avatar_path')
      .order('display_name')
      .then(({ data }) => setAll(data ?? []));
  }, []);

  if (!all) return <div className="spinner" />;
  const term = q.trim().toLowerCase();
  const list = all.filter(
    (p) =>
      !exclude.includes(p.id) &&
      (!term || p.username.includes(term) || (p.display_name || '').toLowerCase().includes(term)),
  );

  const toggle = (id) =>
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <div>
      <input className="search-input" type="search" placeholder="Search members" value={q}
        onChange={(e) => setQ(e.target.value)} autoCapitalize="none" autoCorrect="off" aria-label="Search members" />
      {list.length === 0 && <p className="muted center">No one to show.</p>}
      <ul className="list">
        {list.map((p) => (
          <li key={p.id}>
            {mode === 'multi' ? (
              <label className="list-row pick-row">
                <Avatar profile={p} size={44} />
                <span className="list-text">
                  <strong>{p.display_name || p.username}</strong>
                  <span className="muted small">@{p.username}</span>
                </span>
                <input type="checkbox" checked={selected.includes(p.id)} onChange={() => toggle(p.id)} />
              </label>
            ) : (
              <button type="button" className="list-row plain" onClick={() => onPick(p)}>
                <Avatar profile={p} size={44} />
                <span className="list-text">
                  <strong>{p.display_name || p.username}</strong>
                  <span className="muted small">@{p.username}</span>
                </span>
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
