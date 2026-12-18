// The eye log: while a mantra picture holds through the rest, where the eyes were. The phone's Face ID camera
// (js/native.js, native/plugins/gaze) sends about ten readings a second; this sorts each into on the picture, looking
// away, eyes closed, or face out of view, and keeps the moments the eyes left or closed. Nothing else is kept: no image.
import { gazeStart, gazeStop } from './native.js';

let source = { start: gazeStart, stop: gazeStop };
export const setGazeSource = s => { source = s; }; // tests feed it readings in a browser

// A state has to last this long to count as a moment: shorter is a blink or a glance, and stays "on".
export const GAZE_MIN = { away: 700, closed: 500, gone: 1000 };
// Where the line of sight crosses the screen's plane, in metres from the front camera, with the screen below it. Gaze
// from a face is only good to a few centimetres, so "on" is an oval round the screen with room to spare: a look at
// the wall, the bar or the floor lands tens of centimetres out. Both lids past ~0.6 is shut (looking down at the phone
// half-lowers them, so not less).
export function classify(x) {
  if (!x?.face) return 'gone';
  const [l = 0, r = 0] = x.blink || [];
  if ((l + r) / 2 > 0.6 && Math.min(l, r) > 0.4) return 'closed';
  if (!x.hit?.length) return 'away';
  const [hx, hy] = x.hit;
  return (hx / 0.12) ** 2 + ((hy + 0.06) / 0.17) ** 2 <= 1 ? 'on' : 'away';
}

const GAP = 1500; // no reading for this long (the app in the background, the camera interrupted): that time isn't counted
const r1 = ms => Math.round(ms / 100) / 10;
// Starts watching now and returns at once (the first time, the camera permission prompt is still up). stop() ends it and
// gives the log, or null when nothing was measured; .fail says why it couldn't start.
export function watchEyes() {
  const t0 = Date.now(), tally = { on: 0, away: 0, closed: 0, gone: 0 }, ev = [];
  let run = null, last = 0, live = true;
  const h = { fail: null, samples: 0 };
  const close = () => {
    if (!run) return;
    const real = run.k === 'on' || run.ms >= GAZE_MIN[run.k];
    tally[real ? run.k : 'on'] += run.ms;
    if (real && run.k !== 'on') ev.push({ k: run.k, at: r1(run.at - t0), sec: r1(run.ms) });
    run = null;
  };
  const onSample = x => {
    if (!live) return;
    const now = Date.now(), k = classify(x);
    h.samples++;
    if (run && last && now - last <= GAP) run.ms += now - last;
    if (!run || run.k !== k) { close(); run = { k, at: now, ms: 0 }; }
    last = now;
  };
  source.start(onSample).then(r => { if (!r?.ok) h.fail = r?.reason || 'unavailable'; }, () => { h.fail = 'unavailable'; });
  h.stop = () => {
    if (!live) return null;
    live = false; close(); source.stop();
    const sec = tally.on + tally.away + tally.closed + tally.gone;
    if (sec < 1000) return null;
    const n = k => ev.filter(e => e.k === k).length;
    return { sec: r1(sec), on: Math.round(100 * tally.on / sec), away: { n: n('away'), sec: r1(tally.away) }, closed: { n: n('closed'), sec: r1(tally.closed) }, gone: { n: n('gone'), sec: r1(tally.gone) }, ev: ev.slice(0, 40) };
  };
  return h;
}

// One line of words for a log: "eyes on the picture 82% of 84 s; looked away 2× (5 s); closed 1× (3 s)".
const s0 = x => `${x < 10 ? Math.round(x * 10) / 10 : Math.round(x)} s`;
export function gazeWords(g, { short = false } = {}) {
  if (!g) return '';
  const b = [`eyes on the picture ${g.on}% of ${s0(g.sec)}`];
  if (g.away?.n) b.push(`looked away ${g.away.n}× (${s0(g.away.sec)})`);
  if (g.closed?.n) b.push(`closed ${g.closed.n}× (${s0(g.closed.sec)})`);
  if (g.gone?.n) b.push(`face out of view ${g.gone.n}× (${s0(g.gone.sec)})`);
  if (!short && g.ev?.length) b.push(`when: ${g.ev.map(e => `${e.k === 'gone' ? 'out of view' : e.k} at ${s0(e.at)} for ${s0(e.sec)}`).join(', ')}`);
  return b.join('; ');
}
export const GAZE_WHY = { browser: 'Eye log works in the iPhone app only.', unsupported: 'This phone has no Face ID camera, so there is no eye log.', denied: 'Eye log is off: allow the camera for Hyper in Settings → Hyper.', unavailable: 'Eye log needs the latest iPhone build.' };
