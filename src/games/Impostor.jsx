import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import Avatar from '../components/Avatar';
import { fetchGame, impostorClue, impostorGuess, impostorSkip, impostorVote, pname } from '../lib/games';

// Impostor: everyone gets the same secret word except one player, who only sees the category.
// Two rounds of one-word clues (typed, in turn), then everyone votes. If the impostor gets the
// most votes they still win by guessing the word. A tie or the wrong person = impostor wins.

export default function Impostor({ game, setGame, me, isHost }) {
  const [secret, setSecret] = useState(null);
  const [show, setShow] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const s = game.state ?? {};
  const players = game.players;
  const byId = Object.fromEntries(players.map((p) => [p.user_id, p.profile]));
  const playing = players.some((p) => p.user_id === me.id);

  useEffect(() => {
    if (!playing) return;
    supabase.from('game_secrets').select('data').eq('game_id', game.id).maybeSingle()
      .then(({ data }) => setSecret(data?.data ?? null));
  }, [game.id, playing]);

  const act = async (fn) => {
    setErr('');
    setBusy(true);
    try {
      await fn();
      setText('');
      setGame(await fetchGame(game.id));
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const order = s.order ?? [];
  const turnUser = s.phase === 'clues' ? order[s.turn] : null;
  const myTurn = turnUser === me.id;
  const voted = new Set(s.voted ?? []);
  const done = s.phase === 'done' || game.status !== 'active';
  const accusedName = s.accused ? pname(byId[s.accused]) : '';

  return (
    <div className="impostor">
      <div className="muted small center">🕵️ Impostor · category <strong>{s.category}</strong> · round {Math.min(s.round ?? 1, s.rounds ?? 2)} of {s.rounds ?? 2}</div>

      {playing && !done && (
        <button type="button" className={`imp-secret card${show ? ' open' : ''}`} onClick={() => setShow((v) => !v)}>
          {!show ? <span>👆 Tap to see your secret (hide it from people next to you)</span>
            : secret?.impostor ? (
              <span><b className="imp-you">You are the IMPOSTOR 🕵️</b><br />You don&apos;t know the word. The category is <b>{secret.category}</b> — blend in!</span>
            ) : secret ? (
              <span>The secret word is<br /><b className="imp-word">{secret.word}</b></span>
            ) : <span>…</span>}
        </button>
      )}

      <ol className="imp-order">
        {order.map((uid, i) => {
          const clues = (s.clues ?? []).filter((c) => c.u === uid);
          return (
            <li key={uid} className={`${turnUser === uid ? 'turn' : ''}${s.impostor === uid ? ' was-imp' : ''}`}>
              <Avatar profile={byId[uid]} size={34} />
              <span className="imp-who">
                <strong>{pname(byId[uid])}{uid === me.id && ' (you)'}{s.impostor === uid && ' 🕵️'}</strong>
                <span className="imp-clues">
                  {clues.length ? clues.map((c, k) => <i key={k}>{c.t}</i>) : <span className="muted small">{turnUser === uid ? 'thinking…' : '—'}</span>}
                </span>
              </span>
              {s.phase === 'vote' && voted.has(uid) && <span className="muted small">voted ✓</span>}
              {s.phase === 'vote' && playing && uid !== me.id && (
                <button className="btn small" disabled={busy} onClick={() => act(() => impostorVote(game.id, uid))}>Vote</button>
              )}
              {done && s.votes && (() => { const v = Object.values(s.votes).filter((t) => t === uid).length; return <span className="muted small">{v} {v === 1 ? "vote" : "votes"}</span>; })()}
              <span className="sr-only">{i + 1}</span>
            </li>
          );
        })}
      </ol>

      {s.phase === 'clues' && !done && (
        myTurn ? (
          <form className="imp-form" onSubmit={(e) => { e.preventDefault(); if (text.trim()) act(() => impostorClue(game.id, text)); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={30} autoFocus
              placeholder="Your clue (one word is best)" aria-label="Your clue" />
            <button className="btn primary" disabled={busy || !text.trim()}>Send</button>
          </form>
        ) : <p className="center muted">Waiting for <strong>{pname(byId[turnUser])}</strong> to give a clue…</p>
      )}
      {s.phase === 'vote' && !done && (
        <p className="center">{playing ? (voted.has(me.id) ? 'Vote sent — you can still change it until everyone has voted.' : <strong>Who is the impostor? Tap Vote next to them.</strong>) : 'Players are voting…'}
          <span className="muted small"> ({voted.size}/{players.length} voted)</span></p>
      )}
      {s.phase === 'guess' && !done && (
        s.accused === me.id ? (
          <form className="imp-form" onSubmit={(e) => { e.preventDefault(); if (text.trim()) act(() => impostorGuess(game.id, text)); }}>
            <p className="center"><strong>You were caught!</strong> Guess the word to steal the win:</p>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={40} autoFocus placeholder={`A ${s.category} word`} aria-label="Your guess" />
            <button className="btn primary" disabled={busy || !text.trim()}>Guess</button>
          </form>
        ) : <p className="center"><strong>{accusedName}</strong> was voted out — and they ARE the impostor! They get one guess at the word…</p>
      )}

      {done && game.status === 'finished' && (
        <div className="card imp-end center">
          <p className="imp-word-end">The word was <b>{s.word}</b></p>
          <p>The impostor was <b>{pname(byId[s.impostor])}</b>{s.impostor === me.id && ' (you)'}.</p>
          <p>{
            game.end_reason === 'guessed' ? `They were caught but guessed "${s.guess}" — impostor wins! 🕵️`
              : game.end_reason === 'caught' ? `Caught${s.guess ? ` — they guessed "${s.guess}"` : ''}. Everyone else wins! 🎉`
                : game.end_reason === 'tie' ? 'The vote was a tie — impostor wins! 🕵️'
                  : `Everyone voted for ${accusedName} — wrong person! Impostor wins! 🕵️`
          }</p>
        </div>
      )}
      {game.status === 'cancelled' && <p className="center muted">This game was ended.</p>}
      {err && <p className="error center small">{err}</p>}

      {isHost && !done && (
        <div className="row-buttons center">
          <button className="btn small" disabled={busy} onClick={() => act(() => impostorSkip(game.id))}>
            {s.phase === 'clues' ? `Skip ${pname(byId[turnUser])}'s turn` : s.phase === 'vote' ? 'Close the vote now' : 'End the guess'}
          </button>
        </div>
      )}
    </div>
  );
}
