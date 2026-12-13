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

function pickVideoMime() {
  const options = [
    'video/mp4;codecs=avc1.42E01F,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return options.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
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

  // Video picture from the canvas + sound routed silently through Web Audio.
  const stream = canvas.captureStream(30);
  let audioCtx;
  try {
    audioCtx = new AudioContext();
    const src = audioCtx.createMediaElementSource(video);
    const dest = audioCtx.createMediaStreamDestination();
    src.connect(dest);
    dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    await audioCtx.resume();
  } catch {
    /* no sound track or not allowed: video only */
  }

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
      if (recorder.state === 'recording') recorder.pause();
    } else {
      if (recorder.state === 'paused') recorder.resume();
      video.play().catch(() => {});
    }
  };

  recorder.start(250);
  await video.play();
  document.addEventListener('visibilitychange', onVisibility);
  if (document.hidden) onVisibility();
  const timer = setInterval(draw, 1000 / 30);
  draw();
  video.onended = finish;
  await done;
  clearInterval(timer);
  document.removeEventListener('visibilitychange', onVisibility);
  audioCtx?.close();
  URL.revokeObjectURL(url);

  const type = mime.split(';')[0];
  return { blob: new Blob(chunks, { type }), durationMs: Math.round(Math.min(length, video.currentTime || length) * 1000) };
}
