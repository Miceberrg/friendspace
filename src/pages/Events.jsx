import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { roomId, useRoom } from '../lib/rooms';
import { eventTime, upcomingEvents } from '../lib/events';
import Avatar from '../components/Avatar';
import { PlusIcon } from '../components/Icons';

const ANSWERS = [['going', 'Going'], ['maybe', 'Maybe'], ['no', "Can't"]];
const pad = (n) => String(n).padStart(2, '0');
// Value for <input type="datetime-local"> in this phone's own time zone.
const localValue = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

function EventForm({ event, onSaved, onClose }) {
  const [title, setTitle] = useState(event?.title ?? '');
  const [when, setWhen] = useState(event ? localValue(new Date(event.starts_at)) : '');
  const [place, setPlace] = useState(event?.place ?? '');
  const [details, setDetails] = useState(event?.details ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const { error: err } = await supabase.rpc('save_event', {
      p_id: event?.id ?? null, p_room: roomId(), p_title: title, p_starts: new Date(when).toISOString(), p_place: place, p_details: details,
    });
    setBusy(false);
    if (err) return setError(err.message);
    onSaved();
  }
  return (
    <form className="card stack" onSubmit={save}>
      <h3>{event ? 'Change event' : 'New event'}</h3>
      <label>What<input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="Dinner, movie night…" required /></label>
      <label>When<input type="datetime-local" value={when} min={localValue(new Date())} onChange={(e) => setWhen(e.target.value)} required /></label>
      <label>Where (optional)<input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={120} /></label>
      <label>Details (optional)<textarea rows={3} value={details} onChange={(e) => setDetails(e.target.value)} maxLength={1000} /></label>
      {!event && <p className="muted small">Everyone in this room gets a notification. People who say Going or Maybe are reminded a day and an hour before.</p>}
      {error && <p className="error small">{error}</p>}
      <div className="row-buttons">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : event ? 'Save' : 'Create event'}</button>
      </div>
    </form>
  );
}

function EventCard({ event: ev, me, canDelete, onChanged, onEdit, onError }) {
  const [showWho, setShowWho] = useState(false);
  const mine = ev.rsvps.find((r) => r.user_id === me.id)?.status;
  const by = (s) => ev.rsvps.filter((r) => r.status === s);
  const call = async (fn, args) => {
    const { error } = await supabase.rpc(fn, args);
    if (error) return onError(error.message);
    onChanged();
  };
  return (
    <li className="card stack event-card">
      <div>
        <h3>{ev.title}</h3>
        <p><strong>{eventTime(ev.starts_at)}</strong>{ev.place && <> · 📍 {ev.place}</>}</p>
        {ev.details && <p className="event-details">{ev.details}</p>}
        <p className="muted small">by {ev.creator?.display_name || ev.creator?.username || 'someone'}</p>
      </div>
      <div className="row-buttons" role="group" aria-label="Are you going?">
        {ANSWERS.map(([k, label]) => (
          <button key={k} type="button" className={`btn small${mine === k ? ' primary' : ''}`} aria-pressed={mine === k}
            onClick={() => call('rsvp_event', { p_event: ev.id, p_status: mine === k ? null : k })}>
            {label}{by(k).length > 0 && ` · ${by(k).length}`}
          </button>
        ))}
      </div>
      {ev.rsvps.length > 0 && (
        <button type="button" className="poll-foot" onClick={() => setShowWho((x) => !x)}>{showWho ? 'Hide who' : 'See who'}</button>
      )}
      {showWho && ANSWERS.map(([k, label]) => by(k).length > 0 && (
        <div key={k} className="event-who">
          <span className="muted small">{label}</span>
          {by(k).map((r) => <span key={r.user_id} className="event-person"><Avatar profile={r.profile} size={24} /> {r.profile?.display_name || r.profile?.username}</span>)}
        </div>
      ))}
      {canDelete && (
        <div className="row">
          {ev.created_by === me.id && <button type="button" className="btn small" onClick={onEdit}>Change</button>}
          <button type="button" className="btn small danger" onClick={() => confirm(`Delete "${ev.title}"?`) && call('delete_event', { p_event: ev.id })}>Delete</button>
        </div>
      )}
    </li>
  );
}

export default function Events() {
  const { profile: me } = useAuth();
  const { isRoomAdmin } = useRoom();
  const [events, setEvents] = useState(null);
  const [form, setForm] = useState(null); // null | 'new' | an event being changed
  const [error, setError] = useState('');
  const reload = useCallback(() => upcomingEvents().then(setEvents).catch((e) => { setError(e.message); setEvents([]); }), []);
  useEffect(() => { reload(); }, [reload]);
  const saved = () => { setForm(null); setError(''); reload(); };
  return (
    <div className="page narrow">
      <div className="page-head">
        <h2>Events</h2>
        {!form && <button className="btn small primary" onClick={() => setForm('new')}><PlusIcon /> New event</button>}
      </div>
      {form && <EventForm key={form.id ?? 'new'} event={form === 'new' ? null : form} onSaved={saved} onClose={() => setForm(null)} />}
      {error && <p className="error small">{error}</p>}
      {events === null ? <div className="spinner" /> : events.length === 0 ? (
        !form && <p className="muted center">Nothing planned yet. Make the first event!</p>
      ) : (
        <ul className="list events-list">
          {events.map((ev) => (
            <EventCard key={ev.id} event={ev} me={me} canDelete={ev.created_by === me.id || isRoomAdmin || me.is_admin}
              onChanged={saved} onEdit={() => { setForm(ev); window.scrollTo(0, 0); }} onError={setError} />
          ))}
        </ul>
      )}
    </div>
  );
}
