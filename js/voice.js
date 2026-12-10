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
