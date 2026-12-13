// Call sounds, made in code with Web Audio (no sound files to download or license).
// ring()     — incoming call: a bright three-note chime, repeating, plus vibration on Android.
// ringback() — caller waiting for someone to join: a soft "tuuu… tuuu…".
// Both return a stop() function. Phones only play sound after the person has tapped the page
// at least once (unlockAudio in media.js); if not allowed, the incoming-call screen still shows.
import { unlockAudio } from './media';

function tone(ctx, out, freq, start, length, volume = 0.25, type = 'sine') {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(volume, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, start + length);
  osc.connect(gain).connect(out);
  osc.start(start);
  osc.stop(start + length + 0.05);
}

function loop(pattern, everyMs, vibrate) {
  const ctx = unlockAudio();
  let out = null;
  if (ctx) {
    out = ctx.createGain();
    out.gain.value = 1;
    out.connect(ctx.destination);
    ctx.resume?.().catch(() => {});
  }
  const play = () => {
    if (ctx && out && ctx.state === 'running') pattern(ctx, out, ctx.currentTime + 0.05);
    if (vibrate) navigator.vibrate?.(vibrate);
  };
  play();
  const timer = setInterval(play, everyMs);
  return () => {
    clearInterval(timer);
    navigator.vibrate?.(0);
    try { out?.disconnect(); } catch { /* already gone */ }
  };
}

export function ring() {
  return loop((ctx, out, t) => {
    // E5 – G#5 – B5, twice
    [0, 0.9].forEach((o) => {
      tone(ctx, out, 659.25, t + o, 0.35, 0.22, 'triangle');
      tone(ctx, out, 830.61, t + o + 0.15, 0.35, 0.22, 'triangle');
      tone(ctx, out, 987.77, t + o + 0.3, 0.5, 0.22, 'triangle');
    });
  }, 2600, [600, 300, 600]);
}

export function ringback() {
  return loop((ctx, out, t) => {
    tone(ctx, out, 425, t, 1.2, 0.08);
  }, 4000, null);
}
