import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import Avatar from '../components/Avatar';
import { BackIcon } from '../components/Icons';
import {
  GAME_ICONS, GAME_NAMES, cancelTournament, decideMatch, fetchTournament, joinTournament, leaveTournament, pname,
  startTournament, timeLabel,
} from '../lib/games';

// One knockout tournament: players, join/leave/start, and the bracket round by round.
export default function TournamentPage() {
  const { id } = useParams();
  const { profile: me } = useAuth();
  const [t, setT] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const load = useCallback(() => fetchTournament(id).then(setT).catch(() => setT(null)), [id]);
  useEffect(() => {
    load();
    const ch = supabase.channel(`tournament:${id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tournaments', filter: `id=eq.${id}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tournament_matches', filter: `tournament_id=eq.${id}` }, load)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tournament_players', filter: `tournament_id=eq.${id}` }, load)
      .subscribe();
    const onVisible = () => !document.hidden && load();
    document.addEventListener('visibilitychange', onVisible);
    return () => { supabase.removeChannel(ch); document.removeEventListener('visibilitychange', onVisible); };
  }, [id, load]);

  const act = async (fn, confirmText) => {
    if (confirmText && !window.confirm(confirmText)) return;
    setErr('');
    setBusy(true);
    try { await fn(); await load(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  };

  const head = (
    <div className="page-head">
      <Link to="/games?s=tournaments" className="icon-btn" aria-label="Back to tournaments"><BackIcon /></Link>
      <h2>🏆 {t?.name ?? 'Tournament'}</h2>
      <span />
    </div>
  );
  if (t === undefined) return <div className="page narrow">{head}<div className="spinner" /></div>;
  if (t === null) return <div className="page narrow">{head}<p className="muted center">This tournament isn&apos;t available.</p></div>;

  const people = Object.fromEntries(t.players.map((p) => [p.user_id, p.profile]));
  const isOrganiser = t.created_by === me.id;
  const imIn = t.players.some((p) => p.user_id === me.id);
  const rounds = [...new Set(t.matches.map((m) => m.round))].sort((a, b) => a - b);
  const champ = t.winner_id ? people[t.winner_id] : null;
  const myMatch = t.status === 'running'
    ? t.matches.find((m) => m.round === t.round && !m.winner_id && (m.p1 === me.id || m.p2 === me.id)) : null;

  return (
    <div className="page narrow tournament-page">
      {head}
      <p className="muted small">
        {GAME_ICONS[t.kind]} {GAME_NAMES[t.kind]} · {timeLabel(t)} · knockout · {t.players.length}/{t.max_players} players
        {t.status === 'running' && ` · round ${t.round}`}
      </p>

      {champ && (
        <div className="card t-champion">
          <span aria-hidden>🏆</span>
          <Avatar profile={champ} size={48} />
          <span><strong>{pname(champ)}</strong> won the tournament!</span>
        </div>
      )}
      {t.status === 'cancelled' && <p className="card muted center">This tournament was cancelled.</p>}
      {myMatch?.game_id && (
        <Link className="btn primary full" to={`/games/${myMatch.game_id}`}>
          ▶ Play your round {t.round} match vs {pname(people[myMatch.p1 === me.id ? myMatch.p2 : myMatch.p1])}
        </Link>
      )}

      {t.status === 'open' && (
        <div className="card stack">
          <p className="small">{isOrganiser
            ? 'Share this with friends in the room. Start when everyone is in (at least 3 players).'
            : 'Join now — the organiser starts it when everyone is in.'}</p>
          <div className="row-buttons">
            {!imIn && <button className="btn primary" disabled={busy || t.players.length >= t.max_players} onClick={() => act(() => joinTournament(t.id))}>
              {t.players.length >= t.max_players ? 'Full' : 'Join'}</button>}
            {imIn && !isOrganiser && <button className="btn" disabled={busy} onClick={() => act(() => leaveTournament(t.id))}>Leave</button>}
            {isOrganiser && <button className="btn primary" disabled={busy || t.players.length < 3}
              onClick={() => act(() => startTournament(t.id), `Start with ${t.players.length} players? Nobody can join after this.`)}>
              Start ({t.players.length} players)</button>}
            {isOrganiser && <button className="btn danger" disabled={busy} onClick={() => act(() => cancelTournament(t.id), 'Cancel this tournament?')}>Cancel</button>}
          </div>
        </div>
      )}
      {err && <p className="error small">{err}</p>}

      {rounds.length > 0 && (
        <section className="section">
          <h3>Bracket</h3>
          <div className="t-bracket">
            {rounds.map((r) => {
              const ms = t.matches.filter((m) => m.round === r).sort((a, b) => a.slot - b.slot);
              const final = r === rounds[rounds.length - 1] && ms.length === 1 && ms[0].p2;
              return (
                <div key={r} className="t-round">
                  <h4 className="small muted">{final ? 'Final' : `Round ${r}`}</h4>
                  {ms.map((m) => (
                    <Match key={m.id} m={m} people={people} me={me} canDecide={isOrganiser && t.status === 'running'}
                      busy={busy} onDecide={(w) => act(() => decideMatch(m.id, w), `Put ${pname(people[w])} through to the next round? The game in progress stops without points.`)} />
                  ))}
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="section">
        <h3>Players</h3>
        <ul className="list">
          {t.players.map((p) => (
            <li key={p.user_id}>
              <Link className="list-row" to={`/u/${p.profile?.username}`}>
                <Avatar profile={p.profile} size={36} />
                <span className="list-text">
                  <strong>{pname(p.profile)}{p.user_id === t.created_by && ' 👑'}</strong>
                  <span className="muted small">{p.user_id === t.winner_id ? '🏆 Champion' : p.out_round ? `Out in round ${p.out_round}` : t.status === 'running' ? 'Still in' : ''}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      {isOrganiser && t.status === 'running' && (
        <p className="center"><button className="link-btn small" disabled={busy} onClick={() => act(() => cancelTournament(t.id), 'Cancel this tournament? Games in progress stop.')}>Cancel tournament</button></p>
      )}
    </div>
  );
}

function Match({ m, people, me, canDecide, busy, onDecide }) {
  const [deciding, setDeciding] = useState(false);
  const row = (uid) => (
    <div className={`t-player${m.winner_id && m.winner_id === uid ? ' won' : m.winner_id ? ' lost' : ''}${uid === me.id ? ' me' : ''}`}>
      <Avatar profile={people[uid]} size={22} />
      <span>{uid ? pname(people[uid]) : '—'}</span>
      {deciding && <button type="button" className="btn small" disabled={busy} onClick={() => onDecide(uid)}>Wins</button>}
    </div>
  );
  if (!m.p2) {
    return (
      <div className="t-match card">
        {row(m.p1)}
        <span className="muted small">Free pass to the next round</span>
      </div>
    );
  }
  return (
    <div className="t-match card">
      {row(m.p1)}
      {row(m.p2)}
      <div className="t-match-foot small">
        {m.game_id && <Link to={`/games/${m.game_id}`}>{m.winner_id ? 'See game' : (m.p1 === me.id || m.p2 === me.id) ? '▶ Play' : '👀 Watch'}</Link>}
        {m.games_played > 1 && <span className="muted">{m.games_played - 1} draw{m.games_played > 2 ? 's' : ''} replayed</span>}
        {m.decided_by === 'host' && <span className="muted">decided by organiser</span>}
        {m.decided_by === 'draws' && <span className="muted">coin flip after draws</span>}
        {canDecide && !m.winner_id && (
          <button type="button" className="link-btn" onClick={() => setDeciding((d) => !d)}>{deciding ? 'Close' : 'Decide…'}</button>
        )}
      </div>
    </div>
  );
}
