import { useEffect, useRef, useState } from 'react';
import { fetchGifs } from '../lib/gifs';
import { CloseIcon } from './Icons';

// Panel above the chat box: trending GIFs, or search results as you type. Tap one to send it.
export default function GifPicker({ customerId, onPick, onClose, kind = 'gifs' }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const [page, setPage] = useState(1);
  const [hasNext, setHasNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  useEffect(() => { inputRef.current?.focus(); }, []);

  // New search (debounced so we don't spend the hourly limit on every key press)
  useEffect(() => {
    let alive = true;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const r = await fetchGifs({ q: q.trim(), page: 1, customerId, kind });
        if (!alive) return;
        setItems(r.items); setHasNext(r.hasNext); setPage(1); setError('');
      } catch (err) {
        if (alive) { setItems([]); setError(err.message); }
      }
      if (alive) setLoading(false);
    }, q ? 450 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [q, customerId, kind]);

  async function more() {
    setLoading(true);
    try {
      const r = await fetchGifs({ q: q.trim(), page: page + 1, customerId, kind });
      setItems((cur) => [...cur, ...r.items.filter((x) => !cur.some((c) => c.id === x.id))]);
      setHasNext(r.hasNext); setPage(page + 1);
    } catch (err) { setError(err.message); }
    setLoading(false);
  }

  return (
    <div className="gif-picker">
      <div className="gif-top">
        <input ref={inputRef} className="input" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Search KLIPY" aria-label="Search GIFs" />
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close GIFs"><CloseIcon /></button>
      </div>
      <div className="gif-grid">
        {items.map((g) => (
          <button type="button" key={g.id} className="gif-cell" onClick={() => onPick(g)} title={g.title}>
            <img src={g.thumb.url} alt={g.title} loading="lazy" />
          </button>
        ))}
        {!loading && !error && items.length === 0 && <p className="muted small">Nothing found.</p>}
        {error && <p className="error small">{error}</p>}
      </div>
      <div className="gif-foot">
        {hasNext && !loading && <button type="button" className="btn small" onClick={more}>More</button>}
        {loading && <span className="muted small">Loading…</span>}
        <span className="muted small gif-credit">Powered by KLIPY</span>
      </div>
    </div>
  );
}
