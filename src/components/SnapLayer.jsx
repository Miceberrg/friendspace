import { useRef } from 'react';

// Caption + stickers drawn on top of a snap. Positions are fractions (0–1) of the 9:16 frame,
// sizes scale with the frame width, so a snap looks the same on every screen.
// In the editor, pass onMove/onSelect to let people drag things around.
export default function SnapLayer({ caption, captionY = 0.72, stickers = [], editable = false,
  selected = -1, onSelect, onMove, onCaptionMove, onCaptionTap }) {
  const drag = useRef(null);

  const start = (e, kind, index) => {
    if (!editable) return;
    e.stopPropagation();
    const frame = e.currentTarget.closest('.snap-frame').getBoundingClientRect();
    drag.current = { kind, index, frame, moved: false, x0: e.clientX, y0: e.clientY };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    if (kind === 'sticker') onSelect?.(index);
  };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0) > 4) d.moved = true;
    const x = Math.min(1, Math.max(0, (e.clientX - d.frame.left) / d.frame.width));
    const y = Math.min(1, Math.max(0, (e.clientY - d.frame.top) / d.frame.height));
    if (d.kind === 'sticker') onMove?.(d.index, x, y);
    else onCaptionMove?.(Math.min(0.94, Math.max(0.04, y)));
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    if (d && !d.moved && d.kind === 'caption') onCaptionTap?.();
  };

  return (
    <div className={`snap-layer${editable ? ' editable' : ''}`} onPointerMove={move} onPointerUp={end} onPointerCancel={end}
      onPointerDown={(e) => editable && e.target === e.currentTarget && onSelect?.(-1)}>
      {stickers.map((s, i) => (
        <div
          key={i}
          className={`snap-sticker${s.t === 'gif' ? ' gif' : ''}${editable && selected === i ? ' selected' : ''}`}
          style={{ left: `${s.x * 100}%`, top: `${s.y * 100}%`, '--s': s.s }}
          onPointerDown={(e) => start(e, 'sticker', i)}
        >
          {s.t === 'gif' ? <img src={s.v} alt="" draggable={false} /> : s.v}
        </div>
      ))}
      {caption && (
        <div className="snap-caption" style={{ top: `${captionY * 100}%` }} onPointerDown={(e) => start(e, 'caption')}>
          {caption}
        </div>
      )}
    </div>
  );
}
