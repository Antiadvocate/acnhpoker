// Offline training logic: what to train today, how much, and what load to chase.
import { MUSCLES, MUSCLE_NAME, SESSION_TYPES } from './data.js';
import { S, DAY, dayKey, dayStart, weekFrom, fmt, allExercises, exById, isAvailable, muscleVolume, lastHit, targets, lastPerf, lifts, doneSets, capacity, loadCap, plateStock } from './store.js';

const BIG = new Set(MUSCLES.filter(m => m.big).map(m => m.id));

export function needMap(checkin = {}) {
  const now = Date.now(), vol = muscleVolume(weekFrom()), T = targets(), out = {};
  for (const m of MUSCLES) {
    const done = vol[m.id] || 0, need = Math.max(0, T[m.id] - done) / T[m.id];
    const lh = lastHit(m.id), hrs = lh ? (now - lh) / 36e5 : 999;
    let rec = hrs < 30 ? 0.1 : hrs < 48 ? 0.55 : hrs < 72 ? 0.9 : 1;
    if ((checkin.sore || []).includes(m.id)) rec *= 0.25;
    out[m.id] = { need, rec, pri: (0.25 + need) * rec, done, target: T[m.id], hrs };
  }
  return out;
}

export function pickFocus(checkin, nm = needMap(checkin)) {
  if (checkin.focus && checkin.focus !== 'auto') return checkin.focus;
  const d = +S.profile.daysPerWeek;
  const cands = d <= 3 ? ['full', 'upper', 'lower'] : d == 4 ? ['upper', 'lower', 'full'] : ['push', 'pull', 'legs', 'upper', 'lower'];
  let best = cands[0], bs = -1;
  for (const c of cands) {
    const ms = SESSION_TYPES[c].m;
    const score = ms.reduce((a, m) => a + nm[m].pri, 0) / ms.length + (c === 'full' && d <= 3 ? 0.12 : 0);
    if (score > bs) { bs = score; best = c; }
  }
  return best;
}

// The lifting target against the rolling week, as something to act on. With no fixed training days a calendar date
// means nothing; what helps is how many of the target are in the last 7 days, how long since the last lift, and, once
// the target is met, the day the oldest lift rolls out of the window (from then another lift counts toward it).
const WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const dayWord = (t, now = Date.now()) => { const d = Math.round((dayStart(t) - dayStart(now)) / DAY); return d === 0 ? 'today' : d === 1 ? 'tomorrow' : d === -1 ? 'yesterday' : WD[new Date(t).getDay()]; };
export function weekPace(now = Date.now()) {
  const goal = +S.profile.daysPerWeek || 3, all = lifts(), ws = all.filter(w => w.start >= weekFrom(0, now) && w.start < dayStart(now, -1));
  const last = all.length ? all[all.length - 1].start : 0, n = ws.length;
  const since = last ? Math.round((dayStart(now) - dayStart(last)) / DAY) : null;
  const opens = n >= goal ? dayStart(ws[n - goal].start, -7) : null;
  const sinceTxt = since == null ? 'no lifts logged yet' : since === 0 ? 'last one today' : `last one ${since === 1 ? 'yesterday' : `${since} days ago`}`;
  return { n, goal, last, since, opens, txt: `${n}/${goal} lifts in the last 7 days, ${sinceTxt}`, opensTxt: opens ? `Another lift counts toward the target from ${dayWord(opens, now)}, when the ${new Date(ws[n - goal].start).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} lift drops out of the 7 days.` : '' };
}

export function recommend(checkin) {
  const now = Date.now(), ws = lifts(), pace = weekPace(now);
  const today = dayKey(), lifts7 = pace.n;
  const liftedToday = ws.some(w => dayKey(w.start) === today);
  const liftedYesterday = ws.some(w => dayKey(w.start) === dayKey(now - DAY));
  const nm = needMap(checkin), focus = pickFocus(checkin, nm);
  const behind = SESSION_TYPES[focus].m.map(m => ({ m, ...nm[m] })).filter(x => x.need > 0.05).sort((a, b) => b.pri - a.pri).slice(0, 3);
  const behindTxt = behind.map(x => `${MUSCLE_NAME[x.m]} ${fmt(x.done)}/${x.target}`).join(' · ');
  const goal = +S.profile.daysPerWeek;
  if (liftedToday) return { kind: 'walk', focus, head: 'You already lifted today', detail: 'Growth happens between sessions. Incline walk if you want to move; otherwise eat and be done.' };
  const sleep = +checkin.sleep || 0, short = sleep > 0 && sleep < 5, low = sleep > 0 && sleep < 6;
  if (short && lifts7 >= goal) return { kind: 'walk', focus, head: 'Walk or rest', detail: `${fmt(sleep)} h sleep and ${lifts7}/${goal} lifts already in the last 7 days. Nothing to gain from lifting today; an easy walk or nothing. ${pace.opensTxt}` };
  if (short) return { kind: 'either', focus, head: 'Short night: light lift or walk', detail: `${fmt(sleep)} h sleep, ${pace.txt}. Fewer sets at the same quality, or an incline walk${behindTxt ? `. Behind on ${behindTxt}` : ''}.` };
  const dl = trainingFlags(now).deload;
  if (dl && lifts7 >= goal) return { kind: 'walk', focus, head: dl.active ? `Lighter week, day ${dl.day}: walk today` : 'Walk today, lighter week next', detail: dl.active ? `${lifts7}/${goal} lifts in the last 7 days and this is a deload week. An easy walk or nothing; full training resumes after day 7.` : `${lifts7}/${goal} lifts in the last 7 days, and ${dl.weeks} straight weeks of full training say the next lifts should be a lighter week: same lifts, about half the sets. ${pace.opensTxt}` };
  if (lifts7 >= goal && goal >= 5) return { kind: 'walk', focus, head: 'Walk day', detail: `${lifts7} lifts in the last 7 days. More isn't more. Incline walk.` };
  if (lifts7 >= goal) return { kind: 'either', focus, head: low ? 'Walk day' : `Bonus ${SESSION_TYPES[focus].name.toLowerCase()} session, or walk`, detail: low ? `You've hit ${lifts7}/${goal} lifts in the last 7 days and slept ${fmt(sleep)} h. Walk today; the extra lift can wait. ${pace.opensTxt}` : `You've hit ${lifts7}/${goal} lifts in the last 7 days. A short extra session is fine if recovery is good${behindTxt ? `, still short on ${behindTxt}` : ''}. ${pace.opensTxt}` };
  if (checkin.energy === 1 && liftedYesterday) return { kind: 'walk', focus, head: 'Walk today', detail: 'Lifted yesterday and running on fumes. Incline walk, come back tomorrow.' };
  if (dl?.active) return { kind: 'lift', focus, head: `Lighter week, day ${dl.day} of 7`, detail: `${pace.txt}. Same lifts, about half the sets, 3–4 reps in reserve. Full training resumes after day 7.` };
  if (dl) return { kind: 'lift', focus, head: 'Lighter week due', detail: `${dl.weeks} straight weeks of full training${dl.falling.length ? `, ${dl.falling.slice(0, 2).join(' and ')} slipping` : ''}${dl.hard ? `, ${dl.hard} of the last 4 sessions rated hard` : ''}. Same lifts, about half the sets, 3–4 reps in reserve, then rebuild.` };
  return { kind: 'lift', focus, head: `${SESSION_TYPES[focus].name} day`, detail: `${pace.txt}. ${behindTxt ? `Furthest behind over those 7 days: ${behindTxt} sets.` : 'Sets per muscle are on target: hold them and add reps.'}` };
}

export function increment(ex) {
  const kg = S.profile.units === 'kg';
  if (ex.load === 'bb') return kg ? 2.5 : 5;
  if (ex.load === 'db') return +S.gear.dbStep || (kg ? 2 : 5);
  if (ex.load === 'machine') return kg ? 2.5 : 5;
  return 0;
}

// Progression from evidence: compare what was prescribed with what was actually done,
// then ask for slightly more than demonstrated capacity.
// Rep targets are one number for every set, as a program writes them (3 × 9, not 9, 10, 8). It comes from the weakest
// set at the top load: a set that went a rep or two further is evidence for the load decision (beat/easy), not a new
// per-set shape to copy, so 5 then 7 last time means 6 on both today, not 6 then 8.
export function progression(exId, repRange, n = 3) {
  const ex = exById(exId), lp = lastPerf(exId), [lo, hi] = repRange, u = S.profile.units;
  if (!lp) return { w: '', reps: [], verdict: 'new', rx: '', hint: ex.load === 'bw' ? 'First time logged. Stop 1–2 reps short of failure — today sets your baseline.' : `First time logged. Pick a load you could do ${hi + 2} times, stop at ${hi}. Today sets your baseline.` };
  const sets = lp.sets, top = Math.max(...sets.map(s => +s.w || 0));
  const atTop = sets.filter(s => (+s.w || 0) === top), reps = atTop.map(s => +s.r), low = Math.min(...reps);
  const same = t => Array(n).fill(t);
  const rirs = sets.map(s => s.rir).filter(x => x != null), avgRir = rirs.length ? rirs.reduce((x, y) => x + y, 0) / rirs.length : null;
  const plan = lp.plan, inc = increment(ex), tRir = lp.rir ?? 2;
  const load = w => +w > 0 ? `${fmt(w)} ${u}` : 'bodyweight';
  const did = sets.map(s => `${fmt(s.w) || 'BW'}×${s.r}`).join(', ');
  const rx = plan ? `Asked for ${plan.n} × ${plan.w ? fmt(plan.w) + ' × ' : ''}${plan.lo}–${plan.hi}, you did ${did}${avgRir != null ? ` (~${fmt(Math.round(avgRir * 2) / 2)} in the tank)` : ''}` : `Last time: ${did}`;
  const easy = avgRir != null && avgRir >= tRir + 1.5;
  const short = !!plan && sets.length < plan.n;
  const under = reps.some(r => r < lo);
  const topped = atTop.length >= Math.min(2, plan?.n || 2) && reps.every(r => r >= hi);
  if (!short && (topped || (easy && reps.every(r => r >= hi - 1)))) {
    if (inc && top > 0) {
      const w = top + (easy && topped ? inc * 2 : inc);
      return { w, reps: Array(n).fill(Math.min(hi, lo + 1)), verdict: 'beat', rx, hint: `${rx}. That was under your capacity. Today: ${load(w)} × ${Math.min(hi, lo + 1)}+.` };
    }
    const t = low + 1;
    return { w: top || '', reps: same(t), verdict: 'beat', rx, hint: `${rx}. Today: ${t} reps on every set, or add load.` };
  }
  if (under || short) {
    const drop = inc && top > inc && reps.filter(r => r < lo - 1).length >= 2 && (avgRir == null || avgRir <= 1);
    const w = drop ? top - inc : top;
    const t = same(drop ? lo : Math.max(lo, low));
    const why = short ? `You stopped ${plan.n - sets.length} set${plan.n - sets.length > 1 ? 's' : ''} short, so the load holds: finish all ${n} at ${load(w)} first.`
      : drop ? `That load is past your capacity for this range. Today: ${load(w)}, ${lo}+ on every set.` : `Hold ${load(w)} and get every set to ${lo}+.`;
    return { w: w || '', reps: t, verdict: 'short', rx, hint: `${rx}. ${why}` };
  }
  const grinding = avgRir != null && avgRir < 1, t = Math.min(hi, grinding ? Math.max(lo, low) : low + 1);
  return { w: top || '', reps: same(t), verdict: 'met', rx, hint: `${rx}. Today: ${load(top)} × ${t} on every set — ${grinding ? 'match your weakest set on all of them; you were at failure' : 'one more than your weakest set'}.` };
}

export function makeExercise(exId, n, repRange, rir, restSec, note = '', weight = null) {
  const ex = exById(exId);
  if (ex.kind === 'practice') return { exId, name: ex.name, repRange: [1, 1], rir: null, restSec, note,
    sets: Array.from({ length: n }, () => ({ w: '', r: '', rir: null, done: false })) };
  const p = progression(exId, repRange, n);
  // Guard on the coach's load, whatever model wrote it: never heavier after missed or unfinished sets,
  // at most one step up after a merely solid session, two after beating the range.
  let guard = '';
  if (weight != null && weight !== '' && +p.w > 0 && +weight > +p.w) {
    const inc = increment(ex) || 0, lim = p.verdict === 'short' ? +p.w : p.verdict === 'met' ? +p.w + inc : p.verdict === 'beat' ? +p.w + inc : +weight;
    if (+weight > lim) { guard = `Coach asked for ${fmt(weight)} ${S.profile.units}; held at ${fmt(lim)} because ${p.verdict === 'short' ? 'last time fell short of the range' : 'the jump was bigger than last time earned'}.`; weight = lim; }
  }
  const override = weight != null && weight !== '' && +weight !== +p.w;
  const cap = loadCap(ex), capped = +(override ? weight : p.w) > cap;
  const w = capped ? cap : override ? weight : p.w;
  // At the equipment's ceiling the only way up is reps: one more than last time at that load.
  const lp = capped ? lastPerf(exId) : null, atCap = lp ? lp.sets.filter(s => +s.w >= cap) : [];
  const capReps = () => atCap.length ? Math.min(60, Math.min(...atCap.map(s => +s.r)) + 1) : '';
  return {
    exId, name: ex.name, repRange, rir, restSec, note,
    hint: capped ? `${p.rx ? p.rx + '. ' : ''}Your equipment tops out at ${fmt(cap)} ${S.profile.units} here, so the load stays put: add reps, slow the lowering, pause in the stretch.`
      : override && p.rx ? `${p.rx}. Coach set ${fmt(w)} ${S.profile.units} today.${guard ? ' ' + guard : ''}` : guard ? `${p.hint} ${guard}` : p.hint,
    plan: { n, w: +w || 0, lo: repRange[0], hi: repRange[1], rir },
    sets: Array.from({ length: n }, (_, i) => ({ w: w === '' ? '' : fmt(w), r: '', t: capped ? capReps() : override ? '' : (p.reps[i] ?? ''), rir: null, done: false })),
  };
}

// Is a logged set far enough from its target that the rest of the lift should be re-aimed?
export function offTarget(e, s) {
  const r = +s.r, t = +s.t || 0, [lo, hi] = e.repRange;
  return r < lo || r > hi + 1 || (t > 0 && Math.abs(r - t) >= 3) || (s.rir != null && Math.abs(s.rir - e.rir) >= 2);
}

// Offline set-by-set recalibration: from one logged set (load, reps, reps in the tank),
// work out what the remaining sets of this lift should be. Same shape as the AI coach's answer.
export function liveAdjust(e, si) {
  const ex = exById(e.exId), s = e.sets[si], u = S.profile.units, [lo, hi] = e.repRange;
  const r = +s.r, w = +s.w || 0, tank = s.rir ?? e.rir, fail = r + tank, inc = increment(ex), cap = loadCap(ex);
  const rest = e.sets.map((x, k) => k).filter(k => !e.sets[k].done);
  if (!rest.length) return { src: 'app', say: 'That was the last set of this lift. The next session is built from what you just did.', sets: [], later: [] };
  if (!offTarget(e, s)) return { src: 'app', say: `On target${s.rir == null ? '' : ` with ${s.rir} in the tank`}. Same again.`, sets: [], later: [] };
  const guess = s.rir == null ? ` (assuming about ${e.rir} left; tap RIR for a sharper call)` : '';
  const aim = Math.max(lo, hi - 1); // aim near the top of the range; fatigue pulls later sets down
  let nw = w;
  if (w > 0 && inc > 0) {
    const ideal = w * (1 + fail / 30) / (1 + (aim + e.rir) / 30);
    nw = Math.min(cap, Math.max(inc, w + Math.round((ideal - w) / inc) * inc));
  }
  if (nw !== w) {
    const reps = k => Math.max(lo, aim - k);
    return { src: 'app', sets: rest.map((k, i) => ({ set: k + 1, w: nw, r: reps(i) })), later: [],
      say: `${fmt(w)} × ${r} with ~${tank} left means ${fmt(w)} ${u} is ${nw > w ? 'too light' : 'too heavy'} for ${lo}–${hi}${guess}. Go to ${fmt(nw)} ${u} and aim for ${reps(0)}.` };
  }
  const base = Math.max(lo, fail - e.rir), stuck = base > hi;
  return { src: 'app', sets: rest.map((k, i) => ({ set: k + 1, w: w || null, r: Math.max(lo, base - 1 - i) })), later: [],
    say: `${fmt(w) || 'Bodyweight'} × ${r} with ~${tank} left${guess}. ${stuck ? (w >= cap ? `You're at this equipment's ceiling, so` : `No smaller load jump here, so`) + ` chase reps: ${Math.max(lo, base - 1)} next, and slow the lowering to make them count.` : `Hold the load and aim for ${Math.max(lo, base - 1)}.`}` };
}

// Session minutes: each set plus its rest, each lift's ramp sets, about a minute of changeover between lifts.
export function estMinutes(exs) {
  return Math.round((exs.reduce((a, e) => a + e.sets.length * (45 + e.restSec) + (+e.ramp || 0) * 45, 0) + Math.max(0, exs.length - 1) * 60) / 60 + 2);
}

export function generateLocal(checkin) {
  const nm = needMap(checkin), focus = pickFocus(checkin, nm), type = SESSION_TYPES[focus];
  const time = +checkin.time || +S.profile.sessionMin || 60, energy = +checkin.energy || 3, sleep = +checkin.sleep || 7;
  const eF = [0, 0.6, 0.8, 1, 1.05, 1.1][energy], sF = sleep < 5 ? 0.8 : sleep < 6 ? 0.9 : 1;
  const tight = time <= 35;
  const cap0 = capacity(), capOK = cap0 && cap0.n >= 2;
  // Calibrate to the athlete: their real minutes per set, and how much of a prescription they finish.
  const perSet = capOK && cap0.minPerSet ? Math.max(2, Math.min(4.5, cap0.minPerSet)) * (tight ? 0.85 : 1) : (tight ? 2.4 : 2.9);
  const cF = !capOK ? 1 : cap0.completion < 0.88 ? Math.max(0.75, cap0.completion) : 1;
  const felt = lifts().slice(-1)[0]?.post?.effort, fF = felt === 'crushed' ? 0.88 : 1;
  let left = Math.max(5, Math.min(28, Math.round((time - 5) / perSet * eF * sF * cF * fF) + (capOK && cap0.completion >= 0.98 && energy >= 3 && felt !== 'crushed' && felt !== 'hard' ? 1 : 0) + (felt === 'easy' ? 1 : 0)));
  const budget = left;
  const cap = focus === 'full' ? 5 : ['upper', 'lower'].includes(focus) ? 7 : 9;
  const pool = allExercises().filter(e => e.kind !== 'practice' && isAvailable(e) && !S.exInfo[e.id]?.avoid);
  const used = {}; // staples: lifts you actually do keep getting picked, so progress is measurable
  for (const w of lifts().filter(w => w.start > Date.now() - 120 * DAY)) for (const e of w.exercises) if (doneSets(e).length) used[e.exId] = (used[e.exId] || 0) + 1;
  const alloc = {}, usedPat = new Set(), usedId = new Set(), dead = new Set(), plan = [];
  const flags = trainingFlags(), capped = new Set(flags.capped.map(x => x.id)), stalled = new Set(flags.stalls.map(x => x.id));
  if (flags.deload) left = Math.max(5, Math.round(left * 0.55));
  const rir = flags.deload ? 3 : energy <= 2 ? 3 : energy >= 5 ? 1 : 2;

  while (left >= 2 && plan.length < 8) {
    let m = null, best = -1;
    for (const id of type.m) {
      if (dead.has(id) || (alloc[id] || 0) >= cap) continue;
      const s = nm[id].pri / (1 + (alloc[id] || 0) / 2.5);
      if (s > best) { best = s; m = id; }
    }
    if (!m) break;
    const want = BIG.has(m) && (alloc[m] || 0) < (m === 'shoulders' ? 0.1 : 2) ? 'c' : 'i';
    const cands = pool.filter(e => e.primary === m && !usedId.has(e.id) && !usedPat.has(e.pattern));
    if (!cands.length) { dead.add(m); continue; }
    const ex = cands.map((e, i) => ({ e, s: (e.kind === want ? 3.5 : 0) + (used[e.id] ? 1 + Math.min(2, used[e.id] * 0.5) : 0) - (capped.has(e.id) ? 6 : 0) - (stalled.has(e.id) ? 2.5 : 0) - i * 0.05 })).sort((a, b) => b.s - a.s)[0].e;
    const n = Math.min(left, ex.kind === 'c' && energy >= 4 && budget >= 16 ? 4 : 3);
    const comp = ex.kind === 'c';
    const range = comp ? [6, 10] : (m === 'calves' || m === 'abs' ? [10, 20] : [10, 15]);
    plan.push({ ex, item: makeExercise(ex.id, n, range, rir, comp ? (tight ? 120 : 150) : (tight ? 60 : 75)) });
    usedId.add(ex.id); usedPat.add(ex.pattern);
    alloc[m] = (alloc[m] || 0) + n;
    for (const s of ex.secondary) alloc[s] = (alloc[s] || 0) + n * 0.5;
    left -= n;
  }
  const bigOrder = ['quads', 'hamstrings', 'chest', 'back', 'shoulders', 'glutes'];
  plan.sort((a, b) => (a.ex.kind === b.ex.kind ? 0 : a.ex.kind === 'c' ? -1 : 1) || (bigOrder.indexOf(a.ex.primary) + 9) % 9 - (bigOrder.indexOf(b.ex.primary) + 9) % 9);
  const exercises = plan.map(p => p.item);
  // Ramp sets on loaded compounds: two on the first, one on each later one; isolations go straight in.
  let firstComp = true;
  for (const p of plan) if (p.ex.kind === 'c' && p.ex.load !== 'bw') { p.item.ramp = firstComp ? 2 : 1; firstComp = false; }
  const short = type.m.map(m => ({ m, ...nm[m] })).filter(x => x.need > 0.3).sort((a, b) => b.need - a.need).slice(0, 2);
  const why = [];
  if (short.length) why.push(`${short.map(x => `${MUSCLE_NAME[x.m]} (${fmt(x.done)}/${x.target} sets)`).join(' and ')} ${short.length > 1 ? 'are' : 'is'} furthest behind over the last 7 days, so they lead.`);
  if (capOK && cF < 1) why.push(`You've finished ${Math.round(cap0.completion * 100)}% of prescribed sets lately, so this is sized to what you actually do.`);
  else if (capOK && cap0.completion >= 0.98) why.push(`You've completed everything prescribed in your last ${cap0.n} sessions, so there's one more set than your usual.`);
  if (flags.deload?.active) why.push(`Lighter week, day ${flags.deload.day} of 7: about half the sets, 3 reps in reserve.`);
  else if (flags.deload) why.push(`Lighter week: ${flags.deload.weeks} straight weeks of full training${flags.deload.falling.length ? ` and ${flags.deload.falling.slice(0, 2).join(', ')} slipping` : ''}. About half the sets, 3 reps in reserve, then rebuild.`);
  const swapped = [...capped, ...stalled].filter(id => !usedId.has(id) && type.m.includes(exById(id)?.primary)).map(id => exById(id)?.name).filter(Boolean);
  if (swapped.length) why.push(`Rested ${swapped.slice(0, 3).join(', ')} (${capped.size ? 'maxed out or ' : ''}no progress lately) for a variation.`);
  if (felt === 'crushed') why.push('You said the last session crushed you, so volume is pulled back a notch.');
  if (felt === 'easy') why.push('You said the last session was too easy, so there is a set more.');
  if (energy <= 2) why.push(`Energy ${energy}/5: volume trimmed, leave ~3 reps in the tank.`);
  if (energy >= 4) why.push(`Energy ${energy}/5: push the first compounds, 1–2 reps from failure.`);
  if (sleep < 6) why.push(`${sleep}h sleep: fewer sets, same quality.`);
  if (tight) why.push('Short on time: rests tightened.');
  if ((checkin.sore || []).length) why.push(`Working around sore ${checkin.sore.map(m => MUSCLE_NAME[m].toLowerCase()).join(', ')}.`);
  return { title: `${flags.deload ? 'Lighter ' : ''}${type.name} · ${estMinutes(exercises)} min`, ...(flags.deload ? { deload: true } : {}), source: 'quick', rationale: why.join(' ') || 'Balanced session against your weekly volume targets.', exercises };
}

// ---------- plates & warm-ups ----------
export function plateCalc(total, bar = +S.gear.barWeight || 45) {
  const st = plateStock();
  let side = (total - bar) / 2, out = [];
  if (side < 0) return { ok: false, out: [], left: 0, text: `Lighter than the ${bar} bar` };
  // Exact fit first (with limited pairs greedy can miss a combination that works), else the closest greedy load.
  const fit = (left, i) => { if (left < 0.01) return []; if (i >= st.length) return null; for (let k = Math.min(st[i].n, Math.floor((left + 1e-9) / st[i].p)); k >= 0; k--) { const r = fit(left - k * st[i].p, i + 1); if (r) return [...Array(k).fill(st[i].p), ...r]; } return null; };
  const exact = fit(side, 0);
  if (exact) { out = exact; side = 0; }
  else for (const { p, n } of st) for (let k = n; k > 0 && side >= p - 1e-9; k--) { out.push(p); side -= p; }
  return { ok: side < 0.01, out, left: side < 0.01 ? 0 : side * 2, text: out.length ? out.join(' · ') + ' per side' + (side >= 0.01 ? ` (+${fmt(side)} unloadable)` : '') : 'Empty bar' };
}
// Ramp-up sets before the first working set: n of them (the coach picks 0–4 per lift; 3 when nobody said).
const RAMPS = { 1: [[0.6, 5]], 2: [[0.5, 8], [0.75, 3]], 3: [[0.4, 8], [0.6, 5], [0.8, 3]], 4: [[0.4, 8], [0.55, 5], [0.7, 3], [0.85, 1]] };
export function warmups(work, isBarbell, n = 3) {
  work = +work; n = Math.max(0, Math.min(4, Math.round(+n) || 0)); if (!work || !n) return [];
  const bar = +S.gear.barWeight || 45, r5 = x => Math.max(isBarbell ? bar : 5, Math.round(x / 5) * 5);
  const steps = RAMPS[n].map(([p, r]) => ({ w: r5(work * p), r }));
  return steps.filter((s, i) => s.w < work && (i === 0 || s.w > steps[i - 1].w));
}

// Changeover between two lifts, in seconds: strip this one, load and set up the next, do its ramp sets.
// Plates are counted on both sides; on the same kind of bar only the plates that differ move. Rough on purpose:
// about 6 s a plate, 30 s to walk over and set up a barbell (20 s for anything else), 45 s a ramp set.
export function changeover(from, to, bar = () => +S.gear.barWeight || 45) {
  const exF = exById(from.exId), exT = exById(to.exId);
  const lastW = +([...from.sets].reverse().find(s => s.done)?.w) || 0, nextW = +to.sets.find(s => !s.done)?.w || 0;
  const pl = (ex, e, w) => ex?.load === 'bb' && w > 0 ? plateCalc(w, bar(e)).out : [];
  const a = pl(exF, from, lastW), b = pl(exT, to, nextW);
  let moved = a.length + b.length;
  if (a.length && b.length && bar(from) === bar(to)) { const left = [...b]; let keep = 0; for (const p of a) { const i = left.indexOf(p); if (i >= 0) { left.splice(i, 1); keep++; } } moved -= 2 * keep; }
  const ramp = Math.min(4, +to.ramp || 0);
  return Math.min(300, Math.round(moved * 2 * 6 + (exT?.load === 'bb' ? 30 : 20) + ramp * 45));
}

// ---------- progress flags: what a coach watching the log would notice ----------
// stalls: a lift done 3+ times recently with no better top set in its last 3 sessions.
// capped: a lift stuck at the equipment's heaviest load with reps running past ~20.
// deload: 5+ straight training weeks with lifts slipping or sessions rated hard, or 8+ weeks regardless.
export function trainingFlags(now = Date.now()) {
  const ws = lifts().filter(w => w.start > now - 56 * DAY), by = {};
  for (const w of ws) for (const e of w.exercises) {
    const ds = doneSets(e); if (!ds.length) continue;
    const top = Math.max(...ds.map(s => +s.w || 0)), reps = ds.filter(s => (+s.w || 0) === top).reduce((a, s) => a + +s.r, 0);
    (by[e.exId] = by[e.exId] || []).push({ start: w.start, top, reps, sets: ds, hi: e.repRange?.[1] });
  }
  const better = (a, b) => a.top > b.top || (a.top === b.top && a.reps > b.reps);
  const stalls = [], capped = [], falling = [];
  for (const [id, ss] of Object.entries(by)) {
    const ex = exById(id), last = ss[ss.length - 1], cap = loadCap(ex);
    if (cap < Infinity && last.top >= cap && last.sets.some(s => +s.r >= Math.max(20, (last.hi || 15) + 5))) { capped.push({ id, name: ex.name, txt: `${fmt(last.top)}×${last.sets.map(s => s.r).join('/')}` }); continue; }
    if (ss.length < 3 || last.start < now - 21 * DAY) continue;
    const tail = ss.slice(-3), before = ss.slice(0, -3), ref = before.length ? before.reduce((b, x) => better(x, b) ? x : b) : tail[0];
    const moved = (before.length ? tail : tail.slice(1)).some(x => better(x, ref));
    if (!moved) stalls.push({ id, name: ex.name, txt: tail.map(x => `${fmt(x.top) || 'BW'}×${x.sets.filter(s => (+s.w || 0) === x.top).map(s => s.r).join('/')}`).join(' → ') });
    if (better(tail[0], last) && (tail[0].top > last.top || tail[0].reps - last.reps >= 2)) falling.push(ex.name);
  }
  // straight training weeks: rolling 7-day blocks back from today with at least half the usual hard sets
  const weekSets = k => ws.filter(w => w.start >= weekFrom(k, now) && w.start < weekFrom(k - 1, now)).reduce((a, w) => a + w.exercises.reduce((b, e) => b + doneSets(e).length, 0), 0);
  const all = Array.from({ length: 8 }, (_, k) => weekSets(k)), typ = [...all].sort((a, b) => b - a)[2] || 0;
  // A deload already taken: sessions titled or explained as one. It runs 7 days from its first session, and the streak restarts after it.
  const dls = lifts().filter(w => w.start > now - 28 * DAY && w.start <= now && (w.deload || /\bde-?load|\blighter\b/i.test(w.title || ''))).map(w => w.start);
  const lastDl = dls.length ? Math.max(...dls) : 0, dlStart = lastDl ? Math.min(...dls.filter(t => t > lastDl - 7 * DAY)) : 0;
  const dlDay = dlStart ? Math.round((dayStart(now) - dayStart(dlStart)) / DAY) + 1 : 0; // calendar days, day 1 = the first lighter session's day
  if (dlStart && dlDay <= 7) return { stalls, capped, deload: { active: true, day: dlDay, weeks: 0, falling, hard: 0 } };
  let weeks = 0; while (weeks < 8 && typ > 0 && all[weeks] >= typ * 0.5 && !(lastDl && lastDl >= weekFrom(weeks, now))) weeks++;
  const hard = lifts().slice(-4).filter(w => ['hard', 'crushed'].includes(w.post?.effort)).length;
  const deload = weeks >= 8 || (weeks >= 5 && (falling.length >= 2 || hard >= 3)) ? { weeks, falling, hard } : null;
  return { stalls, capped, deload };
}
