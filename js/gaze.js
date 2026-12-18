// Portrait ARKit gaze is approximate. Store durations and transitions only.
import { gazeStart, gazeStop } from './native.js';

let source = { start: gazeStart, stop: gazeStop };
export const setGazeSource = s => { source = s; };
export const GAZE_MIN = { away: 700, closed: 500, gone: 1000 };
const GAP = 450; // a missed burst at ~10 Hz ends the current observation
const r1 = ms => Math.round(ms / 100) / 10;
export function classify(x) {
  if (!x?.face || x.error) return 'gone';
  const [l = 0, r = 0] = x.blink || [];
  if ((l + r) / 2 > 0.6 && Math.min(l, r) > 0.4) return 'closed';
  if (!Array.isArray(x.hit)) return 'gone';
  if (!x.hit.length) return 'away'; // sight line points away from the screen plane
  const [hx, hy] = x.hit;
  if (!Number.isFinite(hx) || !Number.isFinite(hy)) return 'gone';
  return (hx / 0.12) ** 2 + ((hy + 0.06) / 0.17) ** 2 <= 1 ? 'on' : 'away';
}

export function watchEyes(clock = () => performance.now()) {
  const camera = source, t0 = clock(), tally = { on: 0, away: 0, closed: 0, gone: 0 };
  const counts = { away: 0, closed: 0, gone: 0 }, ev = [];
  let run = null, last = null, offset, live = true, returns = 0, longest = 0;
  const h = { fail: null, samples: 0 };
  const close = next => {
    if (!run) return;
    const { k, ms, at } = run;
    tally[k] += ms; // short closures are not events, but never credit them as screen time
    if (k === 'on') longest = Math.max(longest, ms);
    else if (ms >= GAZE_MIN[k]) {
      counts[k]++;
      if (ev.length < 40) ev.push({ k, at: r1(at - t0), sec: r1(ms) });
      if (k === 'away' && next === 'on') returns++;
    }
    run = null;
  };
  const onSample = x => {
    if (!live) return;
    if (x?.error) { h.fail = 'interrupted'; close(); last = null; offset = undefined; return; }
    let now = clock();
    if (Number.isFinite(x?.timeMs)) {
      offset ??= now - x.timeMs;
      now = x.timeMs + offset;
    }
    if (last !== null && now <= last) return;
    const k = classify(x);
    if (run && now - last > GAP) close();
    if (run) run.ms += now - last;
    if (k !== run?.k) { close(k); run = { k, at: now, ms: 0 }; }
    last = now;
    h.samples++;
  };
  camera.start(onSample).then(r => { if (!r?.ok) h.fail = r?.reason || 'unavailable'; }, () => { h.fail = 'unavailable'; });
  h.stop = () => {
    if (!live) return null;
    live = false;
    close();
    camera.stop();
    const measured = tally.on + tally.away + tally.closed;
    const total = Math.max(clock() - t0, measured + tally.gone);
    if (measured < 1000 || h.samples < 6) return null;
    const part = k => ({ n: counts[k], sec: r1(tally[k]) });
    return { version: 2, sec: r1(measured), on: Math.round(100 * tally.on / measured),
      coverage: Math.round(100 * measured / total), longest: r1(longest), returns,
      away: part('away'), closed: part('closed'), gone: part('gone'), ev };
  };
  return h;
}

export function gazeWords(g, { short = false } = {}) {
  if (!g) return '';
  const b = [`estimated screen gaze ${g.on}% of ${g.sec}s measured`];
  if (g.version === 2) {
    b.push(`${g.coverage}% coverage${g.coverage < 70 ? ' (limited sample)' : ''}`, `${g.returns} direct returns`, `longest steady view ${g.longest}s`);
  } else b.push('legacy estimate');
  for (const [k,label] of [['away','looked away'],['closed','eyes closed'],['gone','face untracked']]) {
    if (g[k]?.sec) b.push(`${label} ${g[k].sec}s${short ? '' : ' (' + g[k].n + ' sustained)'}`);
  }
  return b.join(' · ');
}
export const GAZE_WHY = { browser: 'Eye log works in the iPhone app only.', unsupported: 'Face tracking is unavailable on this device.', denied: 'Allow camera access in Settings → Hyper.', unavailable: 'Eye log unavailable. Check your iPhone build.', interrupted: 'Eye tracking interrupted. Check the camera under You → Mantra.' };
