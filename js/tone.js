// Tone of a mantra: what the sound itself did, measured from the raw clip (before any noise removal, which would
// strip the very detail measured here). Nothing is sent anywhere; it runs on the phone in a few milliseconds.
// The aim: learn whether a line that was felt sounds different from one that was only read. The athlete tags
// reps felt or read by ear; these numbers are then compared between the two. No model reads them.
import { S } from './store.js';

const SR = 16000, N = 1024, HOP = 320;          // 64 ms frames every 20 ms at 16 kHz
const LO = Math.floor(SR / 420), HI = Math.ceil(SR / 65), W = N - HI; // pitch search 65–420 Hz
const TOP_HZ = 4000;                            // harmonics counted up to here: a Bluetooth headset mic keeps this much

// The four measures, as the Progress card names them. up: whether a higher number means more ringing tone.
export const MEASURES = [
  { k: 'hnr', more: 'clearer', less: 'less clear', name: 'Clarity', unit: 'dB', up: true, what: 'harmonics above breath and noise' },
  { k: 'harm', more: 'richer', less: 'thinner', name: 'Richness', unit: '%', up: true, what: 'harmonics up to 4 kHz that stand out', pct: true },
  { k: 'wob', more: 'steadier', less: 'shakier', name: 'Wobble', unit: '¢', up: false, what: 'pitch unsteadiness around its own line, in cents' },
  { k: 'ring', more: 'more sustained', less: 'more broken up', name: 'Sounding', unit: '%', up: true, what: 'share of the line that was voiced tone', pct: true },
];

// ---------- decoding to 16 kHz mono ----------
const decodeWith = (ctx, ab) => new Promise((res, rej) => { const p = ctx.decodeAudioData(ab, res, rej); p?.then?.(res, rej); });
async function pcm16k(blob, ctx) {
  const ab = await blob.arrayBuffer();
  try { // an offline context at 16 kHz decodes and resamples in one step
    const Off = globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
    return (await decodeWith(new Off(1, 1, SR), ab.slice(0))).getChannelData(0);
  } catch { /* some engines refuse 16 kHz; decode at the device rate and decimate */ }
  const buf = await decodeWith(ctx, ab), x = buf.getChannelData(0), f = buf.sampleRate / SR, out = new Float32Array(Math.floor(x.length / f));
  for (let i = 0; i < out.length; i++) { const a = Math.floor(i * f), b = Math.max(a + 1, Math.floor((i + 1) * f)); let s = 0; for (let j = a; j < b; j++) s += x[j]; out[i] = s / (b - a); }
  return out;
}

// ---------- FFT (radix 2, in place) ----------
const HANN = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
function spectrumDb(frame) {
  const re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < N; i++) re[i] = frame[i] * HANN[i];
  for (let i = 1, j = 0; i < N; i++) { let b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; } }
  for (let len = 2; len <= N; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < N; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const p = i + k, q = p + len / 2, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  const db = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) db[i] = 10 * Math.log10(re[i] * re[i] + im[i] * im[i] + 1e-12);
  return db;
}

// Pitch by normalised autocorrelation; r near 1 is a clean periodic tone, and r/(1-r) is the harmonics-to-noise ratio.
function pitch(f) {
  let e0 = 0; for (let i = 0; i < W; i++) e0 += f[i] * f[i];
  if (e0 <= 0) return null;
  const r = new Float64Array(HI + 2);
  for (let t = LO - 1; t <= HI + 1; t++) {
    let xy = 0, e1 = 0;
    for (let i = 0; i < W; i++) { const b = f[i + t]; xy += f[i] * b; e1 += b * b; }
    r[t] = e1 > 0 ? xy / Math.sqrt(e0 * e1) : 0;
  }
  let best = LO; for (let t = LO; t <= HI; t++) if (r[t] > r[best]) best = t;
  // the shortest lag nearly as strong as the best one is the period (a lag of two periods often scores a hair higher)
  for (let t = LO; t < best; t++) if (r[t] >= 0.9 * r[best] && r[t] >= r[t - 1] && r[t] >= r[t + 1]) { best = t; break; }
  const a = r[best - 1], b = r[best], c = r[best + 1], d = a - 2 * b + c, off = d < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / d)) : 0;
  return { f0: SR / (best + off), r: b };
}

// How many of the harmonics up to TOP_HZ stand clear of the valleys beside them, as a share of how many there could be.
function richness(db, f0) {
  const df = SR / N, half = Math.max(1, Math.round(0.2 * f0 / df)), K = Math.floor(TOP_HZ / f0);
  const peak = c => { let m = -1e9; for (let i = Math.max(0, c - half); i <= Math.min(db.length - 1, c + half); i++) m = Math.max(m, db[i]); return m; };
  const dip = c => { let m = 1e9; for (let i = Math.max(0, c - half); i <= Math.min(db.length - 1, c + half); i++) m = Math.min(m, db[i]); return m; };
  let n = 0;
  for (let k = 1; k <= K; k++) {
    const p = peak(Math.round(k * f0 / df)), v = (dip(Math.round((k - 0.5) * f0 / df)) + dip(Math.round((k + 0.5) * f0 / df))) / 2;
    if (p - v >= 8) n++;
  }
  return K ? n / K : 0;
}
const median = a => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = x => Math.round(x * 10) / 10, r2 = x => Math.round(x * 100) / 100;

// The measures for one clip of 16 kHz samples, or null when there was too little voiced sound to say anything.
export function analyse(x) {
  const frames = [];
  for (let i = 0; i + N <= x.length; i += HOP) {
    const f = x.subarray(i, i + N); let s = 0; for (let j = 0; j < N; j++) s += f[j] * f[j];
    frames.push({ i, rms: Math.sqrt(s / N) });
  }
  if (frames.length < 8) return null;
  const rs = frames.map(f => f.rms), top = Math.max(...rs), floor = [...rs].sort((a, b) => a - b)[Math.floor(rs.length * 0.1)];
  const thr = Math.max(top * 0.06, floor * 2), loud = rs.map(v => v > thr);
  const a = loud.indexOf(true), b = loud.lastIndexOf(true);
  if (a < 0 || b - a < 6) return null;
  const span = frames.slice(a, b + 1);
  for (const fr of span) {
    if (fr.rms <= thr) continue;
    const p = pitch(x.subarray(fr.i, fr.i + N));
    if (p && p.r >= 0.5) { fr.f0 = p.f0; fr.r = Math.min(0.999, p.r); }
  }
  const voiced = span.filter(f => f.f0);
  if (voiced.length < 8) return null;
  const f0 = median(voiced.map(f => f.f0));
  // drop octave slips before measuring steadiness and harmonics
  for (const f of voiced) if (Math.abs(1200 * Math.log2(f.f0 / f0)) > 900) f.f0 = 0;
  const good = voiced.filter(f => f.f0);
  const hnr = median(good.map(f => 10 * Math.log10(f.r / (1 - f.r))));
  const harm = good.reduce((s, f) => s + richness(spectrumDb(x.subarray(f.i, f.i + N)), f.f0), 0) / good.length;
  // wobble: how far each frame's pitch sits from the smooth line through its neighbours (intonation is the line; this is the shake around it)
  const res = [];
  for (let k = 2; k < span.length - 2; k++) {
    const w = span.slice(k - 2, k + 3); if (!w.every(f => f.f0)) continue;
    const c = w.map(f => 1200 * Math.log2(f.f0 / 100)), m = c.reduce((s, v) => s + v, 0) / 5;
    res.push(Math.abs(c[2] - m));
  }
  return { hnr: r1(hnr), harm: r2(harm), wob: res.length ? r1(median(res)) : null, ring: r2(good.length / span.length), f0: Math.round(f0), dur: r1(span.length * HOP / SR) };
}

// Blob from the recorder → measures, stamped with time and microphone. Never throws: a failed measure is just missing.
export async function measureTone(clip, ctx) {
  try {
    const t = analyse(await pcm16k(clip.blob, ctx));
    return t && { ...t, at: Date.now(), mic: micKey(clip.mic) };
  } catch (e) { console.warn('tone', e); return null; }
}
// Each microphone colours the sound its own way, so every comparison is made within one microphone.
export const micKey = label => { const l = String(label || '').trim(); return !l || /iphone|built-?in|default|internal|^microphone$/i.test(l) ? 'phone' : l.slice(0, 40); };

// ---------- the log ----------
// Every measured mantra, oldest first: { at, hnr, harm, wob, ring, f0, dur, mic, felt, line }.
export function toneLog() {
  const out = [];
  for (const w of [...S.workouts, S.active].filter(Boolean)) {
    for (const e of w.exercises || []) for (const s of e.sets || []) if (s.tone) out.push({ ...s.tone, felt: s.felt || null });
    for (const t of w.cardio?.mantra?.tones || []) if (t.hnr != null) out.push(t);
  }
  for (const t of S.activeCardio?.tones || []) if (t.hnr != null) out.push(t);
  return out.sort((a, b) => a.at - b.at);
}
const MIN_BASE = 8;
// Where this rep sits among your earlier reps on the same mic: 0–100 per measure (50 = your usual), plus the mean of
// the four with wobble turned around (less wobble counts as more ringing). null until there are MIN_BASE earlier reps.
export function toneVsUsual(t, log = toneLog()) {
  const base = log.filter(x => x.mic === t.mic && x.at < t.at).slice(-80);
  if (base.length < MIN_BASE) return { learning: base.length, need: MIN_BASE };
  const pr = {};
  for (const m of MEASURES) {
    const v = t[m.k], xs = base.map(x => x[m.k]).filter(x => x != null);
    if (v == null || xs.length < MIN_BASE) continue;
    const below = xs.filter(x => x < v).length + xs.filter(x => x === v).length / 2;
    pr[m.k] = Math.round(100 * (m.up ? below : xs.length - below) / xs.length);
  }
  const v = Object.values(pr);
  return { pr, index: v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null, n: base.length };
}

// Felt against read: how far apart the two are on each measure, and whether the sound alone can tell them apart.
export function feltVsRead(log = toneLog()) {
  const mics = {}; for (const t of log) if (t.felt) mics[t.mic] = (mics[t.mic] || 0) + 1;
  const mic = Object.entries(mics).sort((a, b) => b[1] - a[1])[0]?.[0];
  const all = log.filter(t => t.mic === mic), tagged = all.filter(t => t.felt === 'felt' || t.felt === 'read');
  const felt = tagged.filter(t => t.felt === 'felt'), read = tagged.filter(t => t.felt === 'read');
  const out = { mic, felt: felt.length, read: read.length, untagged: all.length - tagged.length, measures: [] };
  if (felt.length < 3 || read.length < 3) return out;
  const mean = a => a.reduce((s, v) => s + v, 0) / a.length, sd = a => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length - 1)); };
  const scale = {};
  for (const m of MEASURES) {
    const f = felt.map(t => t[m.k]).filter(v => v != null), r = read.map(t => t[m.k]).filter(v => v != null);
    if (f.length < 3 || r.length < 3) continue;
    const pooled = Math.sqrt(((f.length - 1) * sd(f) ** 2 + (r.length - 1) * sd(r) ** 2) / (f.length + r.length - 2)) || 1;
    scale[m.k] = { mu: mean(all.map(t => t[m.k]).filter(v => v != null)), s: sd(all.map(t => t[m.k]).filter(v => v != null)) || 1 };
    out.measures.push({ ...m, felt: mean(f), read: mean(r), d: (mean(f) - mean(r)) / pooled });
  }
  // Leave-one-out nearest-centroid: hide each tagged rep, average the rest of each kind, see which average it sits nearer.
  if (felt.length >= 5 && read.length >= 5) {
    const ks = Object.keys(scale), z = t => ks.map(k => t[k] == null ? 0 : (t[k] - scale[k].mu) / scale[k].s);
    const zs = tagged.map(t => ({ felt: t.felt, z: z(t) })), cen = (rows) => ks.map((_, i) => rows.reduce((s, r) => s + r.z[i], 0) / rows.length);
    const dist = (a, b) => a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0);
    let right = 0;
    zs.forEach((row, i) => {
      const rest = zs.filter((_, j) => j !== i), cf = cen(rest.filter(r => r.felt === 'felt')), cr = cen(rest.filter(r => r.felt === 'read'));
      if ((dist(row.z, cf) < dist(row.z, cr) ? 'felt' : 'read') === row.felt) right++;
    });
    out.guess = { right, of: zs.length, chance: Math.round(100 * Math.max(felt.length, read.length) / zs.length) };
  }
  return out;
}
