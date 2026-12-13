import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { roomId, roomProfiles } from '../lib/rooms';
import { useAuth } from '../lib/auth';
import Avatar from './Avatar';

// @mentions. Usernames are 3–20 of a-z 0-9 _ . (same rule as signup).
// The database (migration 009) finds the same @names and sends the notifications.
const MENTION_RE = /(^|[^a-z0-9_.])@([a-z0-9_.]{3,20})/gi;

// ---------- Showing text: @names become links to the profile ----------
export function MentionText({ text }) {
  if (!text || !text.includes('@')) return text ?? null;
  const out = [];
  let last = 0;
  for (const m of text.matchAll(MENTION_RE)) {
    const at = m.index + m[1].length;
    let name = m[2].toLowerCase();
    let end = at + 1 + m[2].length;
    if (name.endsWith('.')) { name = name.replace(/\.+$/, ''); end = at + 1 + name.length; } // "@sara." at end of a sentence
    if (name.length < 3) continue;
    out.push(text.slice(last, at));
    out.push(
      <Link key={at} className="mention" to={`/u/${name}`} onClick={(e) => e.stopPropagation()}>
        @{name}
      </Link>,
    );
    last = end;
  }
  out.push(text.slice(last));
  return out;
}

// ---------- People in the current room, loaded once per room and shared ----------
const membersCache = new Map(); // room id -> list
const membersPromise = new Map();
function loadMembers(room) {
  if (!membersPromise.has(room)) {
    membersPromise.set(room, roomProfiles().order('username')
      .then(({ data }) => { membersCache.set(room, data ?? []); return data ?? []; })
      .catch(() => { membersPromise.delete(room); return []; }));
  }
  return membersPromise.get(room);
}

// ---------- Typing: an input/textarea that suggests people after "@" ----------
// Use like a normal <input>/<textarea>; `as` picks which. `only` = list of user ids allowed in the
// suggestions (e.g. the members of a group chat). onChange gets a normal-looking event.
export const MentionField = forwardRef(function MentionField(
  { as = 'input', value, onChange, onKeyDown, only, className, ...rest }, ref,
) {
  const { profile: me } = useAuth();
  const fieldRef = useRef(null);
  useImperativeHandle(ref, () => fieldRef.current);
  const room = roomId();
  const [members, setMembers] = useState(membersCache.get(room) ?? []);
  const [query, setQuery] = useState(null); // text typed after "@", or null when not mentioning
  const [sel, setSel] = useState(0);

  useEffect(() => { if (room) loadMembers(room).then(setMembers); }, [room]);

  function detect(el) {
    const before = el.value.slice(0, el.selectionStart ?? el.value.length);
    const m = before.match(/(^|[^a-z0-9_.])@([a-z0-9_.]{0,20})$/i);
    setQuery(m ? m[2].toLowerCase() : null);
    setSel(0);
  }

  const matches = query === null ? [] : members
    .filter((p) => p.id !== me.id && (!only || only.includes(p.id)))
    .filter((p) => !query || p.username.includes(query) || (p.display_name || '').toLowerCase().includes(query))
    .sort((a, b) => (b.username.startsWith(query) - a.username.startsWith(query)))
    .slice(0, 6);

  function pick(p) {
    const el = fieldRef.current;
    const caret = el.selectionStart ?? value.length;
    const before = value.slice(0, caret).replace(/@([a-z0-9_.]{0,20})$/i, `@${p.username} `);
    const next = before + value.slice(caret).replace(/^\s+/, '');
    onChange({ target: { value: next } });
    setQuery(null);
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(before.length, before.length); });
  }

  function keyDown(e) {
    if (matches.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => (s + 1) % matches.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => (s - 1 + matches.length) % matches.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(matches[sel]); return; }
      if (e.key === 'Escape') { e.preventDefault(); setQuery(null); return; }
    }
    onKeyDown?.(e);
  }

  const Field = as;
  return (
    <div className={`mention-wrap ${className ?? ''}`}>
      <Field
        ref={fieldRef}
        value={value}
        onChange={(e) => { onChange(e); detect(e.target); }}
        onKeyDown={keyDown}
        onClick={(e) => detect(e.target)}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
        {...rest}
      />
      {matches.length > 0 && (
        <ul className="mention-list" role="listbox">
          {matches.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === sel}>
              {/* onMouseDown so the text box doesn't lose focus first */}
              <button type="button" className={i === sel ? 'active' : ''} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>
                <Avatar path={p.avatar_path} name={p.display_name || p.username} size={28} />
                <span className="list-text">
                  <strong className="small">{p.display_name || p.username}</strong>
                  <span className="muted small">@{p.username}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
