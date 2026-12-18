// Mantra gate: before a set, the athlete says a line out loud; the phone hears it, OpenRouter transcribes it,
// and the set unlocks when what was heard matches. Clips are a few seconds, so a call costs about $0.00001.
import { S } from './store.js';
import { spent } from './ai.js';
import { micReset } from './native.js';

const API = 'https://openrouter.ai/api/v1/audio/transcriptions';
export const MANTRA_MODEL = 'qwen/qwen3-asr-0.6b';   // cheapest and fastest that heard it right in testing
const BACKUP_MODEL = 'openai/whisper-large-v3-turbo';  // same price, slower; used if the first is down

// The line for this set: the set's own, else the lift's, else the athlete's default.
export const mantraFor = (e, s) => voiced(String(s?.mantra?.trim() || e?.mantra?.trim() || S.mantra.text || '').trim());

// "Say it as: You …": first person turned to second, as a coach would say it to you.
// Self-talk research leans this way (talking to yourself by name or as "you" steadies performance under pressure);
// it is the athlete's choice, so the line is converted on the fly and nothing stored changes.
const YOU = [[/\bI am\b/g, 'you are'], [/\bI'm\b/g, "you're"], [/\bI was\b/g, 'you were'], [/\bI'll\b/g, "you'll"], [/\bI've\b/g, "you've"], [/\bI'd\b/g, "you'd"],
  [/\bI\b/g, 'you'], [/\bmyself\b/gi, 'yourself'], [/\bmine\b/gi, 'yours'], [/\bmy\b/gi, 'your'], [/\bme\b/gi, 'you'], [/\bam I\b/g, 'are you']];
export function voiced(line) {
  if (S.mantra.voice !== 'you' || !line) return line;
  let t = String(line).replace(/[’‘]/g, "'");
  for (const [re, to] of YOU) t = t.replace(re, to);
  return t.replace(/(^|[.!?]\s+)([a-z])/g, (_, a, b) => a + b.toUpperCase());
}
export const needsMantra = (e, s) => !!(S.mantra.on && s && !s.done && !s.said && mantraFor(e, s));

// ---------- matching ----------
const CONTRACT = [[/\bi'?ll\b/g, 'i will'], [/\bi'?m\b/g, 'i am'], [/\bwon'?t\b/g, 'will not'], [/\bcan'?t\b/g, 'cannot'], [/\bcan not\b/g, 'cannot'],
  [/\b(\w+)n'?t\b/g, '$1 not'], [/\b(\w+)'re\b/g, '$1 are'], [/\b(\w+)'ve\b/g, '$1 have'], [/\b(\w+)'d\b/g, '$1 would'], [/\b(\w+)'ll\b/g, '$1 will'], [/\bit'?s\b/g, 'it is'], [/\bgonna\b/g, 'going to']];
export function normalize(t) {
  t = String(t).toLowerCase().replace(/[’‘`]/g, "'").replace(/<\|[^|]*\|>|\[[^\]]*\]/g, ' ');
  for (const [re, to] of CONTRACT) t = t.replace(re, to);
  return t.replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}
function lev(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
// Forgiving on accent and transcription slips, strict about meaning: the words have to come in order, with
// filler allowed around them ("okay, I will do this"), at most one slipped word in five, and "won't" never passes for "will".
const same = (x, w) => x === w || (w.length > 3 && x.length > 3 && lev(x, w) <= 1);
export function matches(heard, target) {
  const h = normalize(heard).split(' ').filter(Boolean), t = normalize(target).split(' ').filter(Boolean);
  if (!t.length) return true;
  if (!h.length) return false;
  // Edit distance in words between the target and the best-matching stretch of what was heard.
  let prev = new Array(h.length + 1).fill(0);
  for (let i = 1; i <= t.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (same(h[j - 1], t[i - 1]) ? 0 : 1));
    prev = cur;
  }
  return Math.min(...prev) <= Math.floor(t.length / 5);
}

// ---------- recording: stops on its own after you finish speaking ----------
const pickMime = () => ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'].find(m => globalThis.MediaRecorder?.isTypeSupported?.(m)) || '';
const fmtOf = mime => /mp4|aac|m4a/.test(mime) ? 'mp4' : /ogg/.test(mime) ? 'ogg' : /wav/.test(mime) ? 'wav' : 'webm';

let current = null; // one capture at a time
export const listening = () => !!current;
export function cancelListen() { current?.abort(); }
const DEAD = 'dead';
// iOS 17+: say what the audio is for. Recording first; back to playback once the mic is released, so the
// echo and chimes come out of the speaker, not the earpiece, and keep the playback route in the background.
const session = t => { try { if (navigator.audioSession && navigator.audioSession.type !== t) navigator.audioSession.type = t; } catch { /* older iOS */ } };
// After the app has been in the background, iOS can hand the mic back dead (perfect digital silence, which no real
// room gives), and with Bluetooth headphones it stayed dead until the headset was reconnected. So the first listen
// after a trip away first resets the phone's audio route (micReset, the app's own plugin), and a mic that comes back
// dead anyway is reset and opened once more. Still dead: say so, rather than "didn't catch anything".
let away = false;
export const markAway = () => { away = true; };
async function settle(ms) { // cancellable pause while the route settles
  let stop = false; const wait = { abort: () => { stop = true; } }; current = wait;
  await new Promise(x => setTimeout(x, ms)); if (current === wait) current = null;
  return !stop;
}
export async function record(opts = {}) {
  current?.abort();
  if (away) { away = false; if (await micReset() && !(await settle(300))) return null; }
  let r = await recordOnce(opts);
  if (r === DEAD) {
    const reset = await micReset();
    if (!(await settle(reset ? 400 : 250))) return null;
    r = await recordOnce(opts);
    if (r === DEAD) throw new Error('The mic came back silent. Tap Try again. If it stays silent, turn the headphones off and on.');
  }
  return r;
}

// Resolves to { blob, format, mic, lat } (mic: the input's name, e.g. a headset; lat: ms from the mic going live to the
// first sound, null when it could not listen) once speech has started and then gone quiet, or null if nobody spoke.
// ctx: an AudioContext already unlocked by a tap. iOS keeps a context made outside a tap suspended, and a
// suspended one reads silence; without a running one, record a fixed few seconds instead of listening for the end.
// words: how many words the line has. Speech is never cut before a slow-ish reading of it would end,
// pauses up to quietMs are allowed, and onReady fires only once the mic is really recording.
function recordOnce({ onLevel, onReady, ctx: shared, words = 4, quietMs = 1200, waitMs = 7000 } = {}) {
  const minSpeech = 400 + words * 380, maxMs = Math.max(9000, 2500 + words * 900), blindMs = Math.max(3500, 1500 + words * 550);
  if (!navigator.mediaDevices?.getUserMedia || !globalThis.MediaRecorder) return Promise.reject(new Error('This browser cannot record audio.'));
  return new Promise((resolve, reject) => {
    let stream, rec, ctx, src, own = false, raf, timer, done = false, spoke = false, lastLoud = 0, t0 = 0, peak = 0, firstLoud = 0;
    const chunks = [], me = {};
    const cleanup = () => { cancelAnimationFrame(raf); clearTimeout(timer); try { src?.disconnect(); if (own) ctx?.close(); } catch { /* closed */ } stream?.getTracks().forEach(t => t.stop()); if (current === me) current = null; session('playback'); };
    // Keeping: wait for the recorder's last data, but never more than 1.5 s (the phone doesn't always say it stopped).
    // Dropping (skip, cancel, nothing said): let go of the mic at once.
    const finish = (keep, why) => {
      if (done) return; done = true;
      if (keep && rec?.state === 'recording') {
        let out = false; const end = () => { if (out) return; out = true; cleanup(); resolve(spoke ? { blob: new Blob(chunks, { type: rec.mimeType }), format: fmtOf(rec.mimeType), mic: stream?.getAudioTracks()[0]?.label || '', lat: firstLoud && t0 ? Math.max(0, firstLoud - t0) : null } : null); };
        rec.onstop = end; setTimeout(end, 1500); try { rec.stop(); } catch { end(); }
      } else { try { if (rec?.state === 'recording') { rec.onstop = null; rec.stop(); } } catch { /* already stopped */ } cleanup(); resolve(why || null); }
    };
    me.abort = () => finish(false); current = me;
    session('play-and-record');
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(async s => {
      stream = s;
      if (done) return s.getTracks().forEach(t => t.stop());
      if (s.getAudioTracks().every(t => t.readyState === 'ended')) return finish(false, DEAD);
      const mime = pickMime();
      rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      rec.ondataavailable = e => { if (e.data?.size) chunks.push(e.data); };
      rec.start(250);
      ctx = shared?.state === 'running' ? shared : null;
      if (!ctx) { try { ctx = new (window.AudioContext || window.webkitAudioContext)(); own = true; await Promise.race([ctx.resume(), new Promise(r => setTimeout(r, 300))]); } catch { ctx = null; } }
      if (done) return;
      if (!ctx || ctx.state !== 'running') { spoke = true; onReady?.(); onLevel?.(0.5, true); timer = setTimeout(() => finish(true), blindMs); return; }
      const an = ctx.createAnalyser(); an.fftSize = 1024; src = ctx.createMediaStreamSource(stream); src.connect(an);
      const buf = new Float32Array(an.fftSize);
      let floor = 1, learnt = 0; t0 = performance.now(); onReady?.();
      const loop = () => {
        if (done) return;
        an.getFloatTimeDomainData(buf);
        let sum = 0; for (const v of buf) sum += v * v;
        const rms = Math.sqrt(sum / buf.length), now = performance.now(); peak = Math.max(peak, rms);
        if (!peak && now - t0 > 1200) return finish(false, DEAD);
        // learn the room from its quietest moment in the first 0.4 s, so talking straight away isn't taken for noise
        if (now - t0 < 400 && rms > 0) { floor = Math.min(floor, rms); learnt = 1; }
        const room = learnt ? Math.min(0.03, floor * 1.5) : 0.01, loud = rms > Math.max(0.015, room * 2.2);
        if (loud) { if (!spoke) { spoke = true; firstLoud = now; } lastLoud = now; }
        onLevel?.(Math.min(1, rms * 8), spoke);
        if (spoke && now - lastLoud > quietMs && now - firstLoud > minSpeech) return finish(true);
        if (!spoke && now - t0 > waitMs) return finish(false);
        if (now - t0 > maxMs) return finish(true);
        raf = requestAnimationFrame(loop);
      };
      loop();
    }).catch(err => { cleanup(); done = true; reject(new Error(/denied|allowed|permission/i.test(err.message || err.name) ? 'Microphone access is off. Allow it in Settings to say your mantra.' : (err.message || 'Could not open the microphone.'))); });
  });
}

// ---------- transcription ----------
const b64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
export async function transcribe({ blob, format }) {
  if (!S.ai.key) throw new Error('Add your OpenRouter key under You to check mantras by voice.');
  const data = await b64(blob);
  const call = model => fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${S.ai.key}`, 'X-Title': 'Hyper' },
    body: JSON.stringify({ model, input_audio: { data, format }, language: 'en' }) }); // no prompt with the expected line: it would bias the model into hearing it
  const first = S.mantra.model || MANTRA_MODEL;
  let r = await call(first).catch(() => null);
  if ((!r || (!r.ok && r.status !== 401 && r.status !== 402)) && first !== BACKUP_MODEL) r = await call(BACKUP_MODEL);
  if (!r.ok) {
    let msg = `Transcription failed (${r.status})`;
    try { msg = (await r.json()).error?.message || msg; } catch { /* keep default */ }
    if (r.status === 401) msg = 'OpenRouter rejected the API key.';
    if (r.status === 402) msg = 'OpenRouter: out of credits.';
    throw new Error(msg);
  }
  const j = await r.json();
  spent('mantra', j.usage);
  return String(j.text || '').trim();
}
