// App state (localStorage) + the analytics everything else reads from.
import { MUSCLES, EQUIPMENT, EXERCISES, SEED_TEMPLATES, slug } from './data.js';

const KEY = 'hyper.v1';
export const DAY = 864e5;

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const dayKey = (d = new Date()) => {
  d = new Date(d);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
// The week is rolling, in whole days: today and the 6 days before it. A session counts until its 7th day is over,
// whatever hour you look, and there are no Mondays: hypertrophy tracks sets per muscle over the last 7 days, not
// over a calendar week. dayStart(t, n) is midnight n days before t's day (n = -1: tomorrow), safe across DST.
export function dayStart(t = Date.now(), back = 0) { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return +d; }
// Start of the rolling week k weeks back (0 = this one); week k runs to weekFrom(k - 1).
export const weekFrom = (k = 0, now = Date.now()) => dayStart(now, 6 + 7 * k);
export const fmt = n => (n == null || n === '' || isNaN(n)) ? '' : String(Math.round(+n * 100) / 100);

function defaults() {
  return {
    v: 1,
    profile: { onboarded: false, name: '', units: 'lb', bodyweight: '', age: '', experience: 'intermediate', daysPerWeek: 3, sessionMin: 60, notes: '' },
    equipment: Object.fromEntries(EQUIPMENT.map(e => [e.id, e.on])),
    gear: { barWeight: 45, ezWeight: 25, plates: '45,35,25,10,5,2.5', dbStep: 5 },
    barPref: {},          // exId → 'oly' | 'ez'
    equipInfo: {},        // equipment id → { max, note }: load ceilings and quirks the coach must respect
    ai: { key: '', model: 'anthropic/claude-sonnet-5.5', tone: 'blunt', instructions: '', live: 'button', liveModel: '', playbook: '', playbookAt: 0, bookModel: '', spend: {}, since: 0 }, // since: the last "new direction"; the coach reads only numbers from before it
    mantra: { on: true, text: 'I will do this', auto: true, model: '', imgs: [], echo: true, gap: 5, cardioGap: 45, voice: 'i', eyes: true }, // line said out loud before each set; set/lift mantras from the coach override it; eyes: log where the eyes were while the picture holds
    exInfo: {},           // exercise id → { note, avoid, muscles: {primary, secondary} }: setup notes, lifts ruled out, your muscle corrections
    today: null,          // today's check-in
    draft: null,          // generated-but-not-started workout
    active: null,         // workout in progress
    nextCardio: null,     // cardio the coach planned after today's lifting, waiting on Today
    activeCardio: null,   // timed cardio in progress: { id, kind, start, end?, next, said, skipped, img }
    workouts: [],         // finished, ascending by start
    templates: SEED_TEMPLATES.map(t => ({
      id: uid(), name: t.name,
      exercises: t.ex.map(([name, sets]) => ({ exId: slug(name), sets, repRange: [8, 12], restSec: 120 })),
    })),
    customExercises: [],
    body: [],             // {date, weight}
    sleepLog: [],         // {date, hours}
    foodLog: [],          // {date, kcal, p, c, f, at, lastAteAt}: food typed in on Today, latest per day
    chat: [],
    nutrition: null,      // summary pulled from the Nutrition app
    lastBackup: 0, backupSnooze: 0,
    health: { on: false, at: 0, note: '' }, // Apple Health link (iPhone app build only)
    vitals: [],           // {date, rhr, hrv} from Apple Health
  };
}

function load() {
  const d = defaults();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw) for (const k of Object.keys(d)) {
      if (raw[k] === undefined) continue;
      d[k] = (d[k] && typeof d[k] === 'object' && !Array.isArray(d[k]) && raw[k]) ? { ...d[k], ...raw[k] } : raw[k];
    }
  } catch { /* corrupted storage: start clean */ }
  // The split numbers/words coach was removed: fold any voice instructions back into the one box, word for word.
  const vi = (d.ai.voiceInstructions || '').trim();
  if (vi && !(d.ai.instructions || '').includes(vi)) d.ai.instructions = [(d.ai.instructions || '').trim(), vi].filter(Boolean).join('\n');
  delete d.ai.voiceInstructions; delete d.ai.numModel;
  // Logged sets used to keep only a said/skipped flag in `mantra`, so the coach and the count lost every lift line once a
  // workout was finished. Give them `said` back from the flag and `line` from the measured tone, where it was kept.
  for (const w of d.workouts || []) for (const e of w.exercises || []) for (const s of e.sets || []) {
    if ((s.mantra === 'said' || s.mantra === 'skipped') && !s.said) s.said = s.mantra;
    if (s.said && s.said !== 'skipped' && !s.line && s.tone?.line) s.line = s.tone.line;
  }
  return d;
}

export const S = load();
let saveT;
export function save() { clearTimeout(saveT); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { console.error(e); } }
export function saveSoon() { clearTimeout(saveT); saveT = setTimeout(save, 400); }
export function replaceState(obj) {
  localStorage.setItem(KEY, JSON.stringify(obj || {}));
  const d = load();
  for (const k of Object.keys(S)) delete S[k];
  Object.assign(S, d);
  exercisesChanged();
}
export function exportState() { const c = JSON.parse(JSON.stringify(S)); c.ai.key = ''; return c; }

// ---------- exercises ----------
// Your muscle corrections (exInfo[id].muscles) replace the built-in or coach-given ones everywhere:
// weekly volume, recovery, the coach's view of your week.
const fixMuscles = e => { const m = S.exInfo?.[e.id]?.muscles; return m ? { ...e, primary: m.primary, secondary: m.secondary || [] } : e; };
export const allExercises = () => [...EXERCISES, ...S.customExercises].map(fixMuscles);
let idx = null, idxN = -1, idxV = -1, musVer = 0;
export function setMuscles(id, m) { const x = S.exInfo[id] || (S.exInfo[id] = {}); if (m) x.muscles = { primary: m.primary, secondary: [...new Set(m.secondary)].filter(k => k !== m.primary) }; else delete x.muscles; musVer++; }
// After a custom exercise is renamed: cached lookups rebuild.
export function exercisesChanged() { musVer++; }
export function exById(id) {
  if (!idx || idxN !== S.customExercises.length || idxV !== musVer) { idx = new Map(allExercises().map(e => [e.id, e])); idxN = S.customExercises.length; idxV = musVer; }
  return idx.get(id) || { id, name: id, primary: 'back', secondary: [], equip: [], kind: 'i', pattern: id, load: 'machine' };
}
export const isAvailable = ex => ex.equip.every(t => S.equipment[t]);
const norm = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
export function findExercise(name) {
  const n = norm(name);
  return allExercises().find(e => norm(e.name) === n) || null;
}
export function addCustomExercise(ex) {
  const found = findExercise(ex.name);
  if (found) return found;
  let id = 'c-' + (slug(ex.name) || uid());
  if (allExercises().some(e => e.id === id)) id += '-' + uid();
  const e = { id, name: ex.name.trim(), primary: ex.primary, secondary: ex.secondary || [], equip: ex.equip || [], kind: ex.kind || 'i', pattern: 'c-' + slug(ex.name), load: ex.load || 'machine', custom: true };
  if (e.primary === 'practice') Object.assign(e, { kind: 'practice', load: 'bw', secondary: [] });
  S.customExercises.push(e);
  return e;
}

// ---------- equipment limits ----------
// Plates per side: "45x2, 25, 10" → two pairs of 45s, and as many 25s and 10s as needed.
export function plateStock() {
  return String(S.gear.plates).split(',').map(t => { const m = /^\s*([\d.]+)\s*(?:[x×*]\s*(\d+))?\s*$/i.exec(t); return m ? { p: +m[1], n: m[2] ? +m[2] : Infinity } : null; })
    .filter(x => x && x.p > 0).sort((a, b) => b.p - a.p);
}
export function maxBarLoad(bar = +S.gear.barWeight || 45) {
  const st = plateStock();
  return st.length && st.every(x => isFinite(x.n)) ? bar + 2 * st.reduce((a, x) => a + x.p * x.n, 0) : Infinity;
}
// Heaviest load this exercise can physically be set to with this gym, or Infinity.
export function loadCap(ex) {
  let cap = Infinity;
  for (const id of ex.equip || []) { const m = +S.equipInfo[id]?.max; if (m > 0) cap = Math.min(cap, m); }
  if (ex.load === 'bb') cap = Math.min(cap, maxBarLoad(S.barPref[ex.id] === 'ez' ? (+S.gear.ezWeight || 0) : (+S.gear.barWeight || 45)));
  return cap;
}

// ---------- workout analytics ----------
export const doneSets = wex => wex.sets.filter(s => s.done && +s.r > 0);
// Practice belongs in session history, but never in strength progression or recovery.
export const isPractice = e => exById(e.exId).kind === 'practice';
export const lifts = () => S.workouts.flatMap(w => {
  const xs = w.exercises || [];
  if (!xs.length) return [];
  if (!xs.some(isPractice)) return [w];
  const exercises = xs.filter(e => !isPractice(e));
  return exercises.length ? [{ ...w, exercises }] : [];
});
export function practiceWeek(id) {
  const since = weekFrom();
  let sessions = 0, sets = 0;
  for (const w of S.workouts) {
    if (w.start < since || w.start > Date.now()) continue;
    const n = (w.exercises || []).reduce((a,e) => a + (e.exId === id ? doneSets(e).length : 0), 0);
    if (n) { sessions++; sets += n; }
  }
  return { sessions, sets };
}
export const e1rm = (w, r) => (+w > 0 && +r > 0) ? +w * (1 + Math.min(+r, 15) / 30) : 0;

export function workoutStats(w) {
  let sets = 0, volume = 0;
  for (const ex of w.exercises || []) for (const s of doneSets(ex)) { sets++; volume += (+s.w || 0) * +s.r; }
  return { sets, volume, minutes: w.end ? Math.max(1, Math.round((w.end - w.start) / 6e4)) : 0 };
}

export function workoutMuscles(w) {
  const out = {};
  for (const ex of w.exercises || []) {
    const n = doneSets(ex).length; if (!n || isPractice(ex)) continue;
    const e = exById(ex.exId);
    out[e.primary] = (out[e.primary] || 0) + n;
    for (const m of e.secondary) out[m] = (out[m] || 0) + n * 0.5;
  }
  return out;
}

export function muscleVolume(since, until = Infinity) {
  const out = {};
  for (const w of lifts()) {
    if (w.start < since || w.start >= until) continue;
    const m = workoutMuscles(w);
    for (const k in m) out[k] = (out[k] || 0) + m[k];
  }
  return out;
}

export function lastHit(muscle) {
  const ws = lifts();
  for (let i = ws.length - 1; i >= 0; i--) {
    let n = 0;
    for (const ex of ws[i].exercises) { const e = exById(ex.exId), k = doneSets(ex).length; if (e.primary === muscle) n += k; else if (e.secondary.includes(muscle)) n += k * 0.5; } // helper work counts half, as in weekly volume
    if (n >= 2) return ws[i].start;
  }
  return 0;
}

// Sessions in the window that gave this muscle at least 2 sets (helper work counting half): how often it was trained.
export function muscleHits(since, until = Infinity) {
  const out = {};
  for (const w of lifts()) { if (w.start < since || w.start >= until) continue; const m = workoutMuscles(w); for (const k in m) if (m[k] >= 2) out[k] = (out[k] || 0) + 1; }
  return out;
}

export function targets() {
  const p = S.profile;
  const f = (p.daysPerWeek <= 3 ? 0.8 : p.daysPerWeek == 4 ? 1 : 1.15) * ({ beginner: 0.75, intermediate: 1, advanced: 1.15 }[p.experience] || 1);
  return Object.fromEntries(MUSCLES.map(m => [m.id, Math.max(4, Math.round(m.target * f))]));
}

export function lastPerf(exId) {
  const ws = lifts();
  for (let i = ws.length - 1; i >= 0; i--) {
    const ex = ws[i].exercises.find(e => e.exId === exId);
    if (ex && doneSets(ex).length) return { date: ws[i].start, sets: doneSets(ex), repRange: ex.repRange, plan: ex.plan || null, rir: ex.rir ?? 2 };
  }
  return null;
}

export function exerciseSeries(exId) {
  const out = [];
  for (const w of lifts()) {
    const ex = w.exercises.find(e => e.exId === exId); if (!ex) continue;
    const ds = doneSets(ex); if (!ds.length) continue;
    const best = Math.max(...ds.map(s => e1rm(s.w, s.r)));
    out.push({ t: w.start, v: Math.round(best * 10) / 10, top: Math.max(...ds.map(s => +s.w || 0)), reps: Math.max(...ds.map(s => +s.r)) });
  }
  return out;
}
// Every session of one lift, oldest first: finished sets, rep range, the best set, and the progress measure, the
// estimated 1RM of the best set (best reps for a lift never loaded). best: a new high over every earlier session.
export function liftHistory(exId) {
  const out = []; let hi = 0;
  const all = lifts().map(w => ({ w, ex: w.exercises.find(e => e.exId === exId) })).filter(x => x.ex && doneSets(x.ex).length);
  const bw = all.every(x => doneSets(x.ex).every(s => !(+s.w > 0)));
  for (const { w, ex } of all) {
    const ds = doneSets(ex), m = s => bw ? +s.r : e1rm(s.w, s.r), top = ds.reduce((a, s) => m(s) > m(a) ? s : a), v = Math.round(m(top) * 10) / 10;
    out.push({ t: w.start, sets: ds.map(s => ({ w: +s.w || 0, r: +s.r })), lo: ex.repRange?.[0] || 8, hi: ex.repRange?.[1] || 12, top: { w: +top.w || 0, r: +top.r }, v, best: out.length > 0 && v > hi + 0.01, bw });
    hi = Math.max(hi, v);
  }
  return out;
}
export function bestE1rm(exId) { return Math.max(0, ...exerciseSeries(exId).map(p => p.v)); }

export function trainedExercises() {
  const count = {};
  for (const w of lifts()) for (const ex of w.exercises) if (doneSets(ex).length) count[ex.exId] = (count[ex.exId] || 0) + 1;
  return Object.entries(count).sort((a, b) => b[1] - a[1]).map(([id, n]) => ({ ex: exById(id), n }));
}

// How the athlete's real sessions compare with what was prescribed (last 6 planned sessions).
// Left vs right on lifts logged per side: average reps per set over recent sessions.
export function sideGaps(n = 6) {
  const out = [];
  for (const id of Object.keys(S.exInfo)) {
    const sets = lifts().filter(w => w.exercises.some(e => e.exId === id)).slice(-n).flatMap(w => w.exercises.filter(e => e.exId === id).flatMap(e => doneSets(e).filter(s => +s.rl > 0 && +s.rr > 0)));
    if (sets.length < 2) continue;
    const avg = k => Math.round(sets.reduce((a, s) => a + +s[k], 0) / sets.length * 10) / 10;
    out.push({ id, name: exById(id).name, l: avg('rl'), r: avg('rr'), n: sets.length });
  }
  return out;
}

export function capacity() {
  const ws = lifts().filter(w => w.planned && w.planned.sets > 0).slice(-6);
  if (!ws.length) return null;
  let done = 0, planned = 0, mins = 0, msets = 0;
  for (const w of ws) {
    const st = workoutStats(w);
    done += Math.min(st.sets, w.planned.sets); planned += w.planned.sets;
    if (st.minutes >= 10 && st.minutes <= 180 && st.sets >= 4) { mins += st.minutes; msets += st.sets; }
  }
  return { n: ws.length, done, planned, completion: done / planned, minPerSet: msets ? mins / msets : null };
}

export function addWorkout(w) {
  S.workouts.push(w);
  S.workouts.sort((a, b) => a.start - b.start);
}

export function latestWeight() {
  const b = [...S.body].sort((a, b) => a.date < b.date ? -1 : 1);
  return b.length ? b[b.length - 1].weight : (+S.profile.bodyweight || null);
}
export function setBodyWeight(date, weight) {
  S.body = S.body.filter(b => b.date !== date);
  S.body.push({ date, weight: +weight });
  S.body.sort((a, b) => a.date < b.date ? -1 : 1);
  S.profile.bodyweight = S.body[S.body.length - 1].weight;
}
export function setSleep(date, hours) {
  S.sleepLog = S.sleepLog.filter(b => b.date !== date);
  S.sleepLog.push({ date, hours: Math.round(+hours * 10) / 10 });
  S.sleepLog.sort((a, b) => a.date < b.date ? -1 : 1);
}
