// Mantra echo: the clip that just passed the check, isolated from the room and played back on a loop through the set.
// Noise removal is RNNoise running on the phone (124 KB of WebAssembly): free, offline, a few milliseconds a clip.
const SR = 48000, FRAME = 480; // RNNoise works on 10 ms frames of 48 kHz mono

let rnp;
const rnnoise = () => rnp || (rnp = import('./vendor/rnnoise/rnnoise.js').then(m => m.default({ locateFile: f => new URL('./vendor/rnnoise/' + f, import.meta.url).href })).catch(e => { rnp = null; throw e; }));

// Recorded blob → AudioBuffer: 48 kHz mono, room noise removed, silence trimmed, level evened out.
export async function cleanClip(blob, ctx) {
  const raw = await ctx.decodeAudioData(await blob.arrayBuffer());
  const len = Math.ceil(raw.duration * SR), off = new OfflineAudioContext(1, len, SR);
  const src = off.createBufferSource(); src.buffer = raw; src.connect(off.destination); src.start(); // downmixes and resamples
  let pcm = (await off.startRendering()).getChannelData(0);
  const vad = [];
  try {
    const M = await rnnoise(), st = M._rnnoise_create(), buf = M._malloc(FRAME * 4), o = buf >> 2, out = new Float32Array(pcm.length);
    for (let i = 0; i + FRAME <= pcm.length; i += FRAME) {
      for (let k = 0; k < FRAME; k++) M.HEAPF32[o + k] = pcm[i + k] * 32768; // RNNoise expects 16-bit scale
      vad.push(M._rnnoise_process_frame(st, buf, buf));
      for (let k = 0; k < FRAME; k++) out[i + k] = M.HEAPF32[o + k] / 32768;
    }
    M._free(buf); M._rnnoise_destroy(st); pcm = out;
  } catch (e) { console.warn('rnnoise unavailable, playing the clip as recorded', e); }
  // Trim to the speech: RNNoise also says, frame by frame, how likely it is that someone is talking.
  let a = 0, b = pcm.length;
  if (vad.length) {
    const first = vad.findIndex(p => p > 0.6), last = vad.length - 1 - [...vad].reverse().findIndex(p => p > 0.6);
    if (first >= 0) { a = Math.max(0, first - 8) * FRAME; b = Math.min(pcm.length, (last + 20) * FRAME); }
  }
  const clip = pcm.slice(a, b);
  let peak = 0; for (const v of clip) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0 ? Math.min(8, 0.9 / peak) : 1, fade = Math.min(480, clip.length >> 2);
  for (let i = 0; i < clip.length; i++) clip[i] *= gain * Math.min(1, i / fade, (clip.length - 1 - i) / fade);
  const outBuf = ctx.createBuffer(1, clip.length, SR); outBuf.copyToChannel(clip, 0);
  return outBuf;
}

// Play now, then again every gapSec after each play ends, until the returned stop() is called.
export function loopClip(buffer, ctx, gapSec = 5) {
  let node = null, timer = 0, live = true;
  const play = () => {
    if (!live) return;
    if (ctx.state === 'suspended') ctx.resume();
    node = ctx.createBufferSource(); node.buffer = buffer;
    const g = ctx.createGain(); g.gain.value = 1; node.connect(g); g.connect(ctx.destination);
    node.onended = () => { if (live) timer = setTimeout(play, gapSec * 1000); };
    node.start();
  };
  play();
  return () => { live = false; clearTimeout(timer); try { node?.stop(); } catch { /* already ended */ } };
}

// ---------- playback through an <audio> element ----------
// Web Audio is suspended the moment the app goes to the background; a media element keeps playing
// (the iPhone build declares background audio). The clip and its gap are baked into one looping file,
// so the loop needs no timers while the app is in the background.
function wav(chans, rate) {
  const n = chans[0].length, b = new DataView(new ArrayBuffer(44 + n * 2)), str = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, chans[0][i])) * 0x7fff, true);
  return new Blob([b], { type: 'audio/wav' });
}
const els = {};
const el = k => els[k] || (els[k] = Object.assign(new Audio(), { preload: 'auto', playsInline: true }));
const SILENT = () => URL.createObjectURL(wav([new Float32Array(2400)], 24000));
// A browser only lets a media element play after a tap has played it once; call from a tap.
export function unlockAudio() {
  for (const k of ['echo', 'chime']) { const a = el(k); if (a.dataset.ok) continue; a.dataset.ok = 1; a.src = SILENT(); a.play().then(() => a.pause()).catch(() => { delete a.dataset.ok; }); }
}
// Loops buffer + gapSec of silence. Returns { stop, first } where first resolves when the first
// playthrough of the words has ended. Falls back to Web Audio if the element is refused.
export async function echoPlayer(buffer, ctx, gapSec = 5) {
  const rate = buffer.sampleRate, words = buffer.getChannelData(0), out = new Float32Array(words.length + Math.round(gapSec * rate));
  out.set(words);
  const a = el('echo'), url = URL.createObjectURL(wav([out], rate)), dur = buffer.duration * 1000;
  a.pause(); if (a.src.startsWith('blob:')) URL.revokeObjectURL(a.src);
  a.src = url; a.loop = true; a.currentTime = 0;
  try { await a.play(); }
  catch { const stop = loopClip(buffer, ctx, gapSec); return { stop, first: new Promise(r => setTimeout(r, dur)) }; }
  let done = false;
  return { stop: () => { if (done) return; done = true; a.pause(); a.loop = false; }, first: new Promise(r => setTimeout(r, dur + 80)) };
}
// Three short tones, through a media element so it is heard with the app in the background too.
let chimeUrl = '';
export function chime(ctx) {
  const rate = 24000;
  if (!chimeUrl) {
    const d = new Float32Array(Math.round(rate * 0.7));
    for (const t0 of [0, 0.22, 0.44]) for (let i = 0; i < rate * 0.18; i++) { const t = i / rate; d[Math.round(t0 * rate) + i] += Math.sin(2 * Math.PI * 880 * t) * 0.3 * Math.exp(-t * 18); }
    chimeUrl = URL.createObjectURL(wav([d], rate));
  }
  const a = el('chime'); a.loop = false; a.src = chimeUrl; a.currentTime = 0;
  return a.play().then(() => true).catch(() => {
    if (!ctx) return false; // fall back to Web Audio (foreground only)
    [0, 0.22, 0.44].forEach(t => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination); g.gain.setValueAtTime(0.25, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + t + 0.18); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.2); });
    return true;
  });
}
