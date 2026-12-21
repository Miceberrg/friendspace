// Shrink images in the browser before upload, to stay inside the free storage tier.
// Returns a Blob (WebP if the browser supports it, otherwise JPEG).
export async function compressImage(file, { maxSize = 1080, quality = 0.8 } = {}) {
  if (!file.type.startsWith('image/')) throw new Error('Please pick an image file');

  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  canvas.getContext('2d').drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  const toBlob = (type) => new Promise((res) => canvas.toBlob(res, type, quality));
  let blob = await toBlob('image/webp');
  if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg');
  return blob;
}

// Square crop from the centre (for profile pictures).
export async function compressAvatar(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const side = Math.min(bitmap.width, bitmap.height);
  const out = Math.min(512, side);
  const canvas = document.createElement('canvas');
  canvas.width = out;
  canvas.height = out;
  canvas
    .getContext('2d')
    .drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, out, out);
  bitmap.close?.();
  const toBlob = (type) => new Promise((res) => canvas.toBlob(res, type, 0.85));
  let blob = await toBlob('image/webp');
  if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg');
  return blob;
}

// Like compressImage, but also returns the final width/height (for post layout).
export async function compressImageInfo(file, opts) {
  const blob = await compressImage(file, opts);
  const bmp = await createImageBitmap(blob);
  const info = { blob, width: bmp.width, height: bmp.height };
  bmp.close?.();
  return info;
}

export function pickVideoMime() {
  const options = [
    'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return options.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
}

// ---------- Sound for video shrinking ----------
// Phones only let a page make sound (even silently, for recording) after a tap. If the sound engine
// starts later — after the video was picked and loaded — it can stay switched off and the reel is
// recorded SILENT. So: call unlockAudio() at the start of the tap handler (Share / Add story),
// before any `await`.
let sharedAudio;
export function unlockAudio() {
  try {
    sharedAudio ??= new (window.AudioContext || window.webkitAudioContext)();
    if (sharedAudio.state !== 'running') sharedAudio.resume().catch(() => {});
  } catch { /* no Web Audio */ }
  return sharedAudio;
}

async function audioReady(ctx) {
  if (ctx.state === 'running') return true;
  await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 1200))]);
  return ctx.state === 'running';
}

// Shrink a video in the browser: max `maxSeconds` long (longer clips are cut),
// short side max `maxShort` px (720p), ~1.5 Mbit/s. Takes about as long as the clip plays.
// Returns { blob, durationMs }. `onProgress(0..1)` reports progress.
export async function compressVideo(file, { maxSeconds = 15, maxShort = 720, bitrate = 1_500_000, onProgress } = {}) {
  if (!file.type.startsWith('video/')) throw new Error('Please pick a video file');
  const mime = pickVideoMime();
  if (!mime) throw new Error("This browser can't process videos. Try Chrome, Edge or Safari.");

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.src = url;
  video.playsInline = true;
  video.preload = 'auto';
  await new Promise((res, rej) => {
    video.onloadedmetadata = res;
    video.onerror = () => rej(new Error("Couldn't read that video. Try another one."));
  });
  const length = Math.min(video.duration || maxSeconds, maxSeconds);

  const scale = Math.min(1, maxShort / Math.min(video.videoWidth, video.videoHeight));
  const w = Math.round((video.videoWidth * scale) / 2) * 2;
  const h = Math.round((video.videoHeight * scale) / 2) * 2;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Video picture from the canvas. Sound: decoded straight from the original file and played
  // (silently, into the recorder only) in step with the video. This works the same on iPhone and
  // Android, unlike capturing the <video> element's sound, which iPhones often record as silence.
  const stream = canvas.captureStream(30);
  const audioCtx = unlockAudio();
  let soundBuf = null;
  let soundDest = null;
  let soundSrc = null;
  if (audioCtx) {
    soundBuf = await file.arrayBuffer()
      .then((b) => new Promise((ok, no) => audioCtx.decodeAudioData(b, ok, no)))
      .catch(() => null); // no sound track in the video: record picture only
    if (soundBuf) {
      if (!(await audioReady(audioCtx))) {
        URL.revokeObjectURL(url);
        throw new Error("Your phone didn't allow sound yet. Tap the button again.");
      }
      soundDest = audioCtx.createMediaStreamDestination();
      soundDest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    }
  }
  video.muted = true; // the sound we record comes from soundBuf, so the phone stays quiet
  const startSound = () => {
    if (!soundBuf) return;
    soundSrc = audioCtx.createBufferSource();
    soundSrc.buffer = soundBuf;
    soundSrc.connect(soundDest);
    soundSrc.start(0, Math.min(video.currentTime, soundBuf.duration));
  };
  const stopSound = () => {
    try { soundSrc?.stop(); } catch { /* already stopped */ }
    soundSrc?.disconnect();
    soundSrc = null;
  };

  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitrate, audioBitsPerSecond: 96_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((res) => (recorder.onstop = res));

  // Frames are drawn on a timer (not requestAnimationFrame, which stops when the page isn't
  // being painted). If the page is hidden (user switched tab/app), pause and continue later,
  // otherwise the result would freeze or skip.
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    if (recorder.state !== 'inactive') recorder.stop();
    video.pause();
    stopSound();
  };
  const draw = () => {
    if (finished || recorder.state !== 'recording') return;
    ctx.drawImage(video, 0, 0, w, h);
    onProgress?.(Math.min(1, video.currentTime / length));
    if (video.currentTime >= length || video.ended) finish();
  };
  const onVisibility = () => {
    if (finished) return;
    if (document.hidden) {
      video.pause();
      stopSound();
      if (recorder.state === 'recording') recorder.pause();
    } else {
      if (recorder.state === 'paused') recorder.resume();
      video.play().then(startSound).catch(() => {});
    }
  };

  recorder.start(250);
  await video.play();
  startSound();
  document.addEventListener('visibilitychange', onVisibility);
  if (document.hidden) onVisibility();
  const timer = setInterval(draw, 1000 / 30);
  draw();
  video.onended = finish;
  await done;
  clearInterval(timer);
  document.removeEventListener('visibilitychange', onVisibility);
  stopSound(); // the shared sound engine stays on for the next video
  URL.revokeObjectURL(url);

  const type = mime.split(';')[0];
  return { blob: new Blob(chunks, { type }), durationMs: Math.round(Math.min(length, video.currentTime || length) * 1000) };
}
