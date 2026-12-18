import { MUSCLES, MUSCLE_NAME, EQUIPMENT, SESSION_TYPES } from './data.js';
import { isPractice, practiceWeek, findExercise, S, save, saveSoon, replaceState, exportState, exercisesChanged, DAY, uid, dayKey, dayStart, weekFrom, fmt, allExercises, exById, isAvailable, addCustomExercise, doneSets, lifts, e1rm, workoutStats, workoutMuscles, muscleVolume, targets, lastPerf, exerciseSeries, liftHistory, bestE1rm, trainedExercises, addWorkout, latestWeight, setBodyWeight, setSleep, loadCap, maxBarLoad, sideGaps, setMuscles } from './store.js';
import { recommend, weekPace, trainingFlags, generateLocal, makeExercise, estMinutes, plateCalc, warmups, changeover, progression, liveAdjust, offTarget } from './engine.js';
import { listModels, chat, systemPrompt, splitWorkoutBlocks, planToWorkout, generateAI, readCardioImage, dayCall, liveCoach, livePrompt, writePlaybook, isOld } from './ai.js';
import { importStrong, importWithings } from './importers.js';
import { lineChart, sparkline, ladder, bestKey, initCharts } from './charts.js';
import { isNative, BUILD, restAlert, cardioAlerts, allowAlerts, haptic, shareFile, healthConnect, healthPull, gazeStart, gazeStop } from './native.js';
import { watchEyes, gazeWords, classify, GAZE_WHY } from './gaze.js';
import { mantraFor, voiced, needsMantra, record, transcribe, matches, normalize, listening, cancelListen, markAway, MANTRA_MODEL } from './mantra.js';
import { cleanClip, echoPlayer, chime, unlockAudio } from './voice.js';
import { measureTone, toneVsUsual, toneLog, feltVsRead, MEASURES } from './tone.js';
import { addPhotos, loadPhoto, photoUrl, removePhoto, randomPhoto } from './photos.js';
import { syncNutrition, importNutritionBackup, nutritionKey, nutritionView, NUTRITION_URL } from './nutrition.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ui = { tab: 'today', view: S.active ? 'workout' : null, busy: false, building: false, stream: null, msg: '', trendEx: null, tpl: null, pick: null, models: null, modelSort: 'name', plan: null };
const U = () => S.profile.units;
const clock = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const dateLabel = t => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
const ICON = {
  today: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>', history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  progress: '<path d="M4 19V10M10 19V5M16 19v-7M21 19H3"/>', coach: '<path d="M4 5h16v11H9l-5 4z"/>', you: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
};
const icon = n => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICON[n]}</svg>`;

function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), ms);
}
function getRoot(path) { return path.startsWith('ui.') ? [ui, path.slice(3)] : [S, path]; }
function setPath(path, val) { let [o, p] = getRoot(path); const ks = p.split('.'); for (const k of ks.slice(0, -1)) o = o[k]; o[ks[ks.length - 1]] = val; }
function getPath(path) { let [o, p] = getRoot(path); for (const k of p.split('.')) o = o?.[k]; return o; }
const chips = (path, opts, cur) => `<div class="chips">${opts.map(([v, l]) => `<button class="chip ${String(cur) === String(v) ? 'on' : ''}" data-a="set" data-path="${path}" data-val="${esc(v)}">${esc(l)}</button>`).join('')}</div>`;

function checkin() {
  const k = dayKey();
  if (!S.today || S.today.date !== k) {
    const sl = S.sleepLog.find(x => x.date === k);
    S.today = { date: k, energy: 3, sleep: sl ? sl.hours : 7, time: +S.profile.sessionMin || 60, focus: 'auto', sore: [], note: '', food: {} };
  }
  S.today.food = S.today.food || {};
  return S.today;
}

const cardioTxt = c => [`${fmt(c.min)} min`, c.dist && `${c.dist} mi`, c.incline && `incline ${c.incline}%`, c.speed && `${c.speed} mph`, c.hr && `avg HR ${c.hr}`, c.cal && `${c.cal} kcal`].filter(Boolean).join(' · ');
function cardioSheet() {
  const c = ui.cardio, f = (k, label, mode = 'decimal') => `<label><span>${label}</span><input inputmode="${mode}" data-bind="ui.cardio.${k}" value="${esc(c[k])}"></label>`;
  openSheet(`<h2>Log cardio</h2>
  <label class="btn wide ${ui.reading ? 'busy' : ''}">${ui.reading ? '<span class="spin"></span> Reading the screenshot…' : 'Read it from a screenshot'}<input type="file" accept="image/*" data-file="cardio" hidden ${ui.reading ? 'disabled' : ''}></label>
  <p class="muted small">${c.from ? esc(c.from) : 'Screenshot the workout summary in Apple Fitness and pick it here. The image goes to your OpenRouter model, the numbers land below for you to check.'}</p>
  <div class="field"><span>Type</span>${chips('ui.cardio.kind', [['walk', 'Incline walk'], ['run', 'Run'], ['row', 'Row'], ['other', 'Other']], c.kind)}</div>
  <div class="three">${f('min', 'Minutes')}${f('dist', 'Miles')}${f('incline', 'Incline %')}</div>
  <div class="three">${f('speed', 'Speed mph')}${f('hr', 'Avg HR', 'numeric')}${f('cal', 'Active kcal', 'numeric')}</div>
  <label class="field"><span>Date</span><input type="date" data-bind="ui.cardio.date" value="${esc(c.date)}" max="${dayKey()}"></label>
  <button class="btn primary big" data-a="walkSave">Log it</button>`);
}
async function readCardio(file) {
  if (!S.ai.key) return keySheet();
  ui.reading = true; cardioSheet();
  try {
    const bmp = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    const j = await readCardioImage(cv.toDataURL('image/jpeg', 0.85)), c = ui.cardio, r1 = x => Math.round(x * 10) / 10;
    Object.assign(c, { kind: ['run', 'walk', 'other'].includes(j.kind) ? j.kind : 'other', min: r1(+j.minutes), dist: +j.distance_mi > 0 ? Math.round(j.distance_mi * 100) / 100 : '', hr: +j.avg_hr > 0 ? Math.round(j.avg_hr) : '', cal: +j.active_cal > 0 ? Math.round(j.active_cal) : (+j.total_cal > 0 ? Math.round(j.total_cal) : ''), date: /^\d{4}-\d\d-\d\d$/.test(j.date || '') && j.date <= dayKey() ? j.date : c.date });
    c.speed = c.dist ? r1(c.dist / c.min * 60) : ''; if (c.kind !== 'walk') c.incline = '';
    c.from = `Read by ${j.model.split('/').pop()}${j.swapped ? ' (your coach model can\'t see images)' : ''}${j.avg_pace ? ` · pace ${j.avg_pace}` : ''}. Check the numbers, then log.`;
  } catch (e) { toast(e.message, 5000); }
  ui.reading = false; if ($('#sheet').classList.contains('on')) cardioSheet();
}

function nutritionCard() {
  const nv = nutritionView(), bw = +latestWeight() || 0;
  if (!nv && isNative) {
    const wk = (S.foodLog || []).filter(x => x.date >= dayKey(Date.now() - 6 * DAY) && x.kcal > 0), avg = k => Math.round(wk.reduce((a, x) => a + x[k], 0) / wk.length);
    const withP = wk.filter(x => x.p > 0), avgP = withP.length ? Math.round(withP.reduce((a, x) => a + x.p, 0) / withP.length) : 0, bw = +latestWeight() || 0;
    return `<section class="card"><h2>Fuel</h2><p class="muted small">Type what you've eaten so far under <b>How you're showing up</b> above, before a workout and again later if you like. The coach reads each day next to that day's training.</p>
    ${wk.length ? `<p class="muted small">Last 7 days: ${wk.length}/7 entered · ${avg('kcal').toLocaleString()} kcal average${avgP ? ` · ${avgP} g protein${bw && U() === 'lb' ? ` (${(avgP / bw).toFixed(2)} g/lb)` : ''}` : ''}.</p>` : ''}</section>`;
  }
  if (!nv) return `<section class="card"><div class="head"><h2>Fuel</h2><a class="link" href="${NUTRITION_URL}">Open Nutrition ›</a></div><p class="muted small">Log food in your Nutrition app and it shows up here and in what the coach reads. If the two apps are separate home-screen icons they can't see each other's data: export a backup from Nutrition and import it under You → Data.</p></section>`;
  const t = nv.target, d = nv.today, meter = (label, v, goal, unit) => `<div class="fuel"><span>${label}</span><b>${v ?? '—'}<small>${goal ? ` / ${goal}` : ''} ${unit}</small></b><div class="bt"><i style="width:${goal && v ? Math.min(100, v / goal * 100) : 0}%"></i></div></div>`;
  return `<section class="card"><div class="head"><h2>Fuel</h2>${isNative ? '' : `<a class="link" href="${NUTRITION_URL}">Open Nutrition ›</a>`}</div>
  ${d && d.n ? `<div class="two">${meter('Protein today', d.p, t?.p, 'g')}${meter('Energy today', d.kcal, t?.kcal, 'kcal')}</div>${d.unmeasured ? `<p class="muted small">Plus ${d.unmeasured} thing${d.unmeasured > 1 ? 's' : ''} eaten without numbers.</p>` : ''}` : `<p class="muted">Nothing logged today${t ? ` · reference ${t.p} g protein, ${t.kcal} kcal` : ''}.</p>`}
  <p class="muted small">Last 7 days: ${nv.logged}/7 tracked${nv.avgP ? ` · ${nv.avgP} g protein${bw && U() === 'lb' ? ` (${(nv.avgP / bw).toFixed(2)} g/lb)` : ''} and ${nv.avgKcal} kcal on tracked days` : ''}${nv.source === 'file' ? ` · from a backup imported ${new Date(nv.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ''}</p></section>`;
}

// ---------- barbell loading picture ----------
const barOf = e => { const k = e.bar || S.barPref[e.exId] || (/\bez\b/i.test(e.name) ? 'ez' : 'oly'); return { k, w: k === 'ez' ? (+S.gear.ezWeight || 0) : (+S.gear.barWeight || 45) }; };
const plateTarget = e => +(e.sets.find(s => !s.done && +s.w > 0) || [...e.sets].reverse().find(s => +s.w > 0) || {}).w || 0;
function plateVis(e, w = plateTarget(e)) {
  w = +w || 0; const bar = barOf(e);
  if (!w) return `<div class="pinfo"><span class="muted small">Enter a weight and the plates show up here.</span></div>`;
  const pc = plateCalc(w, bar.w);
  if (w < bar.w) return `<div class="pinfo"><b>${fmt(w)} ${U()}</b><span class="muted small">Lighter than the ${fmt(bar.w)} ${U()} bar</span></div>`;
  const plate = p => `<i class="pl ${p >= 45 ? 'p45' : ''}" style="height:${Math.round(24 + Math.sqrt(p / 45) * 44)}px;width:${p >= 25 ? 22 : p >= 10 ? 17 : 13}px"><span>${fmt(p)}</span></i>`;
  return `<div class="pinfo"><b>${fmt(w)} ${U()}</b><span class="${pc.left ? 'danger' : 'muted'} small">${pc.left ? `Can't load ${fmt(pc.left)} ${U()} with your plates` : pc.out.length ? `Each side: ${pc.out.map(fmt).join(' + ')}` : 'Empty bar'}</span></div>
  <div class="pbar" role="img" aria-label="${fmt(bar.w)} ${U()} bar, each side: ${pc.out.map(fmt).join(', ') || 'no plates'}"><span class="grip">${fmt(bar.w)} ${U()}</span><span class="collar"></span>${pc.out.map(plate).join('')}<span class="sleeve"></span></div>`;
}
function plateBox(e, ei) {
  const bar = barOf(e);
  return `<div class="plates" id="pl${ei}"><div class="pvis">${plateVis(e)}</div>
  <div class="pctl"><button class="chip sm ${bar.k === 'oly' ? 'on' : ''}" data-a="barSet" data-ei="${ei}" data-v="oly">Olympic ${fmt(S.gear.barWeight)}</button><button class="chip sm ${bar.k === 'ez' ? 'on' : ''}" data-a="barSet" data-ei="${ei}" data-v="ez">EZ bar</button>${bar.k === 'ez' ? `<input class="ezw" inputmode="decimal" data-num="1" data-bind="gear.ezWeight" data-ei="${ei}" value="${esc(S.gear.ezWeight)}" aria-label="EZ bar weight"><span class="muted small">${U()}</span>` : ''}</div></div>`;
}

// ================= views =================
function vOnboard() {
  const p = S.profile;
  return `<div class="onboard">
  <div class="brand">Hyper</div>
  <h1>Let's set up your gym.</h1>
  <p class="muted">Everything stays on this device. Change any of it later.</p>
  <section class="card"><h2>You</h2>
    <label class="field"><span>Bodyweight</span><div class="inline"><input inputmode="decimal" data-bind="profile.bodyweight" value="${esc(p.bodyweight)}" placeholder="e.g. 180">${chips('profile.units', [['lb', 'lb'], ['kg', 'kg']], p.units)}</div></label>
    <label class="field"><span>Training experience</span>${chips('profile.experience', [['beginner', '< 1 yr'], ['intermediate', '1–4 yrs'], ['advanced', '5+ yrs']], p.experience)}</label>
    <label class="field"><span>Lifting days per week</span>${chips('profile.daysPerWeek', [[3, '3'], [4, '4'], [5, '5']], p.daysPerWeek)}</label>
    <label class="field"><span>Usual session length</span>${chips('profile.sessionMin', [[30, '30m'], [45, '45m'], [60, '60m'], [75, '75m'], [90, '90m']], p.sessionMin)}</label>
    <label class="field"><span>Anything the coach must work around?</span><textarea data-bind="profile.notes" rows="2" placeholder="Injuries, asymmetries, movements that don't agree with you…">${esc(p.notes)}</textarea></label>
  </section>
  <section class="card"><h2>Equipment</h2><p class="muted small">Pre-checked from your garage photos. Fix anything I got wrong — the white multi-gym especially.</p>${equipList()}</section>
  <section class="card"><h2>Coach <span class="muted small">optional</span></h2>
    <p class="muted small">Paste an OpenRouter key to get AI-built sessions and a coach that reads your log. Without it the app still builds workouts offline.</p>
    <label class="field"><span>OpenRouter API key</span><input type="password" autocomplete="off" data-bind="ai.key" value="${esc(S.ai.key)}" placeholder="sk-or-…"></label>
  </section>
  <button class="btn primary big" data-a="onboardDone">Start training</button></div>`;
}
const equipList = () => `<div class="checks">${EQUIPMENT.map(e => `<button class="check ${S.equipment[e.id] ? 'on' : ''}" data-a="toggle" data-path="equipment.${e.id}"><i></i>${esc(e.name)}</button>`).join('')}</div>`;

// Concentric progress rings: one per item, outermost first.
function rings(items, size = 128) {
  const sw = 13, gap = 3, c = size / 2;
  return `<svg class="rings" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${esc(items.map(i => i.label).join(', '))}">${items.map((it, i) => {
    const r = c - sw / 2 - i * (sw + gap), L = 2 * Math.PI * r, p = Math.max(0, Math.min(1, it.pct || 0));
    return `<circle class="${it.cls} trk" cx="${c}" cy="${c}" r="${r}" stroke-width="${sw}"/>${p > 0.005 ? `<circle class="${it.cls}" cx="${c}" cy="${c}" r="${r}" stroke-width="${sw}" stroke-linecap="round" stroke-dasharray="${(p * L).toFixed(1)} ${L.toFixed(1)}" transform="rotate(-90 ${c} ${c})"/>` : ''}`;
  }).join('')}</svg>`;
}
// The rolling week at a glance (today and the 6 days before): lifts against the goal, sets against target, average
// sleep, and the 7 days themselves.
function hero() {
  const now = Date.now(), { n, goal } = weekPace(now);
  const vol = muscleVolume(weekFrom()), T = targets();
  const got = Math.round(MUSCLES.reduce((a, m) => a + Math.min(vol[m.id] || 0, T[m.id]), 0)), want = MUSCLES.reduce((a, m) => a + T[m.id], 0);
  const sl = S.sleepLog.filter(x => x.date >= dayKey(weekFrom())), avg = sl.length ? Math.round(sl.reduce((a, x) => a + x.hours, 0) / sl.length * 10) / 10 : 0;
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(dayStart(now, i)), k = dayKey(d), ws = S.workouts.filter(w => dayKey(w.start) === k);
    const kind = ws.some(w => w.exercises?.some(e => !isPractice(e))) ? 'lift' : ws.some(w => w.cardio) ? 'walk' : '';
    days.push(`<div class="day ${kind} ${i === 0 ? 'now' : ''}"><i></i><span>${d.toLocaleDateString('en-US', { weekday: 'narrow' })}</span></div>`);
  }
  const stat = (cls, label, v, sub) => `<div class="hstat"><span>${label}</span><b class="num ${cls}">${v}<small>${sub}</small></b></div>`;
  return `<section class="hero"><div class="hrow">${rings([{ cls: 'c1', pct: n / goal, label: `${n} of ${goal} lifts` }, { cls: 'c3', pct: got / want, label: `${got} of ${want} sets in the last 7 days` }, { cls: 'c2', pct: avg / 8, label: `${avg || 'no'} hours average sleep` }])}
    <div class="hstats">${stat('c1', 'Lifts, 7 days', n, `/${goal}`)}${stat('c3', 'Sets on target', got, `/${want}`)}${stat('c2', 'Sleep, 7-day', avg ? fmt(avg) : '–', avg ? ' h' : '')}</div></div>
    <div class="days">${days.join('')}</div></section>`;
}

// "Quads · glutes, hamstrings" under an exercise: tap to correct it, and the correction is used everywhere.
const musText = id => { const x = exById(id); return `<b>${MUSCLE_NAME[x.primary] || x.primary}</b>${x.secondary.length ? ' · ' + x.secondary.map(m => MUSCLE_NAME[m] || m).join(', ') : ''}`; };
const musLine = id => exById(id).kind === 'practice' ? '' : `<button class="mus" data-a="musEdit" data-id="${esc(id)}" aria-label="Muscles worked, tap to correct">${musText(id)}</button>`;
function musPop(id, m) {
  const x = exById(id), cur = m || { primary: x.primary, secondary: [...x.secondary] }, fixed = !!S.exInfo[id]?.muscles;
  const chip = (k, on, a) => `<button class="chip sm ${on ? 'on' : ''}" data-a="${a}" data-m="${k}">${MUSCLE_NAME[k]}</button>`;
  let el = $('#pop'); if (!el) { el = document.createElement('div'); el.id = 'pop'; document.body.append(el); }
  el._m = { id, ...cur };
  el.innerHTML = `<div class="backdrop" data-a="musClose"></div><div class="panel"><h2>${esc(x.name)}</h2><p class="muted small">What it works. Your answer is used for weekly sets, recovery and what the coach sees, past sessions included.</p>
    <div class="field"><span>Mainly</span><div class="chips">${MUSCLES.map(q => chip(q.id, q.id === cur.primary, 'musMain')).join('')}</div></div>
    <div class="field"><span>Also</span><div class="chips">${MUSCLES.filter(q => q.id !== cur.primary).map(q => chip(q.id, cur.secondary.includes(q.id), 'musAlso')).join('')}</div></div>
    <div class="row"><button class="btn primary" data-a="musSave">Save</button>${fixed ? '<button class="btn" data-a="musReset">Undo my correction</button>' : ''}<button class="btn ghost" data-a="musClose">Cancel</button></div></div>`;
  el.classList.add('on');
}
// ---------- long text a model wrote, and mantra lines that must fit ----------
// Shown whole, folded to 3 lines until tapped (More / Less); fitText() marks the ones that actually overflow. The
// open state survives re-renders, keyed by the text. html must already be escaped.
const hashTxt = t => { let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };
const fold = (html, cls = '') => { if (!html) return ''; const k = hashTxt(html); return `<div class="fold${ui.open?.has(k) ? ' open over' : ''}" data-a="unfold" data-k="${k}"><p class="ft ${cls}">${html}</p></div>`; };
// A mantra line never gets cut: the type shrinks until the line fits in a few lines (4 on the full-screen picture,
// 3 in a card), down to a floor; past that it wraps onto more lines rather than lose words.
function fitText() {
  for (const el of document.querySelectorAll('.say')) {
    const w = el.clientWidth; if (!w) continue; // hidden: fit it once it shows
    const key = `${w}|${el.textContent}`; if (el.dataset.fit === key) continue;
    const big = !!el.closest('.mtext'), lines = big ? 4 : 3, min = big ? 18 : 15;
    el.style.fontSize = '';
    let size = parseFloat(getComputedStyle(el).fontSize);
    while (size > min && el.scrollHeight > parseFloat(getComputedStyle(el).lineHeight) * lines + 2) { size -= 1; el.style.fontSize = size + 'px'; }
    el.dataset.fit = key;
  }
  for (const el of document.querySelectorAll('.fold:not(.open)')) { const t = el.firstElementChild; if (t?.clientWidth) el.classList.toggle('over', t.scrollHeight > t.clientHeight + 2); }
}
// Re-fit whenever elements are added (renders, paints, sheets) and when the screen turns; clock ticks only swap text.
let fitQ = 0;
const fitSoon = () => { if (!fitQ) fitQ = requestAnimationFrame(() => { fitQ = 0; fitText(); }); };
new MutationObserver(ms => { if (ms.some(m => [...m.addedNodes].some(n => n.nodeType === 1))) fitSoon(); }).observe(document.body, { childList: true, subtree: true });
addEventListener('resize', fitSoon);
const musRefresh = id => document.querySelectorAll(`.mus[data-id="${CSS.escape(id)}"]`).forEach(b => { b.innerHTML = musText(id); });
function planRows(exs) {
  return `<ol class="plan">${exs.map(e => `<li><div><b>${esc(e.name)}</b>${musLine(e.exId)}<span class="muted small">${isPractice(e) ? e.sets.length + ' practice sets' : `${e.ramp ? e.ramp + ' ramp + ' : ''}${e.sets.length} × ${e.repRange[0]}–${e.repRange[1]} · RIR ${e.rir}`} · rest ${clock(e.restSec)}${e.sets[0]?.w ? ` · ${e.sets[0].w} ${U()}` : ''}</span>${e.note ? fold(esc(e.note), 'note') : ''}</div></li>`).join('')}</ol>`;
}

const wuWhat = k => [k.where, `${k.min} min`, k.incline && `${k.incline}% incline`, k.speed && `${k.speed} mph`].filter(Boolean).join(' · ');
const warmRow = k => `<div class="crow"><b>First: ${esc(k.name)}</b>${fold(`${esc(wuWhat(k))}${k.note ? ' · ' + esc(k.note) : ''}${k.mantras?.length ? ` · ${k.mantras.length} mantra lines` : ''}`, 'muted small')}</div>`;
const planMin = p => (p.exercises.length ? estMinutes(p.exercises) : 0) + (p.exercises.length && p.warmup ? p.warmup.min : 0) + (p.cardio?.min || 0);
// Food typed in on Today: kept per day (the latest numbers win) so the coach can read eating against training.
const LAST_ATE = [[0, 'Just now'], [1, '1 h ago'], [2, '2 h'], [3, '3 h'], [4, '4 h+'], ['fasted', 'Not yet today']];
function lastAteChips(f) {
  const h = +f.lastAteAt > 0 ? (Date.now() - f.lastAteAt) / 36e5 : null, cur = f.fasted ? 'fasted' : h == null ? '' : Math.min(4, Math.round(h));
  return `<div class="chips">${LAST_ATE.map(([v, l]) => `<button class="chip sm ${String(cur) === String(v) ? 'on' : ''}" data-a="lastAte" data-h="${v}">${l}</button>`).join('')}</div>${h != null && !f.fasted ? `<span class="muted small">Ate around ${new Date(f.lastAteAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} (about ${fmt(Math.round(h * 2) / 2)} h ago).</span>` : ''}`;
}
function syncFood() {
  const c = checkin(), f = c.food, has = +f.kcal > 0 || +f.p > 0 || +f.c > 0 || +f.f > 0 || f.fasted || +f.lastAteAt > 0;
  S.foodLog = (S.foodLog || []).filter(x => x.date !== c.date);
  if (has) S.foodLog.push({ date: c.date, kcal: +f.kcal || 0, p: +f.p || 0, c: +f.c || 0, f: +f.f || 0, ...(f.fasted ? { fasted: true } : {}), ...(+f.lastAteAt > 0 ? { lastAteAt: f.lastAteAt } : {}), at: Date.now() });
  S.foodLog = S.foodLog.filter(x => x.date >= dayKey(Date.now() - 120 * DAY));
}
const ENERGY = [[1, 'Wrecked'], [2, 'Low'], [3, 'OK'], [4, 'Good'], [5, 'Charged']];
function vToday() {
  const c = checkin(), rec = recommend(c), h = new Date().getHours();
  const hello = h < 5 ? 'Night shift' : h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : h < 22 ? 'Evening' : 'Late one';
  const d = S.draft;
  const backupDue = S.workouts.length >= 5 && Date.now() - Math.max(S.lastBackup || 0, S.backupSnooze || 0) > 21 * DAY;
  const sum = [`Energy ${ENERGY.find(e => e[0] === +c.energy)?.[1] || 'OK'}`, `${fmt(c.sleep)} h sleep`, `${c.time} min`, c.focus !== 'auto' && SESSION_TYPES[c.focus]?.name, c.sore.length && `${c.sore.length} sore`, +c.food?.kcal > 0 && `${Math.round(c.food.kcal)} kcal eaten`].filter(Boolean).join(' · ');
  return `<header class="top"><div><div class="eyebrow">${new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}</div><h1>${hello}${S.profile.name ? ', ' + esc(S.profile.name) : ''}</h1></div></header>
  ${hero()}
  ${S.activeCardio ? `<button class="card resume" data-a="cardioResume"><div><b>${CKIND[S.activeCardio.kind]}</b><span class="muted small">${S.activeCardio.end ? 'Finished, not logged yet' : 'In progress'} · <span id="cel">${clock(cElapsed(S.activeCardio))}</span></span></div><span class="btn primary sm">${S.activeCardio.end ? 'Log it' : 'Resume'}</span></button>` : ''}
  ${S.nextCardio && !S.active && !S.activeCardio ? `<section class="card resume"><div><b>Next: ${CKIND[S.nextCardio.kind]}</b><span class="muted small">${esc(cRx(S.nextCardio))}${S.nextCardio.mantras?.length ? ` · ${S.nextCardio.mantras.length} mantra lines` : ''}</span></div><div class="row"><button class="btn ghost sm" data-a="cardioNextDrop">Skip</button><button class="btn primary sm" data-a="cardioNext">Start</button></div></section>` : ''}
  ${S.active ? `<button class="card resume" data-a="resume"><div><b>${esc(S.active.title)}</b><span class="muted small">In progress · <span id="elapsed2">${clock((Date.now() - S.active.start) / 1000)}</span></span></div><span class="btn primary sm">Resume</span></button>` : ''}
  <section class="card call"><h2>${esc(rec.head)}</h2><p class="muted">${esc(rec.detail)}</p>
    ${callBox(c.call)}
    <button class="btn primary big" data-a="buildAI" ${ui.building ? 'disabled' : ''}>${ui.building ? '<span class="spin"></span> Coach is thinking…' : 'Build with coach'}</button>
    <p class="muted small" style="text-align:center;margin:6px 0 0">Decides lift, cardio, both or rest from your stats, then builds it.</p>
    <div class="row"><button class="btn" data-a="buildQuick">Quick build (lifting, offline)</button></div>
    <button class="cisum" data-a="toggle" data-path="ui.ciOpen" aria-expanded="${!!ui.ciOpen}"><span><b>How you're showing up</b><span class="muted small">${esc(sum)}${(c.note || '').trim() ? ` · “${esc(c.note.trim().slice(0, 40))}${c.note.trim().length > 40 ? '…' : ''}”` : ''}</span></span><span class="chev ${ui.ciOpen ? 'open' : ''}">›</span></button>
    ${ui.ciOpen ? `<div class="ci">
      <div class="field"><span>Energy</span>${chips('today.energy', ENERGY, c.energy)}</div>
      <div class="field two"><div><span>Sleep</span><div class="stepper"><button data-a="step" data-path="today.sleep" data-d="-0.5" aria-label="Less sleep">−</button><b class="num">${fmt(c.sleep)} h</b><button data-a="step" data-path="today.sleep" data-d="0.5" aria-label="More sleep">+</button></div></div>
        <div><span>Time</span><div class="stepper"><button data-a="step" data-path="today.time" data-d="-5" aria-label="Less time">−</button><b class="num">${c.time} min</b><button data-a="step" data-path="today.time" data-d="5" aria-label="More time">+</button></div></div></div>
      <div class="field"><span>Focus</span>${chips('today.focus', [['auto', 'Auto'], ...Object.entries(SESSION_TYPES).map(([k, v]) => [k, v.name])], c.focus)}</div>
      <div class="field"><span>Sore</span><div class="chips">${MUSCLES.map(m => `<button class="chip sm ${c.sore.includes(m.id) ? 'on' : ''}" data-a="sore" data-m="${m.id}">${m.name}</button>`).join('')}</div></div>
      <div class="field"><span>Eaten so far today <span class="muted small">(protein, carbs, fat optional)</span></span>
        <div class="four">${[['kcal', 'Calories', 'numeric'], ['p', 'Protein g', 'numeric'], ['c', 'Carbs g', 'numeric'], ['f', 'Fat g', 'numeric']].map(([k, l, m]) => `<label><span class="muted small">${l}</span><input inputmode="${m}" data-num="1" data-bind="today.food.${k}" value="${esc(c.food[k] ?? '')}" placeholder="—"></label>`).join('')}</div>
        <span class="muted small">Update it later in the day too: every day you enter is kept, so the coach sees your week of eating next to your workouts.</span></div>
      <div class="field"><span>Last ate</span>${lastAteChips(c.food)}</div>
      <label class="field"><span>Anything the coach should know today?</span><textarea rows="2" data-bind="today.note" placeholder="Short on time, elbow is cranky, want legs, keep it to the multi-gym…">${esc(c.note || '')}</textarea></label>
    </div>` : ''}
  </section>
  ${d?.rest ? `<section class="card draft" id="draft"><div class="eyebrow">Coach · rest day</div><h2>${esc(d.title)}</h2>${d.rationale ? `${fold(esc(d.rationale), 'muted')}` : ''}
    <div class="row"><button class="btn" data-a="buildAI" data-force="1" ${ui.building ? 'disabled' : ''}>Train anyway</button><button class="btn" data-a="draftDrop">Got it</button></div></section>` : d ? `<section class="card draft" id="draft"><div class="eyebrow">${d.source === 'coach' ? `Coach · ${esc(S.ai.model.split('/').pop())}` : 'Quick build'} · ~${planMin(d)} min${d.exercises.length ? ` · ${d.exercises.reduce((a, e) => a + e.sets.length, 0)} sets` : ''}</div><h2>${esc(d.title)}</h2>${d.rationale ? `${fold(esc(d.rationale), 'muted')}` : ''}${d.exercises.length && d.warmup ? warmRow(d.warmup) : ''}${d.exercises.length ? planRows(d.exercises) : ''}${d.cardio ? cardioRow(d.cardio).replace('Then: ', d.exercises.length ? 'Then: ' : '') : ''}
    <button class="btn primary big" data-a="startDraft">${d.exercises.length ? 'Start workout' : 'Start cardio'}</button><div class="row">${d.exercises.length ? '<button class="btn" data-a="draftTpl">Save as template</button>' : ''}<button class="btn" data-a="draftDrop">Discard</button></div></section>` : ''}
  ${backupDue ? `<section class="card"><h2>Back up your log</h2><p class="muted small">${S.workouts.length} sessions live only in this browser${S.lastBackup ? `, last saved ${dateLabel(S.lastBackup)}` : ' and have never been saved out'}. Clearing site data or a phone restore would take them.</p><div class="row"><button class="btn primary" data-a="exportData">Save a backup file</button><button class="btn" data-a="backupLater">Later</button></div></section>` : ''}
  ${nutritionCard()}
  <section class="card"><div class="head"><h2>Templates</h2><button class="link" data-a="tplNew">New</button></div>
    ${S.templates.length ? `<div class="list">${S.templates.map(t => `<button class="item" data-a="tplOpen" data-id="${t.id}"><div><b>${esc(t.name)}</b><span class="muted small clip2">${t.exercises.map(e => esc(exById(e.exId).name)).join(', ')}</span></div><span class="chev">›</span></button>`).join('')}</div>` : '<p class="muted small">No templates. Build one, or ask the coach to.</p>'}
  </section>
  <section class="card flush"><div class="list">
    <button class="item" data-a="cardioStart"><div><b>Start timed cardio</b><span class="muted small">A running clock for the treadmill, rower or a walk${S.mantra.on ? `, with your mantra every ${clock(cGap())}` : ''}</span></div><span class="chev">›</span></button>
    <button class="item" data-a="walkSheet"><div><b>Log cardio</b><span class="muted small">Walk, run or row, typed or read from a screenshot</span></div><span class="chev">›</span></button>
    <button class="item" data-a="emptyStart"><div><b>Start an empty workout</b><span class="muted small">Add lifts as you go</span></div><span class="chev">›</span></button>
    <button class="item" data-a="ask" data-q="Look at my saved templates and my log. Tell me what's wrong with the current split, then design a better week for hypertrophy with my equipment and give me the first session."><div><b>Have the coach rebuild my split</b><span class="muted small">Reads your templates and log, then proposes a week</span></div><span class="chev">›</span></button>
  </div></section>`;
}

const callRx = k => [k.where, `${k.min} min`, k.incline && `incline ${k.incline}%`, k.speed && `${k.speed} mph`].filter(Boolean).join(' · ');
function callBox(k) {
  if (!k) return '';
  return `<div class="live"><div class="eyebrow acc">Coach's call</div><b>${esc(k.headline || ({ lift: 'Lift', cardio: 'Cardio', rest: 'Rest' })[k.call])}</b>${fold(esc(k.why))}
  ${k.cardio ? `<span class="muted small">${esc(callRx(k.cardio))}${k.cardio.note ? ' · ' + esc(k.cardio.note) : ''}</span>` : ''}
  <div class="row">${k.call === 'lift' ? '<button class="btn primary sm" data-a="callBuild">Build that session</button>' : k.call === 'cardio' && k.cardio ? '<button class="btn primary sm" data-a="callStart">Start it</button><button class="btn sm" data-a="callCardio">Log it</button>' : ''}<button class="btn ghost sm" data-a="callDrop">Clear</button></div></div>`;
}

// ---------- set-by-set coaching ----------
const LIVE = [['off', 'Off'], ['button', 'When I ask'], ['auto', 'Automatic']];
const norm = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
function liveBox(e, ei) {
  const l = e.live; if (!l) return '';
  if (l.loading) return `<div class="live"><span class="muted small"><span class="spin"></span> Coach is reading set ${l.si + 1}…</span></div>`;
  const what = x => x.count === 0 ? 'drop it' : [[x.w ? `${fmt(x.w)} ${U()}` : '', x.r ? `${x.r} reps` : ''].filter(Boolean).join(' × '), x.count ? `${x.count} sets` : '', x.rest ? `rest ${clock(x.rest)}` : '', x.mantra ? `new line${x.set ? '' : ' for every set left'} “${x.mantra}”` : ''].filter(Boolean).join(', ');
  const ch = [...(l.lift && what(l.lift) ? [`${e.name}: ${what(l.lift)}`] : []), ...l.sets.map(x => `Set ${x.set}: ${what(x)}`), ...l.later.map(x => `${x.name}: ${what(x)}`)];
  return `<div class="live"><div class="eyebrow">${l.src === 'coach' ? 'Coach' : 'App math'} · ${l.note ? `your note on set ${l.si + 1}, ${l.note.scope === 'lift' ? 'rest of this lift' : 'rest of the workout'}` : `after set ${l.si + 1}`}</div>${fold(esc(l.say))}${ch.length ? `<span class="muted small">${ch.map(esc).join(' · ')}</span>` : ''}
  <div class="row">${l.applied ? '<span class="tag on">Applied</span>' : ch.length ? `<button class="btn primary sm" data-a="liveApply" data-ei="${ei}">Apply</button>` : ''}<button class="btn ghost sm" data-a="liveDismiss" data-ei="${ei}">Dismiss</button></div></div>`;
}
function paintLive(e) { const ei = S.active ? S.active.exercises.indexOf(e) : -1, el = $('#live' + ei); if (el) el.innerHTML = liveBox(e, ei); }
// note: { text, scope: 'lift' | 'all' } when the athlete wrote a note on the set and asked the coach to re-plan around it.
async function askLive(e, si, note) {
  const w = S.active, id = w.id;
  e.live = { loading: true, si, ...(note ? { note } : {}) }; paintLive(e);
  if (note) render(); // greys the note buttons while it works
  let res = null;
  if (S.ai.key) { try { res = await liveCoach(w, w.exercises.indexOf(e), si, note); } catch (err) { toast(note ? `${err.message} Your note is saved on the set.` : `${err.message} Used the app's own math.`, 4000); } }
  if (S.active?.id !== id || !S.active.exercises.includes(e)) return;
  if (!res && note) { delete e.live; save(); return render(); } // the app's math can't read a note
  if (!res) res = liveAdjust(e, si);
  if (note) { res.note = note; if (note.scope === 'lift') res.later = []; }
  // Show only loads that can really be set: clamp to each lift's ceiling before the athlete sees them.
  const lim = (x, t) => { if (x.w) x.w = Math.min(x.w, loadCap(exById(t.exId))); };
  res.sets.forEach(x => lim(x, e));
  res.later = res.later.filter(x => { const t = w.exercises.find(q => q !== e && norm(q.name) === norm(x.name)); if (t) lim(x, t); return !!t; });
  e.live = { ...res, si }; save();
  if (note) render(); else paintLive(e);
}

// ---------- mantra: said out loud before each set, heard and checked before the set unlocks ----------
function mantraBox(e, ei, si) {
  const m = ui.mg && ui.mg.ei === ei && ui.mg.si === si ? ui.mg : { phase: 'idle' }, line = mantraFor(e, e.sets[si]);
  const say = `<p class="say">“${esc(line)}”</p>`, skip = '<button class="link dim" data-a="mantraSkip" data-ei="' + ei + '" data-si="' + si + '">Skip</button>';
  const go = l => `<button class="btn primary sm" data-a="mantraGo" data-ei="${ei}" data-si="${si}">${l}</button>`;
  const body = {
    idle: `<div class="eyebrow acc">Before set ${si + 1}, say it${saidTxt(line)}</div>${say}<div class="row">${go('Say it')}${skip}</div>`,
    opening: `<div class="eyebrow"><span class="spin"></span> Opening mic…</div>${say}<div class="row"><button class="btn ghost sm" data-a="mantraCancel">Cancel</button></div>`,
    listening: `<div class="eyebrow acc"><span class="dot"></span> Listening, go</div>${say}<div class="meter"><i id="mlevel${ei}"></i></div><div class="row"><button class="btn ghost sm" data-a="mantraCancel">Cancel</button></div>`,
    checking: `<div class="eyebrow acc"><span class="spin"></span> Checking</div>${say}`,
    miss: `<div class="eyebrow">${m.heard ? `Heard “${esc(m.heard)}”` : 'Didn\'t catch anything'}</div>${say}<div class="row">${go('Again')}${skip}</div>`,
    error: `<div class="eyebrow">${esc(m.err)}</div>${say}<div class="row">${go('Try again')}${skip}</div>`,
  }[m.phase];
  return `<div class="mantra ${m.phase}">${body}</div>`;
}
// Full-frame picture while you say it: one of your mantra photos, a new random one each set.
const wordCount = t => String(t || '').trim().split(/\s+/).filter(Boolean).length || 4;
const FRAME = new Set(['opening', 'listening', 'checking', 'miss', 'error', 'ok', 'rest', 'fade']);
// Once it's heard: the words go, the picture stays through one playback of your voice, then fades out.
const HOLD_MAX = 9000, FADE_MS = 1400;
// resting(): when given and true, the line was said during the rest timer, so the picture stays (phase 'rest') until
// the rest is over or skipped, and only then fades.
async function holdThenFade(first, set, still, resting) {
  const played = Promise.race([first || new Promise(r => setTimeout(r, 1600)), new Promise(r => setTimeout(r, HOLD_MAX))]);
  if (resting?.()) {
    set('rest');
    await new Promise(r => { const t = setInterval(() => { if (!resting() || !still()) { clearInterval(t); r(); } }, 250); });
  }
  await played;
  if (!still()) return; set('fade'); await new Promise(r => setTimeout(r, FADE_MS));
}
// While the picture holds through rest it covers the rest dock, so a slim strip carries the clock, the tag and Skip rest.
function restStrip(m, s) {
  const t = S.active?.timer, b = (v, l) => `<button class="${s.felt === v ? 'on' : ''}" data-a="felt" data-ei="${m.ei}" data-si="${m.si}" data-v="${v}">${l}</button>`;
  return `<footer class="mrest"><span class="muted small">Rest</span><b id="mresttime" class="num">${clock(t ? Math.max(0, (t.end - Date.now()) / 1000) : 0)}</b><div class="seg">${b('felt', 'Felt')}${b('read', 'Read')}</div><button class="link" data-a="timerSkip">Skip rest</button></footer>`;
}
function frameHtml() {
  const m = ui.mg, e = m && S.active?.exercises[m.ei], s = e?.sets[m.si];
  if (!s || !s.img || !FRAME.has(m.phase)) return '';
  const url = photoUrl(s.img), btn = (a, l, c = '') => `<button class="btn ${c}" data-a="${a}" data-ei="${m.ei}" data-si="${m.si}">${l}</button>`;
  const status = { opening: '<span class="spin"></span> Opening mic…', listening: '<span class="dot"></span> Listening, go', checking: '<span class="spin"></span> Checking', ok: 'Heard it. Go.', miss: m.heard ? `Heard “${esc(m.heard)}”` : 'Didn\'t catch anything', error: esc(m.err) }[m.phase];
  const bg = url ? ` style="background-image:url('${url}')"` : '';
  return `<div class="mframe ${m.phase}"><div class="mblur"${bg}></div><div class="mimg"${bg}></div><div class="mshade"></div><div class="mtext">
    <span class="muted small">${esc(e.name)} · set ${m.si + 1}${saidTxt(mantraFor(e, s))}</span><p class="say">“${esc(mantraFor(e, s))}”</p><div class="mstat">${status}</div>
    ${m.phase === 'listening' ? `<div class="meter"><i id="mlevelf"></i></div>` : ''}
    <div class="row">${/miss|error/.test(m.phase) ? btn('mantraGo', 'Again', 'primary') + btn('mantraSkip', 'Skip', 'ghost') : /ok|rest/.test(m.phase) ? '' : btn('mantraCancel', 'Not yet', 'ghost') + btn('mantraSkip', 'Skip', 'ghost')}</div></div>${m.phase === 'rest' ? restStrip(m, s) : ''}</div>`;
}
// The page underneath can't scroll while a mantra picture (a lift's, or the timed one) or a sheet covers it.
const relock = () => document.body.classList.toggle('lock', [...document.querySelectorAll('#mframe, #cframe')].some(e => e.innerHTML.trim()) || $('#sheet').classList.contains('on'));
function paintFrame() { const el = $('#mframe'); if (el) el.innerHTML = frameHtml(); relock(); }
// Felt or read: once a line has passed, and while it replays through the set, the athlete tags it by ear.
// The measured tone shows only after the tag, so the numbers can't steer what the ear says.
const cap1 = t => t.charAt(0).toUpperCase() + t.slice(1);
const mantraSlot = (e, ei, si) => lineIssues().has(e.sets[si]) ? '<button class="btn wide" data-a="lines">Fix this set’s line</button>' : needsMantra(e, e.sets[si]) ? mantraBox(e, ei, si) : feltBox(e.sets[si], `data-ei="${ei}" data-si="${si}"`, 'felt');
function feltBox(x, at, action, tone = x?.tone) {
  if (!x || !x.said || x.said === 'skipped' || x.done) return '';
  const b = (v, l) => `<button class="${x.felt === v ? 'on' : ''}" data-a="${action}" ${at} data-v="${v}">${l}</button>`;
  return `<div class="felt"><div class="seg-row"><span class="muted small">To your ear, that line was</span><div class="seg">${b('felt', 'Felt')}${b('read', 'Read')}</div></div>${x.felt ? toneTxt(tone) : ''}${x.gaze ? `<span class="muted small tone">${esc(cap1(gazeWords(x.gaze, { short: true })))}.</span>` : ''}</div>`;
}
// Percentile names, worded so that higher always means more of the named thing.
const PR_NAME = { hnr: 'clarity', harm: 'richness', wob: 'steadiness', snd: 'sounding', fall: 'end fall', lat: 'quick start', rate: 'pace', f0: 'low pitch', rng: 'pitch range', dyn: 'loudness swing' };
function toneTxt(t) {
  if (!t) return '<span class="muted small tone">Tagged. Not enough voiced sound in that clip to measure its tone.</span>';
  const u = toneVsUsual(t);
  if (u.learning != null) return `<span class="muted small tone">Tagged. Learning your voice on this mic: ${u.learning} of ${u.need} measured mantras so far.</span>`;
  const part = g => MEASURES.filter(m => m.g === g && u.pr[m.k] != null).map(m => `${PR_NAME[m.k]} ${u.pr[m.k]}`).join(' · ');
  return `<span class="muted small tone">Tone <b>${u.index ?? '–'}</b> · Confidence <b>${u.conf ?? '–'}</b> (50 is your usual)<br>Sound: ${part('tone')}<br>Delivery: ${part('conf')}</span>`;
}
// Photos are in IndexedDB, so <img data-pid> tags get their address once it has been read.
function hydratePhotos() { document.querySelectorAll('img[data-pid]:not([src])').forEach(async i => { const u = await loadPhoto(i.dataset.pid); if (u) i.src = u; else i.closest('.ph')?.classList.add('gone'); }); }
function paintMantra(ei) {
  const e = S.active?.exercises[ei], el = $('#mantra' + ei); if (!e || !el) return;
  const si = e.sets.findIndex(x => !x.done);
  el.innerHTML = si >= 0 ? mantraSlot(e, ei, si) : '';
  paintFrame();
}
let eyeSession = null, eyeTestActive = false;
function endEyeTest() {
  if (eyeTestActive) {
    eyeTestActive = false; gazeStop();
    const label = $('#eyeState');
    if (label) label.textContent = 'Camera stopped. Reopen the test to resume.';
  }
}
function stopEyes() {
  endEyeTest();
  eyeSession?.stop();
  eyeSession = null;
}
async function listenFor(ei, si) {
  const w = S.active, e = w?.exercises[ei], s = e?.sets[si];
  if (!needsMantra(e, s) || listening() || lineIssues().has(s)) return;
  stopEcho();
  const id = w.id, line = mantraFor(e, s), set = (phase, x = {}) => { ui.mg = { ei, si, phase, ...x }; paintMantra(ei); };
  if (S.mantra.imgs.length && !S.mantra.imgs.includes(s.img)) s.img = randomPhoto();
  if (s.img && (!S.mantra.imgs.includes(s.img) || !await loadPhoto(s.img))) delete s.img;
  if (S.active !== w || s.said || document.hidden) return;
  if (!S.ai.key) return set('error', { err: 'Add your OpenRouter key under You to check it by voice' });
  set('opening');
  try {
    const clip = await record({ ctx: actx, words: wordCount(line), onReady: () => { if (ui.mg?.ei === ei && ui.mg.si === si && ui.mg.phase === 'opening') { set('listening'); haptic('listen'); } },
      onLevel: v => { for (const b of [$('#mlevel' + ei), $('#mlevelf')]) if (b) b.style.width = Math.round(v * 100) + '%'; } });
    if (S.active?.id !== id || s.said) return;
    if (!clip && document.visibilityState === 'hidden') { ui.mg = null; return paintMantra(ei); } // left the app mid-listen: ask afresh on return
    if (!clip) return set('miss', { heard: '' });
    set('checking'); s.tries = (s.tries || 0) + 1;
    const heard = await transcribe(clip);
    if (S.active?.id !== id || s.said) return;
    if (!matches(heard, line)) return set('miss', { heard });
    s.said = heard.slice(0, 400); s.line = line; save(); haptic('ok');
    measureTone(clip, actx, line).then(t => { if (!t || S.active?.id !== id) return; s.tone = t; save(); if (!ui.mg) paintMantra(ei); });
    if (s.img) set('ok'); else toast('Heard it. Go.', 1600);
    const first = S.mantra.echo ? startEcho(clip, () => S.active?.id !== id || s.done || ui.view !== 'workout') : null;
    if (s.img) {
      // The eye log runs while the picture holds: when the eyes left it or closed, kept on the set (s.gaze).
      const still = () => S.active === w && ui.view === 'workout' && ui.mg?.si === si && ui.mg.ei === ei;
      const eyes = S.mantra.eyes && !document.hidden && photoUrl(s.img) && still() ? watchEyes() : null;
      eyeSession = eyes;
      let g;
      try {
        await holdThenFade(first, set, still, () => still() && !!w.timer && Date.now() < w.timer.end);
      } finally {
        g = eyes?.stop();
        if (eyeSession === eyes) eyeSession = null;
      }
      if (g && S.active?.id === id) { s.gaze = g; save(); }
      else if (eyes?.fail && eyes.fail !== 'browser' && ui.eyeWarned !== eyes.fail) { ui.eyeWarned = eyes.fail; toast(GAZE_WHY[eyes.fail], 4000); }
    }
    if (ui.mg?.si === si && ui.mg.ei === ei) ui.mg = null;
    if (S.active?.id === id) render();
  } catch (err) { if (S.active?.id === id) set('error', { err: err.message }); }
}
// Echo: the clip that just passed, cleaned of room noise, replayed every few seconds until that set is ticked off.
let echo = null;
function stopEcho() { echo?.stop?.(); echo = null; }
// stale(): true once the echo should stop (the set was ticked off, the session ended…).
// Resolves when the first playback of the words has ended.
async function startEcho(clip, stale) {
  stopEcho(); ensureAudio(); if (!actx) return;
  const mine = echo = { stale };
  try {
    const buf = await cleanClip(clip.blob, actx);
    if (echo !== mine || stale()) return;
    const p = await echoPlayer(buf, actx, +S.mantra.gap || 5);
    if (echo !== mine || stale()) return p.stop();
    mine.stop = p.stop; return p.first;
  } catch (err) { console.warn('echo', err); }
}
const echoStale = () => echo && (echo.stale() || !S.mantra.echo);
// When rest runs out, the next set starts by listening for its mantra.
function autoListen() {
  const w = S.active;
  if (!w || !S.mantra.on || !S.mantra.auto || ui.view !== 'workout' || document.visibilityState !== 'visible' || listening() || $('#sheet').classList.contains('on')) return;
  const ei = w.exercises.findIndex(e => e.sets.some(s => !s.done)); if (ei < 0) return;
  const e = w.exercises[ei], si = e.sets.findIndex(s => !s.done);
  if (needsMantra(e, e.sets[si])) listenFor(ei, si);
}

// ================= live cardio: a running clock, intervals if planned, the mantra before each hard one =================
// The timed mantra (a line every few seconds on a running clock, picture, echo, felt/read) runs in timed cardio and in
// the general warm-up before the first lift, the same way in both. Never both at once: cardio can't start mid-workout.
// tmc() is whichever is running: the cardio session, or the warm-up's mantra state (S.active.warmup.tm).
const tmc = () => (S.activeCardio && !S.activeCardio.end ? S.activeCardio : null) || (wuRunning(S.active?.warmup) ? S.active.warmup.tm || null : null);
const isWu = c => !!c && c === S.active?.warmup?.tm;
const tmView = c => isWu(c) ? 'workout' : 'cardio';
const tmRepaint = c => { if (isWu(c)) paintWu(); else if (ui.view === 'cardio') render(); };
const CKIND = { walk: 'Incline walk', run: 'Run', row: 'Row', other: 'Cardio' };
const cGap = () => +S.mantra.cardioGap || 45;
const cElapsed = c => ((c.end || Date.now()) - c.start) / 1000;
// The line for the next mantra: the coach's lines in order (repeating), else the athlete's own mantra.
const cLine = c => voiced(c.lines?.length ? c.lines[(c.said + c.skipped) % c.lines.length] : S.mantra.text.trim());
// Every line said out loud so far, as text: lift sets (the line asked, kept when the set is logged) and the timed
// mantra's measured lines. Plus the total said, including timed lines that were never measured.
function saidLines() {
  const lines = []; let n = 0;
  for (const w of [...S.workouts, S.active].filter(Boolean)) {
    for (const e of w.exercises || []) for (const s of e.sets || []) if (s.said && s.said !== 'skipped') { n++; const l = s.line || s.tone?.line; if (l) lines.push(l); }
    n += (+w.cardio?.mantra?.said || 0) + (+(w.warmup?.mantra?.said ?? w.warmup?.tm?.said) || 0);
    for (const t of [...(w.cardio?.mantra?.tones || []), ...(w.warmup?.mantra?.tones || w.warmup?.tm?.tones || [])]) if (t.line) lines.push(t.line);
  }
  if (S.activeCardio) { n += +S.activeCardio.said || 0; for (const t of S.activeCardio.tones || []) if (t.line) lines.push(t.line); }
  return { n, lines };
}
const lineKey = l => normalize(String(l).slice(0, 160)); // measured lines keep their first 160 characters
// "new line" or how often this exact line has been said, then the running total of all mantras.
const saidTxt = line => {
  const { n, lines } = saidLines(); if (!n) return '';
  const k = line ? lines.filter(l => lineKey(l) === lineKey(line)).length : 0;
  return `${line ? ` · ${k ? `this line said ${k}× before` : 'new line'}` : ''} · ${n} mantra${n > 1 ? 's' : ''} said in all`;
};
const cRx = k => [k.where, k.min && `${k.min} min`, k.incline && `incline ${k.incline}%`, k.speed && `${k.speed} mph`].filter(Boolean).join(' · ');
const segWhat = x => [x.speed && `${x.speed} mph`, x.incline && `${x.incline}%`].filter(Boolean).join(' · ');
const segRx = segs => segs.map(x => `${x.label} ${clock(x.sec)}${x.speed ? ` @${x.speed}` : ''}${x.incline ? `/${x.incline}%` : ''}`).join(', ').slice(0, 400);

// ---- intervals: where the session is, and when each hard segment starts
const cSegs = c => c.plan?.segs || null;
function segAt(c, t) {
  const s = cSegs(c); if (!s) return null;
  let a = 0;
  for (let i = 0; i < s.length; i++) { if (t < a + s[i].sec) return { i, seg: s[i], left: a + s[i].sec - t, next: s[i + 1] || null }; a += s[i].sec; }
  return { i: s.length, seg: null, left: 0, next: null };
}
const hardList = c => { const s = cSegs(c) || []; let a = 0; const out = []; for (const x of s) { if (x.hard) out.push({ start: a, end: a + x.sec }); a += x.sec; } return out; };
const LEAD = 10; // say it in the last seconds of the easy part, so the hard part starts on the line
// The next mantra: before the next hard interval still ahead in an interval session, else on the fixed interval.
function nextDue(c, now = Date.now()) {
  const hs = hardList(c);
  if (!hs.length) return { at: now + cGap() * 1000, k: null };
  const el = (now - c.start) / 1000;
  const k = hs.findIndex((h, i) => i > (c.hk ?? -1) && h.end > el);
  return k < 0 ? { at: null, k: null } : { at: c.start + Math.max(0, hs[k].start - LEAD) * 1000, k };
}
// How far through the plan: whole segments and hard intervals finished.
function progress(c) {
  const el = cElapsed(c), s = cSegs(c);
  if (!s) return { sec: Math.round(el), segs: c.plan && el >= c.plan.min * 60 * 0.97 ? 1 : 0, hard: 0 };
  let a = 0, segs = 0, hard = 0;
  for (const x of s) { a += x.sec; if (a <= el + 3) { segs++; if (x.hard) hard++; } }
  return { sec: Math.round(el), segs, hard };
}

function startCardio(plan) {
  if (S.active) return toast('Finish or discard the lifting workout first.');
  if (S.activeCardio) return A.cardioResume();
  ensureAudio();
  const c = S.activeCardio = { id: uid(), kind: plan?.kind || 'walk', start: Date.now(), next: Date.now(), said: 0, skipped: 0, hk: -1, si: -1,
    ...(plan ? { plan: { min: plan.min, where: plan.where, name: plan.name, incline: plan.incline, speed: plan.speed, note: plan.note, ...(plan.segs ? { segs: plan.segs } : {}) }, lines: plan.mantras || [] } : {}) };
  if (hardList(c).length) c.next = nextDue(c).at; // interval session: the first mantra comes before the first hard interval
  if (plan) S.nextCardio = null;
  ui.view = 'cardio'; closeSheet(); save(); render(); keepAwake(); allowAlerts();
}
// A plan from the coach: lifting, cardio, or lifting with cardio waiting after it on Today.
function startPlan(p) {
  if (!p.exercises.length && p.cardio) {
    if (S.active || S.activeCardio) { toast('Finish your current session first.'); return false; }
    startCardio(p.cardio); return true;
  }
  if (!startWorkout(p)) return false;
  if (p.cardio) { S.nextCardio = { ...p.cardio, title: p.title }; save(); }
  return true;
}
const cardioSummary = k => [k.name, cRx(k.segs ? { where: k.where, min: k.min } : k), k.segs && `${k.segs.filter(x => x.hard).length} hard intervals`].filter(Boolean).join(' · ');
const cardioRow = k => `<div class="crow"><b>Then: ${CKIND[k.kind]}</b>${fold(`${esc(cardioSummary(k))}${k.note ? ' · ' + esc(k.note) : ''}${k.mantras?.length ? ` · ${k.mantras.length} mantra lines` : ''}`, 'muted small')}</div>`;

function segCard(c) {
  const sa = segAt(c, cElapsed(c)); if (!sa) return '';
  if (!sa.seg) return `<section class="card segc"><div class="eyebrow acc">Plan done</div><b class="segbig">Cool down and finish</b></section>`;
  const hs = hardList(c), hi = sa.seg.hard ? hs.findIndex(h => h.start <= cElapsed(c) && h.end > cElapsed(c)) : -1;
  return `<section class="card segc ${sa.seg.hard ? 'hard' : ''}"><div class="eyebrow ${sa.seg.hard ? 'acc' : ''}">${sa.seg.hard ? `Hard ${hi + 1} of ${hs.length}` : `Segment ${sa.i + 1} of ${cSegs(c).length}`}</div>
    <div class="segrow"><div><b class="segbig">${esc(sa.seg.label.toUpperCase())}</b><span class="segwhat">${esc(segWhat(sa.seg) || '')}</span></div><div class="segleft"><b id="segleft" class="num">${clock(sa.left)}</b><span class="muted small">left</span></div></div>
    ${sa.next ? `<span class="muted small">Next: ${esc(sa.next.label)}${segWhat(sa.next) ? ' · ' + esc(segWhat(sa.next)) : ''} · ${clock(sa.next.sec)}</span>` : '<span class="muted small">Last segment</span>'}</section>`;
}
// The timed mantra's box: countdown to the next line, the line, the tag for the last one, how often, Say it now.
const lastTone = c => c?.tones?.length ? feltBox({ said: 1, felt: c.tones.at(-1).felt }, '', 'cfelt', c.tones.at(-1)) : '';
function tmBox(c) {
  const iv = hardList(c).length;
  return `<div class="cnext"><span class="muted small" id="cnext">Next mantra soon</span><div class="meter"><i id="cbar"></i></div></div>
    <p class="say">“${esc(cLine(c))}”</p><span class="muted small">${c.lines?.length ? `Line ${(c.said + c.skipped) % c.lines.length + 1} of ${c.lines.length} from the coach · ` : ''}Said ${c.said}${c.skipped ? ` · skipped ${c.skipped}` : ''}${S.mantra.echo ? ' · your voice replays in between' : ''}</span>
    ${lastTone(c)}
    ${iv ? `<span class="muted small">Comes up ${LEAD} s before each hard interval.</span>` : `<div class="field"><span>Mantra every</span>${chips('mantra.cardioGap', [[30, '0:30'], [45, '0:45'], [60, '1:00'], [90, '1:30'], [120, '2:00']], cGap())}</div>`}
    <button class="btn wide" data-a="cardioNow">Say it now</button>`;
}
function vCardio() {
  const c = S.activeCardio, m = S.mantra.on && cLine(c), t = c.plan;
  return `<header class="wtop"><button class="link" data-a="cardioBack">‹ Back</button><div class="wmeta"><span class="muted small">${esc(t?.name || CKIND[c.kind])}</span></div><button class="btn primary sm" data-a="cardioFinish">Finish</button></header>
  <div class="cclock"><b id="cel" class="num">${clock(cElapsed(c))}</b><span class="muted small">${t ? `of ${clock(t.min * 60)}${t.segs ? '' : ` · ${esc(cRx({ ...t, min: 0 }) || CKIND[c.kind])}`}` : `${CKIND[c.kind]} · in progress`}</span>${t?.note ? fold(esc(t.note), 'muted small') : ''}</div>
  <div id="segc">${segCard(c)}</div>
  ${m ? `<section class="card">${tmBox(c)}</section>` : `<p class="muted small pad">${S.mantra.on ? 'No mantra for this session: set yours under You → Mantra, or build the session with the coach and it writes the lines.' : 'Mantras are off. Turn them on under You → Mantra.'}</p>`}
  <div class="field"><span>Type</span>${chips('activeCardio.kind', [['walk', 'Incline walk'], ['run', 'Run'], ['row', 'Row'], ['other', 'Other']], c.kind)}</div>
  <button class="btn ghost wide danger" data-a="cardioDiscard">Discard</button>
  <div id="cframe">${cframeHtml()}</div>`;
}
function cframeHtml() {
  const m = ui.cm, c = tmc(); if (!m || !c) return '';
  const url = c.img ? photoUrl(c.img) : '', bg = url ? ` style="background-image:url('${url}')"` : '', wu = isWu(c) && S.active.warmup, sa = wu ? null : segAt(c, cElapsed(c));
  const status = { opening: '<span class="spin"></span> Opening mic…', listening: '<span class="dot"></span> Listening, go', checking: '<span class="spin"></span> Checking', ok: 'Heard it. Keep going.', miss: `${m.heard ? `Heard “${esc(m.heard)}”` : 'Didn\'t catch anything'} · listening again`, error: esc(m.err) }[m.phase];
  return `<div class="mframe ${m.phase}"><div class="mblur"${bg}></div><div class="mimg"${bg}></div><div class="mshade"></div><div class="mtext">
    <span class="muted small">${wu ? `Warm-up · ${esc(wu.name)} · <span id="wuleft2" class="num">${clock(Math.max(0, (wu.end - Date.now()) / 1000))}</span> left` : `${esc(c.plan?.name || CKIND[c.kind])} · <span id="cel2" class="num">${clock(cElapsed(c))}</span>${sa?.seg ? ` · ${esc(sa.seg.label)} <span id="segleft2" class="num">${clock(sa.left)}</span>` : ''}`}${saidTxt(c.line || cLine(c))}</span><p class="say">“${esc(c.line || cLine(c))}”</p><div class="mstat">${status}</div>
    ${m.phase === 'listening' ? '<div class="meter"><i id="mlevelc"></i></div>' : ''}
    <div class="row">${m.phase === 'error' ? '<button class="btn primary" data-a="cardioAgain">Try again</button>' : ''}${m.phase === 'ok' ? '' : '<button class="btn ghost" data-a="cardioSkip">Skip</button>'}</div></div></div>`;
}
function paintCframe() { const el = $('#cframe'); if (el) el.innerHTML = cframeHtml(); relock(); }
// After a mantra is said or skipped: the next one is due before the next hard interval, or one interval on.
function mantraDone(c) { if (c.curHk != null) c.hk = c.curHk; c.next = nextDue(c).at; }
// The clock never stops: a mantra that isn't heard keeps listening, hands-free, until it is said or skipped.
async function promptCardio() {
  const c = tmc(); if (!c || ui.cm || ui.mg || listening() || !S.mantra.on || !cLine(c)) return;
  stopEcho(); ensureAudio(); c.line = cLine(c); c.tries = 0; c.curHk = hardList(c).length ? nextDue(c).k : null;
  ui.cm = { phase: 'opening' };
  if (S.mantra.imgs.length) { c.img = randomPhoto(); await loadPhoto(c.img); }
  paintCframe(); beep(); await new Promise(r => setTimeout(r, 750)); // heard, not just seen; then the mic opens
  cardioAttempt(c.id);
}
async function cardioAttempt(id) {
  const set = (phase, x = {}) => { ui.cm = { phase, ...x }; paintCframe(); }, live = () => tmc()?.id === id && ui.cm, c = tmc();
  if (!live()) return;
  if (!S.ai.key) return set('error', { err: 'Add your OpenRouter key under You to check it by voice' });
  set('opening');
  try {
    const clip = await record({ ctx: actx, words: wordCount(c.line || cLine(c)), onReady: () => { if (live() && ui.cm.phase === 'opening') { set('listening'); haptic('listen'); } },
      onLevel: v => { const b = $('#mlevelc'); if (b) b.style.width = Math.round(v * 100) + '%'; } });
    if (!live()) return;
    let heard = '';
    if (clip) {
      set('checking'); c.tries = (c.tries || 0) + 1; heard = await transcribe(clip); if (!live()) return;
      if (matches(heard, c.line || cLine(c))) {
        c.said++; mantraDone(c); save(); haptic('ok');
        const tries = c.tries;
        // kept even if the warm-up ends while it is measured: it is still that warm-up's line
        measureTone(clip, actx, c.line || cLine(c)).then(t => { if (!t || (c !== S.activeCardio && c !== S.active?.warmup?.tm)) return; (c.tones ||= []).push({ ...t, tries }); save(); if (!ui.cm) tmRepaint(c); });
        set('ok');
        const first = S.mantra.echo ? startEcho(clip, () => tmc()?.id !== id) : null;
        await holdThenFade(first, set, () => ui.cm?.phase === 'ok');
        if (ui.cm && /ok|fade/.test(ui.cm.phase)) ui.cm = null;
        paintCframe(); tmRepaint(c); return;
      }
    }
    set('miss', { heard }); setTimeout(() => { if (live() && ui.cm.phase === 'miss') cardioAttempt(id); }, 1800);
  } catch (err) { if (live()) set('error', { err: err.message }); }
}
// Leaving the app mid-session: lock-screen alerts for each segment change and each mantra, until the app is back.
function cardioAway(hidden) {
  const c = tmc(), wu = isWu(c) && S.active.warmup;
  if (hidden && c && ui.cm && !/ok|fade/.test(ui.cm.phase)) { cancelListen(); ui.cm = null; paintCframe(); } // the phone stops the mic in the background; ask afresh on return
  if (!hidden || !c) return cardioAlerts([]);
  const now = Date.now(), list = [], name = wu ? `Warm-up · ${wu.name}` : c.plan?.name || CKIND[c.kind];
  const s = cSegs(c);
  if (s) { let a = 0; for (const x of s) { const at = c.start + a * 1000; if (at > now + 1500) list.push({ at, title: `${x.label.toUpperCase()}${segWhat(x) ? ' · ' + segWhat(x) : ''}`, body: `${name} · ${clock(x.sec)}${x.hard ? ' · hard' : ''}` }); a += x.sec; } }
  if (S.mantra.on && cLine(c)) {
    const hs = hardList(c), line = c.line && ui.cm ? c.line : cLine(c), body = `${name} · “${line}” Tap to say it.`;
    if (hs.length) { for (let k = Math.max(0, nextDue(c, now).k ?? hs.length); k < hs.length; k++) list.push({ at: Math.max(now + 3000, c.start + Math.max(0, hs[k].start - LEAD) * 1000), title: 'Mantra time', body }); }
    else { const first = Math.max(c.next || now, now + 3000); for (let i = 0; i < 12; i++) { const at = first + i * cGap() * 1000; if (!wu || at < wu.end - WU_LAST) list.push({ at, title: 'Mantra time', body }); } }
  }
  cardioAlerts(list);
}
function cardioTick() {
  const c = S.activeCardio; if (!c) return;
  const el = cElapsed(c);
  for (const k of ['#cel', '#cel2']) { const e = $(k); if (e) e.textContent = clock(el); }
  if (c.end) return;
  const sa = segAt(c, el);
  if (sa) {
    for (const k of ['#segleft', '#segleft2']) { const e = $(k); if (e) e.textContent = clock(sa.left); }
    if (sa.i !== c.si) {
      const first = c.si < 0; c.si = sa.i; save();
      if (!first && sa.seg) { beep(); toast(`${sa.seg.label.toUpperCase()}${segWhat(sa.seg) ? ' · ' + segWhat(sa.seg) : ''}`, 3500); }
      const box = $('#segc'); if (box) box.innerHTML = segCard(c);
    }
  }
  if (c.plan && !c.hit && el >= c.plan.min * 60) { c.hit = true; save(); beep(); toast(`${clock(c.plan.min * 60)} done. Finish when you're ready.`, 4000); }
  tmTick(c);
}
// The timed mantra's clock: the countdown to the next line, and the prompt once it's due. A warm-up asks for no new
// line in its last WU_LAST ms, so one never runs past its end.
const WU_LAST = 10000;
function tmTick(c) {
  if (!S.mantra.on || !c) return;
  const n = $('#cnext'), bar = $('#cbar'), wu = isWu(c) && S.active.warmup;
  if (c.next == null || (wu && c.next >= wu.end - WU_LAST && !ui.cm)) { if (n) n.textContent = wu ? 'That was the last line of the warm-up' : 'No more hard intervals'; if (bar) bar.style.width = '100%'; return; }
  const left = (c.next - Date.now()) / 1000, span = hardList(c).length ? Math.max(30, LEAD + 20) : cGap();
  if (n) n.textContent = ui.cm ? 'Say it now' : `Next mantra in ${clock(Math.max(0, left))}${hardList(c).length ? ' · before the next hard interval' : ''}`;
  if (bar) bar.style.width = Math.max(0, Math.min(100, (1 - left / span) * 100)) + '%';
  if (left <= 0 && document.visibilityState !== 'visible' && c.chimed !== c.next) { c.chimed = c.next; beep(); }
  if (left <= 0 && !ui.cm && ui.view === tmView(c) && document.visibilityState === 'visible' && !$('#sheet').classList.contains('on')) promptCardio();
}

// The general warm-up the coach planned before the first lift: its own short clock, Done or Skip, and the mantra on
// that clock exactly as in timed cardio (the coach's warm-up lines, else the athlete's own; picture, echo, felt/read).
const wuRunning = k => k && k.end && k.done == null && !k.skipped;
function wuCard(w) {
  const k = w.warmup; if (!k) return '';
  if (k.done != null || k.skipped) {
    const said = k.tm?.said, open = !w.exercises.some(e => e.sets.some(s => s.done)); // the last line can still be tagged until the first set
    return `<p class="muted small pad">${k.skipped ? 'Warm-up skipped' : `Warm-up done · ${Math.max(1, Math.round(k.done / 60))} min`}${said ? ` · mantra said ${said}×` : ''}</p>${open && k.tm?.tones?.length ? `<div class="pad">${lastTone(k.tm)}</div>` : ''}`;
  }
  const run = wuRunning(k), m = S.mantra.on && run && k.tm;
  return `<section class="card wu"><div class="eyebrow acc">Warm-up first</div><div class="segrow"><div><b class="segbig">${esc(k.name)}</b><span class="segwhat">${esc(wuWhat(k))}</span></div>${run ? `<div class="segleft"><b id="wuleft" class="num">${clock(Math.max(0, (k.end - Date.now()) / 1000))}</b><span class="muted small">left</span></div>` : ''}</div>
  ${k.note ? fold(esc(k.note), 'note') : ''}${!run && S.mantra.on ? `<p class="muted small">${k.mantras?.length ? `${k.mantras.length} mantra line${k.mantras.length > 1 ? 's' : ''} from the coach` : 'Your mantra'}, one every ${clock(cGap())} once it starts.</p>` : ''}
  ${m ? tmBox(k.tm) : ''}<div class="row">${run ? '<button class="btn primary sm" data-a="wuDone">Done</button>' : `<button class="btn primary sm" data-a="wuStart">Start ${k.min} min</button>`}<button class="btn sm" data-a="wuSkip">Skip</button></div></section>`;
}
function paintWu() { const el = $('#wu'); if (el && S.active) el.innerHTML = wuCard(S.active); }
// Ends the warm-up (Done, Skip, its clock running out, or the first set logged), and with it any line in progress.
function wuEnd(k, how) {
  if (ui.cm && isWu(tmc())) { cancelListen(); ui.cm = null; paintCframe(); }
  if (how === 'skip') k.skipped = true;
  else k.done = how === 'time' ? k.min * 60 : Math.round((Date.now() - (k.start || Date.now())) / 1000);
  save();
}
const wuLog = k => ({ name: k.name, min: k.min, ...(k.mantras?.length ? { lines: k.mantras.length } : {}), ...(k.skipped ? { skipped: true } : k.done != null ? { done: k.done } : k.start ? { done: Math.round((Date.now() - k.start) / 1000) } : { unmarked: true }),
  ...(k.tm && (k.tm.said || k.tm.skipped) ? { mantra: { said: k.tm.said, skipped: k.tm.skipped, ...(k.tm.tones?.length ? { tones: k.tm.tones } : {}) } } : {}) });
// Ramp sets the coach asked for, with loads from the first working set; gone once the lift has started.
function rampLine(e, ex) {
  if (!e.ramp || e.sets.some(s => s.done)) return '';
  const work = +(e.sets.find(s => +s.w > 0)?.w) || 0, wu = work && ex.load !== 'bw' ? warmups(work, ex.load === 'bb', e.ramp) : [];
  return `<p class="ramp">Warm up: ${wu.length ? wu.map(s => `${fmt(s.w)} × ${s.r}`).join(' · ') : `${e.ramp} easy ramp set${e.ramp > 1 ? 's' : ''}`}</p>`;
}
// ---------- notes per set: what the athlete noticed on one set, and if they ask, the coach re-plans around it ----------
// The note goes on the last set done (before any, the next one); tapping a set's number puts it on that set instead.
// A note box grows with what's typed instead of scrolling inside itself.
function grow(el) { el.style.height = 'auto'; el.style.height = el.scrollHeight + 2 + 'px'; }
function noteSi(e, ei) {
  const pick = ui.nsi?.[ei];
  if (pick != null && e.sets[pick]) return pick;
  const last = e.sets.map(s => s.done).lastIndexOf(true);
  return last >= 0 ? last : Math.max(0, e.sets.findIndex(s => !s.done));
}
function setNotes(e, ei) {
  const si = noteSi(e, ei), s = e.sets[si]; if (!s) return '';
  const others = e.sets.map((x, i) => ({ x, i })).filter(o => o.i !== si && (o.x.note || '').trim());
  const left = e.sets.some(x => !x.done), later = S.active.exercises.some((x, i) => i > ei && x.sets.some(q => !q.done));
  const busy = e.live?.loading, cur = S.active.exercises.findIndex(x => x.sets.some(q => !q.done)) === ei;
  return `<div class="snote">${e.comment ? `<p class="note">Lift note: ${esc(e.comment)}</p>` : ''}${others.map(o => `<p class="muted small">Set ${o.i + 1}: ${esc(o.x.note)}</p>`).join('')}
    <textarea class="cmt" rows="1" data-bind="active.exercises.${ei}.sets.${si}.note" placeholder="Note on set ${si + 1}: how it felt, pain, setup, what to change…" aria-label="Note on set ${si + 1}">${esc(s.note || '')}</textarea>
    ${S.ai.key && (left || later) ? `<div class="nrow"${cur ? ' data-cur="1"' : (s.note || '').trim() ? '' : ' hidden'}><span class="muted small">Have the coach re-plan around this note:</span><div class="row">${left ? `<button class="btn sm" data-a="noteSend" data-ei="${ei}" data-si="${si}" data-scope="lift"${busy ? ' disabled' : ''}>Rest of this lift</button>` : ''}<button class="btn sm" data-a="noteSend" data-ei="${ei}" data-si="${si}" data-scope="all"${busy ? ' disabled' : ''}>Rest of the workout</button></div></div>` : ''}</div>`;
}
// Reserve already recorded lines first, even when sets are logged out of order.
function lineIssues() {
  const issues = new Map();
  if (!S.mantra.on || !S.mantra.unique || !S.active) return issues;
  const used = new Set(), pending = [];
  for (const e of S.active.exercises) for (const s of e.sets) {
    if (s.said || s.done) used.add(normalize(s.line || mantraFor(e,s)));
    else pending.push([e,s]);
  }
  for (const [e,s] of pending) {
    const key = normalize(mantraFor(e,s));
    if (!key || !(s.mantra?.trim() || e.mantra?.trim())) issues.set(s, 'Missing line');
    else if (used.has(key)) issues.set(s, 'Repeated line');
    used.add(key);
  }
  return issues;
}
function lineSheet() {
  const issues = lineIssues();
  openSheet(`<h2>Set lines</h2><p class="muted small">Recorded sets stay fixed. Blank fields use the exercise line. Check the wording before you start.</p>
    ${S.active.exercises.map((e,i) => `<h3>${esc(e.name)}</h3>${e.sets.map((s,j) => `<label class="field"><span>Set ${j+1} ${issues.get(s) || ''}</span>
    <textarea rows="2" ${s.done || s.said ? 'readonly' : `data-bind="active.exercises.${i}.sets.${j}.mantra"`} placeholder="${esc(e.mantra || '')}">${esc(s.line || s.mantra || '')}</textarea></label>`).join('')}`).join('')}
    <button class="btn primary big" data-a="linesDone">Check lines</button>`);
}
// Optional self-ratings. Store the measure with the entry so a preference change
// never reinterprets past ratings. These fields stay out of model prompts.
const measures = ['Focus', 'Calm', 'Tension', 'Energy', 'Intensity'];
const rating = n => Number.isInteger(n) && n >= 0 && n <= 5;
function checkInBox(e, ei) {
  const c = e.checkIn || {}, metric = c.metric || S.exInfo[e.exId]?.measure;
  if (!measures.includes(metric)) return '';
  const started = e.sets.some(s => s.done), finished = e.sets.every(s => s.done);
  const phase = finished ? 'after' : 'before';
  const label = finished ? 'After practice' : 'Before practice';
  const buttons = Array.from({ length: 6 }, (_, n) =>
    `<button class="chip sm ${c[phase] === n ? 'on' : ''}" data-a="ratePractice" data-ei="${ei}" data-phase="${phase}" data-n="${n}" aria-pressed="${c[phase] === n}">${n}</button>`).join('');
  return `<div class="field"><span>${metric} · self-rating</span>
    ${started ? `<p class="muted small">Before practice · ${rating(c.before) ? c.before + '/5' : 'unrated'}</p>` : ''}
    ${!started || finished ? `<div class="muted small">${label} · 0 none to 5 very strong</div><div class="chips">${buttons}</div>` : ''}
    ${finished ? '<p class="note">Practice complete. Any rating is fine, including no change.</p>' : ''}
  </div>`;
}
function ratingSummary(id) {
  const metric = S.exInfo[id]?.measure;
  if (!measures.includes(metric)) return '';
  const pairs = S.workouts.filter(w => w.start >= weekFrom() && w.start <= Date.now())
    .flatMap(w => w.exercises || []).filter(e => e.exId === id && e.checkIn?.metric === metric)
    .map(e => e.checkIn).filter(c => rating(c.before) && rating(c.after));
  if (!pairs.length) return `<p class="muted small">${metric} · No paired ratings this week.</p>`;
  const mean = key => (pairs.reduce((sum,c) => sum + c[key], 0) / pairs.length).toFixed(1);
  return `<p class="note">${metric} · ${mean('before')} before → ${mean('after')} after</p>
    <p class="muted small">Average of ${pairs.length} paired self-rating${pairs.length === 1 ? '' : 's'} on a 0–5 scale. Unpaired entries excluded.</p>`;
}

function vWorkout() {
  const w = S.active;
  const total = w.exercises.reduce((a, e) => a + e.sets.length, 0), done = w.exercises.reduce((a, e) => a + e.sets.filter(s => s.done).length, 0);
  const curEi = w.exercises.findIndex(e => e.sets.some(s => !s.done)); // the one set to do next gets the highlight
  return `<header class="wtop"><button class="link" data-a="minimize">‹ Back</button><div class="wmeta"><b id="elapsed" class="num">${clock((Date.now() - w.start) / 1000)}</b><span class="muted small">${done}/${total} sets</span></div><button class="btn primary sm" data-a="finish">Finish</button></header>
  <div class="progress"><i style="width:${total ? done / total * 100 : 0}%"></i></div>
  <input class="title" data-bind="active.title" value="${esc(w.title)}" aria-label="Workout name">
  ${w.rationale ? `<div class="pad">${fold(esc(w.rationale), 'muted small')}</div>` : ''}
  ${S.mantra.on && total ? `<button class="btn wide" data-a="lines">${lineIssues().size ? 'Fix missing or repeated lines (' + lineIssues().size + ')' : 'Review set lines'}</button>` : ''}
  <div id="wu">${wuCard(w)}</div>
  <div class="seg-row"><span class="muted small">Set-by-set coach${S.ai.key ? '' : ' (app math)'}</span><div class="seg">${[['off', 'Off'], ['button', 'On tap'], ['auto', 'Auto']].map(([v, l]) => `<button class="${S.ai.live === v ? 'on' : ''}" data-a="set" data-path="ai.live" data-val="${v}">${l}</button>`).join('')}</div></div>
  ${w.exercises.map((e, ei) => {
    const ex = exById(e.exId), lp = lastPerf(e.exId), allDone = e.sets.every(x => x.done), cur = ei === curEi ? e.sets.findIndex(x => !x.done) : -1;
    if (isPractice(e)) return `<section class="card ex ${allDone ? 'fin' : ''}">
      <div class="head"><div><h3>${esc(e.name)}</h3><span class="muted small">Practice · ${e.sets.length} sets · rest ${clock(e.restSec)}</span></div>
      <button class="more" data-a="exMenu" data-ei="${ei}" aria-label="Practice options">⋯</button></div>
      ${e.note ? fold(esc(e.note), 'note') : ''}${S.exInfo[e.exId]?.note ? fold(esc(S.exInfo[e.exId].note), 'note') : ''}
      ${checkInBox(e, ei)}
      ${S.mantra.on && cur >= 0 ? `<div id="mantra${ei}">${mantraSlot(e,ei,cur)}</div>` : ''}
      ${e.sets.map((s,si) => `<div class="row"><button class="btn sm" data-a="noteSet" data-ei="${ei}" data-si="${si}">Set ${si+1} · note</button>
      <button class="btn sm ${s.done ? 'primary' : ''}" data-a="done" data-ei="${ei}" data-si="${si}">${s.done ? '✓ Done · undo' : 'Complete set'}</button></div>`).join('')}
      ${setNotes(e,ei)}<div id="live${ei}">${liveBox(e,ei)}</div>
      <div class="row"><button class="btn sm" data-a="addSet" data-ei="${ei}">+ Set</button>${e.sets.length > 1 ? `<button class="btn sm" data-a="delSet" data-ei="${ei}">− Set</button>` : ''}</div></section>`;
    return `<section class="card ex ${allDone ? 'fin' : ''}"><div class="head"><div><h3>${esc(e.name)}</h3>${musLine(e.exId)}<span class="muted small">${e.sets.length} × ${e.repRange[0]}–${e.repRange[1]} · RIR ${e.rir} · rest ${clock(e.restSec)}</span></div><button class="more" data-a="exMenu" data-ei="${ei}" aria-label="Exercise options">⋯</button></div>
    ${e.note ? fold(esc(e.note), 'note') : ''}${(S.exInfo[e.exId]?.note || '').trim() ? `<p class="note">Your note: ${esc(S.exInfo[e.exId].note)}</p>` : ''}${e.hint ? `<p class="hint">${esc(e.hint)}</p>` : ''}${rampLine(e, ex)}${ex.load === 'bb' ? plateBox(e, ei) : ''}
    ${S.mantra.on && cur >= 0 ? `<div id="mantra${ei}">${mantraSlot(e, ei, cur)}</div>` : ''}
    <div class="sets"><div class="set hd"><span>Set</span><span>Last</span><span>${ex.load === 'bw' ? '+' + U() : U()}</span><span>Reps</span><span>RIR</span><span></span></div>
    ${e.sets.map((s, si) => {
      const pv = lp?.sets[si];
      const pop = ui.pop && ui.pop.ei === ei && ui.pop.si === si && Date.now() - ui.pop.at < 900 ? ' pop' : '';
      return `<div class="set ${s.done ? 'done' : ''} ${si === cur ? 'cur' : ''} ${ei === curEi && !s.done && si > cur ? 'up' : ''} ${si === cur && needsMantra(e, s) ? 'locked' : ''}${pop}"><button class="n${(s.note || '').trim() ? ' hasnote' : ''}${ui.nsi?.[ei] === si ? ' noting' : ''}" data-a="noteSet" data-ei="${ei}" data-si="${si}" aria-label="Note on set ${si + 1}">${si + 1}</button><span class="prev">${pv ? `${fmt(pv.w) || 'BW'}×${+pv.rl > 0 && +pv.rr > 0 ? `${pv.rl}/${pv.rr}` : pv.r}` : '—'}</span>
      <input inputmode="decimal" data-bind="active.exercises.${ei}.sets.${si}.w" value="${esc(s.w)}" placeholder="${ex.load === 'bw' ? 'BW' : (pv ? fmt(pv.w) : '')}" aria-label="Weight">
      ${S.exInfo[e.exId]?.sides ? `<span class="lr"><input inputmode="numeric" data-bind="active.exercises.${ei}.sets.${si}.rl" value="${esc(s.rl ?? '')}" placeholder="L${s.t ? ' ' + s.t : ''}" aria-label="Left reps"><input inputmode="numeric" data-bind="active.exercises.${ei}.sets.${si}.rr" value="${esc(s.rr ?? '')}" placeholder="R${s.t ? ' ' + s.t : ''}" aria-label="Right reps"></span>`
      : `<input inputmode="numeric" data-bind="active.exercises.${ei}.sets.${si}.r" value="${esc(s.r)}" placeholder="${s.t || (pv ? pv.r : e.repRange[0] + '–' + e.repRange[1])}" aria-label="Reps">`}
      <button class="rir" data-a="rir" data-ei="${ei}" data-si="${si}">${s.rir == null ? '–' : s.rir}</button>
      <button class="tick" data-a="done" data-ei="${ei}" data-si="${si}" aria-label="Complete set">✓</button></div>`;
    }).join('')}</div>
    ${setNotes(e, ei)}
    <div id="live${ei}">${liveBox(e, ei)}</div>
    <div class="row"><button class="btn sm" data-a="addSet" data-ei="${ei}">+ Set</button>${e.sets.length > 1 ? `<button class="btn sm" data-a="delSet" data-ei="${ei}">− Set</button>` : ''}${S.ai.live !== 'off' && e.sets.some(s => s.done) ? `<button class="btn sm acc" data-a="liveAsk" data-ei="${ei}">Coach that set</button>` : ''}</div></section>`;
  }).join('')}
  <button class="btn wide" data-a="pickOpen" data-mode="add">+ Add exercise</button>
  <button class="btn ghost wide danger" data-a="cancelWorkout">Discard workout</button>
  <div id="mframe">${frameHtml()}</div><div id="cframe">${cframeHtml()}</div>
  <div class="dock" id="dock" hidden><div class="dbar"><i id="dockbar"></i></div><div class="drow"><button data-a="timerAdj" data-d="-15">−15</button><div><span class="muted small" id="docklabel">Rest</span><b id="docktime" class="num">0:00</b></div><button data-a="timerAdj" data-d="15">+15</button><button class="skip" data-a="timerSkip">Skip</button></div></div>`;
}

function vHistory() {
  const ws = [...S.workouts].reverse();
  if (!ws.length) return `<header class="top"><h1>History</h1></header><div class="empty"><p>Nothing logged yet.</p><p class="muted small">Years of Strong data? Import the CSV under You → Data and the coach gets smarter immediately.</p></div>`;
  let month = '';
  return `<header class="top"><h1>History</h1><span class="muted small">${ws.length} sessions</span></header>` + ws.slice(0, 150).map(w => {
    const m = new Date(w.start).toLocaleDateString('en-US', { month: 'long', year: 'numeric' }), st = workoutStats(w);
    const head = m !== month ? `<div class="month">${month = m}</div>` : '';
    return head + `<button class="card item hist" data-a="histOpen" data-id="${w.id}"><div><b>${esc(w.title)}</b><span class="muted small">${dateLabel(w.start)} · ${w.cardio ? cardioTxt(w.cardio) : `${st.minutes} min · ${st.sets} sets · ${Math.round(st.volume).toLocaleString()} ${U()}`}</span>${w.cardio ? '' : `<span class="muted small clip">${w.exercises.map(e => esc(e.name)).join(', ')}</span>`}</div><span class="chev">›</span></button>`;
  }).join('');
}

// ---------- lift progress: how each lift is moving, and the session-by-session detail behind it ----------
const dshort = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const topTxt = (x, bw) => bw ? `${x.r} reps` : `${fmt(x.w) || 'BW'} × ${x.r}`;
// Change in the progress measure over the last 8 weeks: latest against the first session in that window (or the one before
// the latest, when it is the only one).
function liftDelta(h) {
  const last = h.at(-1), from = h.find(x => x.t >= Date.now() - 56 * DAY), base = from && from !== last ? from : h.at(-2);
  if (!base || !(base.v > 0)) return null;
  return { pct: Math.round((last.v - base.v) / base.v * 1000) / 10, abs: Math.round((last.v - base.v) * 10) / 10, since: base.t };
}
const deltaTxt = d => d ? `${d.pct > 0 ? '▲' : d.pct < 0 ? '▼' : ''}${d.pct > 0 ? '+' : ''}${fmt(d.pct)}%` : '';
function liftsCard() {
  const rows = trainedExercises().filter(t => t.n >= 2).map(({ ex, n }) => { const h = liftHistory(ex.id); return { ex, n, h }; }).filter(x => x.h.length >= 2).sort((a, b) => b.h.at(-1).t - a.h.at(-1).t);
  if (!rows.length) return `<section class="card"><h2>Lifts</h2><div class="empty small">Log a lift twice and its progress shows up here.</div></section>`;
  const fl = trainingFlags(), stall = new Set(fl.stalls.map(x => x.id)), cap = new Set(fl.capped.map(x => x.id));
  const list = ui.allLifts ? rows : rows.slice(0, 8);
  return `<section class="card"><h2>Lifts</h2><p class="muted small">Most recent first. The line is each session's estimated 1-rep max (best reps for bodyweight lifts); the number is the change over 8 weeks. Tap one for every set.</p>
    <div class="list">${list.map(({ ex, h }) => {
      const last = h.at(-1), d = liftDelta(h), bw = last.bw;
      const tag = cap.has(ex.id) ? 'At max load' : stall.has(ex.id) ? 'Stalled' : last.best ? 'New best' : '';
      return `<button class="item lift" data-a="liftOpen" data-id="${esc(ex.id)}"><div><b>${esc(ex.name)}</b><span class="muted small">${esc(topTxt(last.top, bw))} · ${dshort(last.t)}${tag ? ` · <span class="tag ${tag === 'New best' ? 'on' : ''}">${tag}</span>` : ''}</span></div>
        <div class="lspark">${sparkline(h.slice(-12).map(x => x.v))}<span class="num small">${deltaTxt(d)}</span></div></button>`;
    }).join('')}</div>${rows.length > 8 ? `<button class="link" data-a="toggle" data-path="ui.allLifts">${ui.allLifts ? 'Show fewer' : `Show all ${rows.length}`}</button>` : ''}</section>`;
}
const liftPoints = h => h.map(x => ({ t: x.t, v: x.v, label: topTxt(x.top, x.bw), best: x.best }));
function liftSheet(id) {
  const ex = exById(id), h = liftHistory(id); if (!h.length) return;
  const bw = h[0].bw, unit = bw ? 'reps' : U(), d = liftDelta(h), top = h.reduce((a, x) => x.v > a.v ? x : a), recent = h.filter(x => x.t >= Date.now() - 56 * DAY).length;
  const fl = trainingFlags(), st = fl.stalls.find(x => x.id === id), cp = fl.capped.find(x => x.id === id);
  openSheet(`<div class="eyebrow">Lift progress</div><h2>${esc(ex.name)}</h2>
    <div class="tiles"><div class="tile"><span>${bw ? 'Best set' : 'Best estimated 1RM'}</span><b>${fmt(top.v)}<small> ${unit}</small></b><span>${esc(topTxt(top.top, bw))} · ${dshort(top.t)}</span></div>
    <div class="tile"><span>Last 8 weeks</span><b>${d ? deltaTxt(d) : '–'}</b><span>${d ? `${d.abs > 0 ? '+' : ''}${fmt(d.abs)} ${unit} · ` : ''}${recent} session${recent === 1 ? '' : 's'}</span></div></div>
    ${cp ? `<p class="hint">At the heaviest load your gear allows, with reps past 20. Time for a harder variation.</p>` : st ? `<p class="hint">Stalled: no better top set in the last 3 sessions (${esc(st.txt)}).</p>` : ''}
    <h3 class="sub">${bw ? 'Best set, reps' : `Estimated 1-rep max, ${U()}`}</h3>${lineChart(liftPoints(h), { unit, label: `${ex.name} progress`, key: h.length <= 30 ? bestKey : '' })}
    <h3 class="sub">Reps and load, set by set</h3><p class="muted small">Each column is a session, newest on the right, with its top load above it. Shading shows where each set's reps landed in that day's rep range. Reps filling up to the top, then the load stepping up (▲), is double progression working.</p>
    ${ladder(h.slice(-20), { unit: U(), bw })}
    <button class="btn wide" data-a="closeSheet">Done</button>`);
}

function vProgress() {
  const now = Date.now(), vol = muscleVolume(weekFrom()), T = targets();
  const l7 = lifts().filter(w => w.start >= weekFrom()), l28 = lifts().filter(w => w.start >= dayStart(now, 27)).length;
  const sets7 = l7.reduce((a, w) => a + workoutStats(w).sets, 0);
  const sl = S.sleepLog.filter(x => x.date >= dayKey(weekFrom())), slAvg = sl.length ? sl.reduce((a, x) => a + x.hours, 0) / sl.length : null;
  const max = Math.max(...MUSCLES.map(m => Math.max(vol[m.id] || 0, T[m.id])), 1) * 1.1;
  const bw = S.body.slice(-90).map(b => ({ t: new Date(b.date + 'T12:00').getTime(), v: b.weight }));
  return `<header class="top"><h1>Progress</h1></header>
  ${S.customExercises.filter(x => x.kind === 'practice').map(x => {
    const p = practiceWeek(x.id), f = S.exInfo[x.id]?.frequency;
    return `<section class="card"><div class="eyebrow">Practice · last 7 days</div><h3>${esc(x.name)}</h3>
      <p>${p.sessions}${+f ? ' / ' + Number(f) : ''} sessions · ${p.sets} sets${f === 'always' ? ' · every workout' : ''}</p>${ratingSummary(x.id)}</section>`;
  }).join('')}
  <div class="tiles"><div class="tile"><span>Lifts, 7 days</span><b class="c1">${l7.length}<small>/${S.profile.daysPerWeek}</small></b></div><div class="tile"><span>Hard sets, 7 days</span><b class="c3">${sets7}</b></div><div class="tile"><span>Lifts, 28 days</span><b>${l28}</b></div><div class="tile"><span>Sleep, 7-day average</span><b class="c2">${slAvg ? fmt(Math.round(slAvg * 10) / 10) + '<small> h</small>' : '—'}</b></div></div>
  <section class="card"><h2>Sets per muscle, 7 days</h2><p class="muted small">Today and the 6 days before, against your target. Secondary work counts half. The tick is the target.</p>
    <div class="bars">${MUSCLES.map(m => { const v = vol[m.id] || 0, t = T[m.id]; return `<div class="bar ${v >= t ? 'hit' : ''}" title="${m.name}: ${fmt(v)} of ${t} sets"><span class="bl">${m.name}</span><div class="bt"><i style="width:${Math.min(100, v / max * 100)}%"></i><u style="left:${t / max * 100}%"></u></div><span class="bv">${fmt(v)}<small>/${t}</small></span></div>`; }).join('')}</div></section>
  ${liftsCard()}
  ${voiceCard()}
  ${sideGaps().length ? `<section class="card"><h2>Left vs right</h2><p class="muted small">Average reps per set on lifts you log per side, last 6 sessions each.</p><div class="list">${sideGaps().map(g => `<div class="item"><div><b>${esc(g.name)}</b><span class="muted small">${g.n} sets</span></div><span>L ${fmt(g.l)} · R ${fmt(g.r)}</span></div>`).join('')}</div></section>` : ''}
  <section class="card"><h2>Bodyweight</h2><div class="inline"><input inputmode="decimal" id="bwIn" placeholder="${latestWeight() ?? 'Today'} ${U()}"><button class="btn" data-a="logWeight">Log</button></div>${lineChart(bw, { unit: U(), label: 'Bodyweight' })}
    <div class="inline" style="margin-top:12px"><input inputmode="decimal" id="slIn" placeholder="Last night's sleep (h)"><button class="btn" data-a="logSleep">Log</button></div></section>
  <button class="btn primary wide" data-a="ask" data-q="Review my last two weeks: volume per muscle vs target, strength trends, adherence, sleep and bodyweight. Tell me the two or three things I should change, with numbers.">Ask the coach what to change</button>`;
}

// Mantra voice: the measured tone of each line, and whether felt and read lines sound different.
function voiceCard() {
  const log = toneLog(); if (!log.length) return '';
  const fr = feltVsRead(log), v = (m, x) => m.pct ? Math.round(x * 100) + '%' : fmt(Math.round(x * 10) / 10) + ' ' + m.unit;
  const gap = d => { const a = Math.abs(d); return a < 0.3 ? 'no real difference' : `${a < 0.8 ? 'some' : 'a clear'} difference`; };
  const byDay = {};
  for (const t of log) { const u = toneVsUsual(t, log); if (u.index == null) continue; (byDay[dayKey(t.at)] ||= []).push(u); }
  const pts = k => Object.entries(byDay).map(([d, a]) => { const v = a.map(u => u[k]).filter(x => x != null); return v.length ? { t: new Date(d + 'T12:00').getTime(), v: Math.round(v.reduce((s, x) => s + x, 0) / v.length) } : null; }).filter(Boolean);
  const list = g => { const ms = fr.measures.filter(m => m.g === g); return ms.length ? `<div class="list">${ms.map(m => `<div class="item"><div><b>${m.name}</b><span class="muted small">${gap(m.d)}${Math.abs(m.d) >= 0.3 ? `, felt lines ${(m.d > 0) === m.up ? m.more : m.less}` : ''}</span></div><span class="fr num">felt ${v(m, m.felt)}<br>read ${v(m, m.read)}</span></div>`).join('')}</div>` : ''; };
  return `<section class="card"><h2>Mantra voice</h2>
    <p class="muted small">Measured on the phone from each line that passed. <b>Sound</b>: ${MEASURES.filter(m => m.g === 'tone').map(m => `${m.name.toLowerCase()}, ${m.what}`).join('; ')}. <b>Delivery</b>, the cues research ties to sounding sure (they can be performed, so your tag outranks them): ${MEASURES.filter(m => m.g === 'conf').map(m => `${m.name.toLowerCase()}, ${m.what}`).join('; ')}. Tag lines felt or read while your voice plays back; with a few of each, this shows which measures tell them apart. The coach reads all of it.</p>
    <p class="small">${log.length} lines measured · ${fr.felt} felt · ${fr.read} read${fr.untagged ? ` · ${fr.untagged} untagged` : ''}${fr.mic && fr.mic !== 'phone' ? ` · on ${esc(fr.mic)}` : ''}</p>
    ${fr.measures.length ? `<h3 class="sub">Sound</h3>${list('tone')}<h3 class="sub">Delivery</h3>${list('conf')}` : '<p class="muted small">Tag at least 3 lines felt and 3 read on the same mic to compare them.</p>'}
    ${fr.guess ? `<p class="small">From the sound alone it sorts <b>${fr.guess.right} of ${fr.guess.of}</b> tagged lines the way you did. Always guessing your commoner tag would get ${fr.guess.chance}%.</p>` : ''}
    ${pts('index').length ? `<p class="muted small">Tone per day, 50 is your usual on that mic.</p>${lineChart(pts('index'), { unit: '', label: 'Mantra tone' })}` : ''}
    ${pts('conf').length ? `<p class="muted small">Confidence per day, 50 is your usual on that mic.</p>${lineChart(pts('conf'), { unit: '', label: 'Mantra confidence' })}` : ''}</section>`;
}
function md(t) {
  return esc(t).split('\n').map(l => l.replace(/^#{1,4}\s+(.*)$/, '<b>$1</b>').replace(/^\s*[-*]\s+/, '• ')).join('<br>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
}
function renderParts(text, mi) {
  return splitWorkoutBlocks(text).map((p, pi) => {
    if (p.pending) return `<div class="wcard muted small"><span class="spin"></span> Writing the session…</div>`;
    if (p.plan) return `<div class="wcard"><b>${esc(p.plan.title || 'Session')}</b><ol>${p.plan.exercises.map(e => `<li>${esc(e.name)} <span class="muted">${esc(e.sets)} × ${esc(Array.isArray(e.reps) ? e.reps.join('–') : e.reps)}</span></li>`).join('')}</ol>${p.plan.cardio ? `<span class="muted small">${p.plan.exercises.length ? 'Then ' : ''}${esc(p.plan.cardio.where || p.plan.cardio.kind || 'cardio')}, ${esc(p.plan.cardio.minutes)} min${p.plan.cardio.mantras?.length ? ` · ${p.plan.cardio.mantras.length} mantra lines` : ''}</span>` : ''}${mi >= 0 ? `<button class="btn primary sm" data-a="coachPlan" data-mi="${mi}" data-pi="${pi}">Open this workout</button>` : ''}</div>`;
    const t = p.text.trim(); return t ? `<div>${md(t)}</div>` : '';
  }).join('');
}
function vCoach() {
  const quick = ["What should I train today and why?", "What's wrong with my current split?", 'Build me a 5-day hypertrophy split for my gym', 'Debrief my last session', 'Where am I stalling?'];
  return `<header class="top"><h1>Coach</h1><button class="chip model" data-a="modelSheet">${esc(S.ai.model.split('/').pop())} ▾</button></header>
  <div class="chat" id="chat">${!S.chat.length ? `<div class="empty"><p>${S.ai.key ? 'The coach sees your log, check-ins, equipment and metrics.' : 'Add an OpenRouter key and the coach can read your log and build sessions.'}</p>${S.ai.key ? '' : '<button class="btn primary" data-a="keySheet">Add API key</button>'}<p class="muted small">The more you log, the less generic it gets.</p></div>` : ''}
    ${S.chat.map((m, i) => `${i && chatOld(S.chat[i - 1]) && !chatOld(m) ? dirDivider() : ''}<div class="msg ${m.role} ${m.err ? 'err' : ''}${chatOld(m) ? ' old' : ''}">${m.role === 'user' ? esc(m.content) : renderParts(m.content, i)}</div>`).join('')}
    ${S.chat.length && chatOld(S.chat.at(-1)) ? dirDivider() : ''}${ui.busy ? `<div class="msg assistant" id="stream">${ui.stream ? renderParts(ui.stream, -1) : '<span class="spin"></span>'}</div>` : ''}
  </div>
  <div class="quick">${quick.map(q => `<button class="chip sm" data-a="ask" data-q="${esc(q)}">${esc(q)}</button>`).join('')}${S.chat.length ? '<button class="chip sm" data-a="chatClear">Clear chat</button>' : ''}</div>
  <div class="composer"><textarea id="msg" rows="1" data-bind="ui.msg" placeholder="Ask your coach…">${esc(ui.msg)}</textarea><button class="btn primary" data-a="send" ${ui.busy ? 'disabled' : ''}>Send</button></div>`;
}

const SPEND = { chat: 'chat', build: 'session builds', call: 'daily calls', live: 'set-by-set', book: 'playbook', vision: 'screenshots', mantra: 'mantras' };
function spendTxt() {
  const e = Object.entries(S.ai.spend || {}).filter(([, v]) => v.n), usd = v => v < 0.01 ? `${(v * 100).toFixed(2)}¢` : `$${v.toFixed(2)}`;
  if (!e.length) return '';
  return `<span class="muted small">Spent through this app: ${usd(e.reduce((a, [, v]) => a + v.usd, 0))}. ${e.map(([k, v]) => `${SPEND[k] || k} ${usd(v.usd)} over ${v.n} (${usd(v.usd / v.n)} each)`).join(' · ')}. <button class="link" data-a="spendReset">Reset</button></span>`;
}

function vYou() {
  const p = S.profile;
  return `<header class="top"><h1>You</h1></header>
  <section class="card"><h2>Profile</h2>
    <label class="field"><span>Name</span><input data-bind="profile.name" value="${esc(p.name)}" placeholder="Optional"></label>
    <div class="field two"><label><span>Bodyweight (${U()})</span><input inputmode="decimal" data-bind="profile.bodyweight" value="${esc(p.bodyweight)}"></label><label><span>Age</span><input inputmode="numeric" data-bind="profile.age" value="${esc(p.age)}"></label></div>
    <div class="field"><span>Units</span>${chips('profile.units', [['lb', 'lb'], ['kg', 'kg']], p.units)}</div>
    <div class="field"><span>Experience</span>${chips('profile.experience', [['beginner', '< 1 yr'], ['intermediate', '1–4 yrs'], ['advanced', '5+ yrs']], p.experience)}</div>
    <div class="field"><span>Lifting days per week</span>${chips('profile.daysPerWeek', [[2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6']], p.daysPerWeek)}</div>
    <label class="field"><span>Body notes the coach must respect</span><textarea data-bind="profile.notes" rows="3" placeholder="Injuries, asymmetries, movements to avoid…">${esc(p.notes)}</textarea></label>
  </section>
  <section class="card"><h2>Coach</h2>
    <label class="field"><span>OpenRouter API key</span><input type="password" autocomplete="off" data-bind="ai.key" value="${esc(S.ai.key)}" placeholder="sk-or-…"></label>
    ${nutritionKey() && !S.ai.key ? '<button class="btn wide" data-a="keyBorrow">Use the key from my Nutrition app</button>' : ''}<p class="muted small">Stored only in this browser and sent only to openrouter.ai. Get one at openrouter.ai/keys.</p>
    <div class="field"><span>Model</span><button class="item boxed" data-a="modelSheet"><div><b>${esc(S.ai.model)}</b><span class="muted small">Tap to browse every model on OpenRouter</span></div><span class="chev">›</span></button></div>
    <div class="field"><span>Tone</span>${chips('ai.tone', [['blunt', 'Blunt'], ['balanced', 'Balanced'], ['gentle', 'Gentle']], S.ai.tone)}</div>
    <div class="muted small">Your instructions go first in every call and outrank the app's own defaults, except equipment limits, body notes and the reply format.</div>
    <label class="field"><span>Standing instructions for the coach</span><textarea data-bind="ai.instructions" rows="4" placeholder="Anything it should always do or never do: no back squats, always start with legs, I train fasted in the morning, keep sessions under 12 sets, superset arms…">${esc(S.ai.instructions)}</textarea></label>
    <div class="field"><span>Changed your goal or your lines?</span><button class="btn wide" data-a="dirOpen">New direction</button><span class="muted small">${S.ai.since ? `Started ${dateLabel(S.ai.since)}: the coach reads only the numbers from before then, not the words. Tap to review the saved text it still reads.` : 'Stops the coach reading the words from before today (old mantra lines, session titles and notes, chat), keeps your numbers, and lists every saved note it still reads so you can clear the old ones.'}</span></div>
    <div class="field"><span>Set-by-set coaching</span>${chips('ai.live', LIVE, S.ai.live)}<span class="muted small">After a set, the coach reads what you did against the target and re-aims the remaining sets. Automatic only speaks up when a set lands off target. You can flip this mid-workout too.</span></div>
    <div class="field"><span>Playbook for your body</span><textarea data-bind="ai.playbook" rows="${S.ai.playbook ? 10 : 3}" placeholder="The standing rules for coaching you: what to avoid and what replaces it, left/right handling, staples, how much volume you recover from. Write it yourself, or have your best model write it from your log, then edit it.">${esc(S.ai.playbook)}</textarea>
      <button class="btn wide" data-a="bookWrite" ${ui.booking ? 'disabled' : ''}>${ui.booking ? '<span class="spin"></span> Reading your whole log…' : S.ai.playbook.trim() ? 'Revise it from my log' : 'Write it from my log'}</button>
      <span class="muted small">This rides along in every coach call, so a cheaper day-to-day model follows rules a stronger one worked out.${S.ai.playbookAt ? ` Last written ${new Date(S.ai.playbookAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}. Worth revising every few weeks.` : ''}</span></div>
    <div class="field"><span>Model that writes the playbook</span><button class="item boxed" data-a="modelSheet" data-for="bookModel"><div><b>${esc(S.ai.bookModel || 'Same as the coach')}</b><span class="muted small">Runs rarely, so this is where the expensive model earns its price</span></div><span class="chev">›</span></button></div>
    <div class="field"><span>Model for set-by-set</span><button class="item boxed" data-a="modelSheet" data-for="liveModel"><div><b>${esc(S.ai.liveModel || 'Same as the coach')}</b><span class="muted small">It runs often, so a fast, cheap model here saves tokens. These calls run with the model's extended thinking off or low, which is what keeps them to a few seconds.</span></div><span class="chev">›</span></button></div>
    ${spendTxt()}
  </section>
  <section class="card"><h2>Mantra</h2>
    <button class="check ${S.mantra.on ? 'on' : ''}" data-a="toggle" data-path="mantra.on"><i></i>Say it out loud before every set</button>
    ${S.mantra.on ? `<button class="check ${S.mantra.unique ? 'on' : ''}" data-a="toggle" data-path="mantra.unique"><i></i>Require distinct lines for lift and practice sets</button>
    <label class="field"><span>Your mantra</span><input data-bind="mantra.text" value="${esc(S.mantra.text)}" placeholder="I will do this"></label>
    <div class="field"><span>Say it as</span>${chips('mantra.voice', [['i', 'I … (first person)'], ['you', 'You … (as a coach would)']], S.mantra.voice || 'i')}<span class="muted small">Same words, turned around: “I will do this” becomes “You will do this”. Applies to the coach's lines too. Small studies find saying it to yourself as “you” steadies people under pressure a little more than “I”; try both.</span></div>
    <button class="check ${S.mantra.auto ? 'on' : ''}" data-a="toggle" data-path="mantra.auto"><i></i>Start listening when rest runs out</button>
    <button class="check ${S.mantra.echo ? 'on' : ''}" data-a="toggle" data-path="mantra.echo"><i></i>Play it back in my voice through the set</button>
    ${S.mantra.echo ? `<div class="field"><span>Seconds between replays</span>${chips('mantra.gap', [[3, '3'], [5, '5'], [8, '8'], [12, '12'], [20, '20']], S.mantra.gap)}<span class="muted small">The clip that just passed, with room noise stripped out on the phone, replays until you tick the set off, or in timed cardio until the next mantra.</span></div>` : ''}
    <button class="check ${S.mantra.eyes ? 'on' : ''}" data-a="toggle" data-path="mantra.eyes"><i></i>Log when my eyes leave the picture or close</button>
    ${S.mantra.eyes ? `<div class="field"><span class="muted small">Hold the iPhone upright, facing you. During a lift or practice picture after voice verification, Hyper estimates screen gaze, looks away, returns and eye closure. It excludes missing face readings. No camera images or gaze coordinates are saved. When sharing is on, coaching requests include summaries via OpenRouter. Turning it off stops future eye log summaries.</span>
    <button class="check ${!S.mantra.localEyes ? 'on' : ''}" data-a="toggle" data-path="mantra.localEyes"><i></i>Share eye summaries with the coach</button>${isNative ? '<button class="btn sm" data-a="eyeTest">Test it</button>' : ''}</div>` : ''}
    <label class="field"><span>Transcription model</span><input data-bind="mantra.model" value="${esc(S.mantra.model)}" placeholder="${MANTRA_MODEL}" autocomplete="off" autocapitalize="off"></label>
    <div class="field"><span>Mantra pictures</span>
      <div class="phgrid">${S.mantra.imgs.map(id => `<div class="ph"><img data-pid="${esc(id)}" alt=""><button data-a="mantraImgDel" data-id="${esc(id)}" aria-label="Remove picture">×</button></div>`).join('')}
      <label class="ph add">${ui.adding ? '<span class="spin"></span>' : '+'}<input type="file" accept="image/*" multiple data-file="mantraImg" hidden></label></div>
      <span class="muted small">${S.mantra.imgs.length ? `${S.mantra.imgs.length} picture${S.mantra.imgs.length > 1 ? 's' : ''}. Each set pulls a random one to fill the screen while you say it.` : 'Pick from your photos. Each set pulls a random one to fill the screen while you say it.'} They stay on this phone and aren't part of the backup file.</span></div>
    <span class="muted small">The set stays locked until the phone hears it. The coach can give a lift, or a single set, its own line; you can change a lift's line from its ⋯ menu. Each check sends a few seconds of audio to OpenRouter, about a thousandth of a cent; nothing is sent while you're silent.</span>` : ''}
  </section>
  ${(() => { const out = Object.keys(S.exInfo).filter(id => S.exInfo[id].avoid); return out.length ? `<section class="card"><h2>Lifts you've ruled out</h2><p class="muted small">Neither the builder nor the coach will program these.</p><div class="list">${out.map(id => `<div class="item"><div><b>${esc(exById(id).name)}</b>${S.exInfo[id].note ? `<span class="muted small">${esc(S.exInfo[id].note)}</span>` : ''}</div><button class="link" data-a="exAllow" data-id="${esc(id)}">Allow</button></div>`).join('')}</div></section>` : ''; })()}
  <section class="card"><h2>Equipment</h2>${equipList()}
    ${(() => { const set = EQUIPMENT.filter(e => S.equipment[e.id] && (+S.equipInfo[e.id]?.max > 0 || (S.equipInfo[e.id]?.note || '').trim())); return `<button class="btn wide" data-a="equipSheet">Limits and quirks${set.length ? ` · ${set.length} set` : ''}</button>${set.map(e => `<span class="muted small">${esc(e.name)}: ${esc([+S.equipInfo[e.id].max > 0 && `max ${fmt(S.equipInfo[e.id].max)} ${U()}`, (S.equipInfo[e.id].note || '').trim()].filter(Boolean).join(' · '))}</span>`).join('')}`; })()}
    <div class="three"><label><span>Olympic bar</span><input inputmode="decimal" data-bind="gear.barWeight" data-num="1" value="${esc(S.gear.barWeight)}"></label><label><span>EZ bar</span><input inputmode="decimal" data-bind="gear.ezWeight" data-num="1" value="${esc(S.gear.ezWeight)}"></label><label><span>Dumbbell jump</span><input inputmode="decimal" data-bind="gear.dbStep" data-num="1" value="${esc(S.gear.dbStep)}"></label></div>
    <label class="field"><span>Plates per side. Add x and a number for how many pairs you own: 45x2, 25, 10x2</span><input data-bind="gear.plates" data-render="blur" value="${esc(S.gear.plates)}"></label>
    <span class="muted small">${isFinite(maxBarLoad()) ? `Heaviest bar you can load: ${fmt(maxBarLoad())} ${U()}. The builder and the coach won't go past it.` : 'A plate with no count is treated as unlimited.'}</span>
  </section>
  ${isNative ? `<section class="card"><h2>Apple Health</h2>
    <p class="muted small">${S.health.on ? `Linked. Last sync ${S.health.at ? new Date(S.health.at).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'never'}${S.health.note ? `: ${esc(S.health.note)}` : ''}.` : 'Pulls your weigh-ins, sleep, cardio workouts, resting heart rate and HRV into the log and into what the coach reads. Read-only: nothing is written to Health.'}</p>
    <button class="btn ${S.health.on ? '' : 'primary'} wide" data-a="healthSync" ${ui.hsync ? 'disabled' : ''}>${ui.hsync ? '<span class="spin"></span> Reading Apple Health…' : S.health.on ? 'Sync now' : 'Connect Apple Health'}</button>
    ${S.health.on ? '<span class="muted small">It syncs by itself when you open the app. If something is missing, check Settings → Health → Data Access & Devices → Hyper. <button class="link" data-a="healthOff">Unlink</button></span>' : ''}
  </section>` : ''}
  <section class="card"><h2>Data</h2>
    <div class="list">
      <label class="item"><div><b>Import Strong history</b><span class="muted small">Strong → Settings → Export Data, then pick the CSV</span></div><span class="chev">›</span><input type="file" accept=".csv,text/csv" data-file="strong" hidden></label>
      <label class="item"><div><b>Import Withings weight or sleep</b><span class="muted small">Withings app → Settings → Download my data → weight.csv / sleep.csv</span></div><span class="chev">›</span><input type="file" accept=".csv,text/csv" data-file="withings" hidden></label>
      <label class="item"><div><b>Import Nutrition backup</b><span class="muted small">${S.nutrition ? (S.nutrition.source === 'live' ? 'Linked live in this browser — no import needed' : `Last imported ${new Date(S.nutrition.at).toLocaleDateString()}`) : 'Nutrition → Data → Export, then pick the file'}</span></div><span class="chev">›</span><input type="file" accept=".json,application/json" data-file="nutrition" hidden></label>
      <button class="item" data-a="exportData"><div><b>Export backup</b><span class="muted small">Everything except your API key, as JSON</span></div><span class="chev">›</span></button>
      <label class="item"><div><b>Restore backup</b><span class="muted small">Replaces what's on this device</span></div><span class="chev">›</span><input type="file" accept=".json,application/json" data-file="backup" hidden></label>
      <button class="item danger" data-a="resetAll"><div><b>Erase everything</b></div><span class="chev">›</span></button>
    </div>
    <p class="muted small">${S.workouts.length} sessions · ${S.body.length} weigh-ins · ${S.sleepLog.length} nights of sleep on this device${ui.ver ? ` · app version ${esc(ui.ver)}` : ''}${BUILD ? ` · iPhone build ${esc(BUILD)}` : ''}.${isNative ? '' : ' Apple Health and lock-screen rest alerts need the iPhone app build (the ios-latest release in this repo).'} Live Withings sync needs a server to hold their OAuth secret, which a static Pages site can't do — hence the file import.</p>
  </section>`;
}

// ================= render =================
function render() {
  const app = $('#app'), y = window.scrollY, key = ui.view === 'workout' && S.active ? 'workout' : ui.view === 'cardio' && S.activeCardio ? 'cardio' : !S.profile.onboarded ? 'onboard' : ui.tab;
  const same = app.dataset.view === key;
  app.dataset.view = key;
  app.innerHTML = key === 'onboard' ? vOnboard() : key === 'workout' ? vWorkout() : key === 'cardio' ? vCardio() : { today: vToday, history: vHistory, progress: vProgress, coach: vCoach, you: vYou }[key]();
  app.querySelectorAll('textarea.cmt').forEach(grow);
  const tabs = $('#tabs');
  tabs.hidden = key === 'onboard' || key === 'workout' || key === 'cardio';
  tabs.innerHTML = ['today', 'history', 'progress', 'coach', 'you'].map(t => `<button class="${ui.tab === t ? 'on' : ''}" data-a="tab" data-t="${t}">${icon(t)}<span>${t[0].toUpperCase() + t.slice(1)}</span></button>`).join('');
  if (key === 'coach') { const c = $('#chat'); window.scrollTo(0, document.body.scrollHeight); c && (c.scrollTop = c.scrollHeight); }
  else window.scrollTo(0, same ? y : 0);
  hydratePhotos();
  relock();
  tick();
}

function openSheet(html) { endEyeTest(); const s = $('#sheet'); s.innerHTML = `<div class="backdrop" data-a="closeSheet"></div><div class="panel"><div class="grab"></div>${html}</div>`; s.classList.add('on'); document.body.classList.add('lock'); }
function closeSheet() { endEyeTest(); $('#sheet').classList.remove('on'); $('#sheet').innerHTML = ''; document.body.classList.remove('lock'); }

// ================= timer / audio =================
let actx;
function ensureAudio() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume(); } catch { /* no audio */ } }
function beep() { haptic('alert'); chime(actx); }
document.addEventListener('pointerdown', unlockAudio, { capture: true });
function tick() {
  if (echoStale()) stopEcho();
  cardioTick();
  const w = S.active;
  const wu = wuRunning(w?.warmup) ? w.warmup : null;
  restAlert(w?.timer?.end || wu?.end || 0, w?.timer ? 'Rest over' : 'Warm-up done', w ? `Back to ${w.title}.` : '');
  if (!w) return;
  const el = $('#elapsed') || $('#elapsed2'); if (el) el.textContent = clock((Date.now() - w.start) / 1000);
  if (wu) {
    // time's up: end it, unless a line is being said or held right now (that one finishes first)
    if (Date.now() >= wu.end) { if (!(ui.cm && /opening|listening|checking|ok|fade/.test(ui.cm.phase))) { wuEnd(wu, 'time'); beep(); toast('Warm-up done. First lift.'); if (ui.view === 'workout') render(); } }
    else { for (const k of ['#wuleft', '#wuleft2']) { const e = $(k); if (e) e.textContent = clock((wu.end - Date.now()) / 1000); } tmTick(wu.tm); }
  }
  const dock = $('#dock'), t = w.timer;
  if (t && Date.now() >= t.end) { w.timer = null; save(); beep(); toast('Rest over. Go.'); setTimeout(autoListen, 700); }
  const mr = $('#mresttime'); if (mr && w.timer) mr.textContent = clock(Math.max(0, (w.timer.end - Date.now()) / 1000));
  if (!dock) return;
  if (!w.timer) { dock.hidden = true; return; }
  dock.hidden = false;
  const left = (w.timer.end - Date.now()) / 1000, ch = w.timer.change ? (w.timer.chEnd - Date.now()) / 1000 : 0;
  $('#docktime').textContent = clock(left);
  const lab = $('#docklabel'); if (lab) lab.textContent = ch > 0 ? `Setup ${clock(ch)}, then rest` : 'Rest';
  $('#dockbar').style.width = Math.max(0, Math.min(100, left / w.timer.total * 100)) + '%';
}
let wake;
async function keepAwake() { try { if (((S.active && ui.view === 'workout') || (S.activeCardio && ui.view === 'cardio')) && document.visibilityState === 'visible') wake = await navigator.wakeLock?.request('screen'); } catch { /* unsupported */ } }

// ================= workout helpers =================
function startWorkout(plan) {
  if (S.active && !confirm('A workout is already in progress. Replace it?')) return;
  if (S.activeCardio) { toast('Finish cardio first.'); return false; }
  const exercises = JSON.parse(JSON.stringify(plan.exercises));
  if (exercises.some(e => !isPractice(e))) {
    for (const ex of S.customExercises.filter(x => x.kind === 'practice')) {
      const pref = S.exInfo[ex.id];
      if (!pref?.frequency || pref.avoid || exercises.some(e => e.exId === ex.id)) continue;
      if (pref.frequency === 'always' || practiceWeek(ex.id).sessions < +pref.frequency)
        exercises.push(makeExercise(ex.id, Number(pref.rounds) || 2, [1,1], null, 45));
    }
  }
  plan = { ...plan, exercises };
  S.active = { id: uid(), title: plan.title, source: plan.source || 'custom', rationale: plan.rationale || '', ...(plan.deload ? { deload: true } : {}), start: Date.now(), checkin: JSON.parse(JSON.stringify(checkin())), exercises, ...(plan.warmup ? { warmup: { ...plan.warmup } } : {}), timer: null, planned: plan.exercises.length ? { sets: plan.exercises.reduce((a, e) => a + e.sets.length, 0), est: estMinutes(plan.exercises) + (plan.warmup?.min || 0) } : null };
  ui.view = 'workout'; closeSheet(); save(); render(); keepAwake(); window.scrollTo(0, 0); allowAlerts();
  return true;
}
function tplToPlan(t) {
  return { title: t.name, source: 'template', rationale: '', exercises: t.exercises.map(e => {
    const item = makeExercise(e.exId, +e.sets || 3, e.repRange || [8,12], e.rir ?? 2, e.restSec || 120, e.note || '');
    if (e.mantra) item.mantra = e.mantra;
    item.sets.forEach((q,i) => { if (e.lines?.[i]) q.mantra = e.lines[i]; });
    return item;
  }) };
}
function planToTpl(p, history = false) {
  return { id: uid(), name: p.title, exercises: p.exercises.map(e => ({
    exId: e.exId, sets: e.sets.length, repRange: e.repRange || [8,12], rir: e.rir, restSec: e.restSec,
    note: history ? '' : e.note, mantra: history ? '' : e.mantra,
    lines: e.sets.map(q => history ? (isOld(p.start) ? '' : q.line || '') : q.mantra || '')
  })) };
}

function summarySheet(w, prs) {
  const st = workoutStats(w), mm = Object.entries(workoutMuscles(w)).sort((a, b) => b[1] - a[1]);
  openSheet(`<div class="eyebrow">Logged</div><h2>${esc(w.title)}</h2>
  <div class="tiles"><div class="tile"><span>Time</span><b>${st.minutes}<small> min</small></b></div><div class="tile"><span>${w.exercises.some(isPractice) ? 'Total sets' : 'Hard sets'}</span><b>${st.sets}</b></div><div class="tile"><span>Volume</span><b>${Math.round(st.volume).toLocaleString()}<small> ${U()}</small></b></div><div class="tile"><span>PRs</span><b>${prs.length}</b></div></div>
  ${prs.length ? `<div class="list">${prs.map(p => `<div class="item"><div><b>${esc(p.name)}</b><span class="muted small">Estimated 1RM ${fmt(p.from)} → ${fmt(p.to)} ${U()}</span></div><span class="tag on">PR</span></div>`).join('')}</div>` : ''}
  ${w.planned ? `<div class="trow"><b>Asked vs done · ${Math.min(st.sets, w.planned.sets)}/${w.planned.sets} sets · ${st.minutes} of ~${w.planned.est} min</b>${w.exercises.filter(e => e.plan).map(e => { const v = verdict(e); return `<div class="vs"><span>${esc(e.name)}<small> ${e.plan.n} × ${e.plan.lo}–${e.plan.hi} → ${e.sets.map(s => s.r).join(', ')}</small></span><span class="tag ${v === 'Beat it' ? 'on' : ''}">${v}</span></div>`; }).join('')}<span class="muted small">Next time's targets are built from this, not from the plan.</span></div>` : ''}
  <div class="chips">${mm.map(([m, n]) => `<span class="chip sm static">${MUSCLE_NAME[m]} ${fmt(n)}</span>`).join('')}</div>
  ${postForm(w)}
  <button class="btn primary big" data-a="closeSheet">Done</button>
  <button class="btn ghost wide" data-a="ask" data-q="Debrief the session I just finished, using my post-workout notes and conditions as well as the numbers. What went well, what the numbers say, and exactly what to do next time for each lift.">Get a coach debrief</button>`);
}

// After logging cardio: how it went, and a debrief that covers the whole day when you also lifted.
function cardioSummary2(w) {
  if (!w) return toast('Cardio logged');
  const c = w.cardio, liftedToday = S.workouts.some(x => x !== w && x.exercises?.length && dayKey(x.start) === dayKey(w.start));
  const q = liftedToday
    ? "Debrief today's training: the lifting session and the cardio I just finished, using my post-session notes and how each felt as well as the numbers. What went well, what the numbers say (for the cardio: plan vs what I got through, pace, heart rate), and exactly what to do next time."
    : "Debrief the cardio session I just finished, using my post-session notes and how it felt as well as the numbers: plan vs what I got through, pace, heart rate, mantras. What went well, what it says about my conditioning, and exactly what to do next time.";
  const tile = (l, v, u = '') => v ? `<div class="tile"><span>${l}</span><b>${v}<small>${u}</small></b></div>` : '';
  openSheet(`<div class="eyebrow">Logged</div><h2>${esc(w.title)}</h2>
  <div class="tiles">${tile('Time', fmt(c.min), ' min')}${tile('Distance', c.dist && fmt(c.dist), ' mi')}${tile('Avg HR', c.hr)}${tile('Plan', c.plan && c.done ? `${c.done.segs}/${c.plan.segs}` : '', ' segments')}</div>
  ${postForm(w)}
  <button class="btn primary big" data-a="closeSheet">Done</button>
  <button class="btn ghost wide" data-a="ask" data-q="${esc(q)}">${liftedToday ? "Debrief today's training" : 'Get a coach debrief'}</button>`);
}
const EFFORT = [['easy', 'Too easy'], ['right', 'About right'], ['hard', 'Hard'], ['crushed', 'Crushed me']];
const CONDITIONS = ['Felt strong', 'Good pump', 'Low energy', 'Poor sleep', 'Fasted', 'Under-ate', 'Stressed', 'Rushed', 'Distracted', 'Cold garage', 'Hot garage', 'Joint pain', 'Sore going in'];
function postForm(w) {
  w.post = w.post || { effort: '', tags: [], notes: '' }; ui.post = w;
  return `<div class="trow"><b>How did it go?</b>${chips('ui.post.post.effort', EFFORT, w.post.effort)}
  <span class="muted small">Conditions</span><div class="chips">${CONDITIONS.map(c => `<button class="chip sm ${w.post.tags.includes(c) ? 'on' : ''}" data-a="postTag" data-v="${c}">${c}</button>`).join('')}</div>
  <textarea rows="3" data-bind="ui.post.post.notes" placeholder="Anything else: what felt off, what moved well, pain, setup, food, mood…">${esc(w.post.notes)}</textarea>
  <span class="muted small">The coach reads this with the numbers, and the quick builder uses the effort rating.</span></div>`;
}

function verdict(e) {
  const p = e.plan, reps = e.sets.map(s => +s.r), top = Math.max(...e.sets.map(s => +s.w || 0));
  if (e.sets.length < p.n || reps.some(r => r < p.lo)) return 'Short';
  if (reps.every(r => r >= p.hi) || (p.w && top > p.w)) return 'Beat it';
  return 'On plan';
}

function historySheet(id) {
  const w = S.workouts.find(x => x.id === id); if (!w) return;
  const st = workoutStats(w);
  openSheet(`<div class="eyebrow">${dateLabel(w.start)} · ${new Date(w.start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</div><h2>${esc(w.title)}</h2>
  ${w.cardio ? `<p>${cardioTxt(w.cardio)}</p>` : `<p class="muted small">${st.minutes} min · ${st.sets} sets · ${Math.round(st.volume).toLocaleString()} ${U()}${w.checkin?.energy ? ` · energy ${w.checkin.energy}/5` : ''}</p>
  ${w.exercises.map(e => `<div class="hx"><b>${esc(e.name)}</b>${measures.includes(e.checkIn?.metric) ? `<span class="muted small">${e.checkIn.metric} · before ${e.checkIn.before ?? '—'} · after ${e.checkIn.after ?? '—'}</span>` : ''}${e.comment ? `<span class="note">${esc(e.comment)}</span>` : ''}${e.plan ? `<span class="muted small">Asked for ${e.plan.n} × ${e.plan.w ? fmt(e.plan.w) + ' × ' : ''}${e.plan.lo}–${e.plan.hi} · ${verdict(e)}</span>` : ''}${e.sets.map((s, i) => `<div class="hs"><span class="muted">${i + 1}</span><span>${isPractice(e) ? 'Practice complete' : `${fmt(s.w) || 'BW'} × ${s.r}`}${+s.rl > 0 && +s.rr > 0 ? ` <small class="muted">L ${s.rl} · R ${s.rr}</small>` : ''}${s.rir != null ? ` <small class="muted">RIR ${s.rir}</small>` : ''}${s.gaze ? ` <small class="muted">${esc(gazeWords(s.gaze, {short:true}))}</small>` : ''}</span><span class="muted small">${+s.w ? 'e1RM ' + Math.round(e1rm(s.w, s.r)) : ''}</span></div>${s.note ? `<span class="note small">Set ${i + 1}: ${esc(s.note)}</span>` : ''}`).join('')}</div>`).join('')}
  ${postForm(w)}
  <div class="row"><button class="btn" data-a="histRepeat" data-id="${w.id}">Do it again</button><button class="btn" data-a="histTpl" data-id="${w.id}">Save as template</button></div>`}
  <button class="btn ghost wide danger" data-a="histDel" data-id="${w.id}">Delete session</button>`);
}

// New direction: from a date on, the coach reads only the numbers of what came before, and here is every piece of
// saved text it still reads (instructions, playbook, per-lift notes, lines in templates, names it invented), to keep,
// edit or clear. Nothing is cleared without a tap: one note can hold setup worth keeping next to an old instruction.
function dirSheet() {
  const notes = Object.keys(S.exInfo).filter(id => (S.exInfo[id].note || '').trim());
  const tpls = S.templates.filter(x => x.exercises.some(e => e.mantra || e.lines?.some(Boolean)));
  const made = S.customExercises;
  const clr = (a, extra = '', l = 'Clear') => `<button class="link dim" data-a="${a}" ${extra}>${l}</button>`;
  openSheet(`<h2>New direction</h2>
    ${S.ai.since ? `<p class="small">Started <b>${dateLabel(S.ai.since)}</b>. Before then the coach reads your numbers only: loads, reps, RIR, ratings, sleep, food, felt/read and voice scores. Not the words: mantra lines, session titles and notes, its own comments, chat.</p>
      <div class="row"><button class="btn sm" data-a="dirStart">Move it to now</button><button class="btn ghost sm" data-a="dirUndo">Undo, read everything again</button></div>`
    : `<p class="small">From now on the coach stops reading the words from before today: past mantra lines, session titles and notes, its own comments during sets, and the chat so far. It keeps every number (loads, reps, RIR, ratings, sleep, food, your felt/read tags and voice scores), so progression carries on. Nothing is deleted, and you can undo it.</p>
      <button class="btn primary wide" data-a="dirStart">Start a new direction today</button>`}
    <h3 class="sub">Still seeing an old line or phrase?</h3>
    <p class="muted small">Type a few words of it. This searches exactly what the coach is sent right now, and everything saved on this phone, and says where it is.</p>
    <div class="inline"><input data-bind="ui.dirQ" value="${esc(ui.dirQ || '')}" placeholder="a few words of the old line"><button class="btn" data-a="dirFind">Find it</button></div>
    ${ui.dirHits ? dirHitsHtml(ui.dirHits) : ''}
    <h3 class="sub">Saved text the coach still reads</h3>
    <p class="muted small">Fix or clear what belongs to the old direction. Changes save as you type.</p>
    <label class="field"><span>Standing instructions</span><textarea data-bind="ai.instructions" rows="4">${esc(S.ai.instructions)}</textarea></label>
    <label class="field"><span>Playbook ${S.ai.playbook.trim() ? clr('dirClearBook') : ''}</span><textarea data-bind="ai.playbook" rows="${S.ai.playbook ? 6 : 2}" placeholder="Empty">${esc(S.ai.playbook)}</textarea></label>
    <label class="field"><span>Your default mantra</span><input data-bind="mantra.text" value="${esc(S.mantra.text)}"></label>
    <label class="field"><span>Body notes</span><textarea data-bind="profile.notes" rows="2" placeholder="Empty">${esc(S.profile.notes || '')}</textarea></label>
    ${S.active && isOld(S.active.start) && S.active.exercises.some(e => e.mantra || e.sets.some(q => q.mantra && !q.said)) ? `<div class="list"><div class="item"><div><b>Workout in progress: ${esc(S.active.title)}</b><span class="muted small">Built before the new direction, with its own lines for the sets left</span></div>${clr('dirClearActive', '', 'Clear lines')}</div></div>` : ''}
    ${notes.length ? `<h3 class="sub">Standing notes on lifts (${notes.length})</h3>${notes.map(id => `<label class="field"><span>${esc(exById(id).name)} ${clr('dirClearNote', `data-id="${esc(id)}"`)}</span><textarea rows="2" data-bind="exInfo.${id}.note">${esc(S.exInfo[id].note)}</textarea></label>`).join('')}` : ''}
    ${tpls.length ? `<h3 class="sub">Templates with mantra lines</h3><div class="list">${tpls.map(x => `<div class="item"><div><b>${esc(x.name)}</b><span class="muted small">${x.exercises.flatMap(e => [e.mantra, ...(e.lines || [])]).filter(Boolean).map(l => `“${esc(l)}”`).join(' · ')}</span></div>${clr('dirClearTpl', `data-id="${x.id}"`, 'Clear lines')}</div>`).join('')}</div>` : ''}
    ${made.length ? `<h3 class="sub">Custom exercises (${made.length})</h3><p class="muted small">Their names are in every prompt. Rename one if an old instruction got into its name; your history stays with it.</p>${made.map((e, i) => `<label class="field"><input data-bind="customExercises.${i}.name" value="${esc(e.name)}"></label>`).join('')}` : ''}
    ${S.draft || S.nextCardio ? `<h3 class="sub">Built and waiting</h3><div class="list">${S.draft ? `<div class="item"><div><b>${esc(S.draft.title || 'Session')}</b><span class="muted small">Built before, with its own lines</span></div>${clr('dirDropDraft', '', 'Drop')}</div>` : ''}${S.nextCardio ? `<div class="item"><div><b>Next: ${CKIND[S.nextCardio.kind]}</b><span class="muted small">Planned before, with its own lines</span></div>${clr('dirDropCardio', '', 'Drop')}</div>` : ''}</div>` : ''}
    <button class="btn wide" data-a="dirDone">Done</button>`);
}
// Where a phrase still lives: in what the coach is sent right now (each section of the prompts), and in saved data.
const looseText = t => String(t || '').toLowerCase().replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');
function dirFind(q) {
  const n = looseText(q).trim(); if (n.length < 3) return { q, short: true };
  const sent = [['Builds, chat, debriefs and the playbook', systemPrompt(S.today || {})]];
  const live = S.active && (() => { const ei = S.active.exercises.findIndex(e => e.sets.length); if (ei < 0) return ''; const e = S.active.exercises[ei], si = Math.max(0, e.sets.map(q => q.done).lastIndexOf(true)); try { return livePrompt(S.active, ei, si).map(m => m.content).join('\n'); } catch { return ''; } })();
  if (live) sent.push(['Set-by-set coach, this workout', live]);
  const chatSent = S.chat.filter(m => !m.err && !chatOld(m)).slice(-16);
  const prompt = [];
  for (const [where, text] of sent) {
    const lines = text.split('\n');
    lines.forEach((l, i) => {
      if (!looseText(l).includes(n)) return;
      let k = i; while (k > 0 && !/^[A-Z][A-Z0-9' ,/()-]{4,}[:(]/.test(lines[k])) k--;
      const sec = (lines[k].match(/^[A-Z][A-Z0-9' ,/-]{3,}[A-Z]/) || ['the instructions'])[0].trim().toLowerCase();
      const at = looseText(l).indexOf(n), snip = l.slice(Math.max(0, at - 60), at + n.length + 60);
      prompt.push({ where, sec, snip });
    });
  }
  chatSent.forEach(m => { if (looseText(m.content).includes(n)) prompt.push({ where: 'Chat sent with every message', sec: m.role === 'user' ? 'your message' : 'its own earlier reply', snip: m.content.slice(0, 140) }); });
  const saved = [], skip = new Set(['key', 'imgs', 'seen', 'gaze', 'id', 'exId', 'img', 'mic', 'spend']);
  const walk = (v, path) => {
    if (saved.length >= 40 || v == null) return;
    if (typeof v === 'string') { if (looseText(v).includes(n)) saved.push({ path, text: v }); return; }
    if (typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) if (!skip.has(k)) walk(x, [...path, k]);
  };
  for (const k of ['ai', 'profile', 'mantra', 'exInfo', 'equipInfo', 'customExercises', 'templates', 'today', 'draft', 'nextCardio', 'active', 'workouts', 'chat']) walk(S[k], [k]);
  return { q, prompt: prompt.slice(0, 30), saved: saved.map(placeOf) };
}
// A saved path in words, and whether the coach reads it.
function placeOf({ path, text }) {
  const [top, a, b] = path, last = path.at(-1);
  const field = { title: 'session title', rationale: "coach's reasoning (not sent back to it)", note: 'note', mantra: 'mantra line', line: 'mantra line', said: 'what you said', comment: 'lift note', say: "coach's comment", name: 'name', notes: 'post-session notes', mantras: 'mantra lines', lines: 'mantra lines', hint: 'hint (not sent)', content: 'message', text: 'text', instructions: 'standing instructions', playbook: 'playbook' }[isNaN(last) ? last : path.at(-2)] || last;
  let where = '', reads = true;
  if (top === 'workouts') { const w = S.workouts[a]; where = `${dateLabel(w.start)} · ${w.title}`; reads = !isOld(w.start); }
  else if (top === 'chat') { const m = S.chat[a]; where = `Chat, ${m.role === 'user' ? 'your message' : 'coach reply'}`; reads = !chatOld(m) && !m.err; }
  else if (top === 'exInfo') where = `Standing note on ${exById(a).name}`;
  else if (top === 'templates') { where = `Template “${S.templates[a]?.name}”`; reads = false; }
  else if (top === 'customExercises') where = 'A custom exercise';
  else if (top === 'equipInfo') where = 'Equipment notes';
  else if (top === 'active') where = 'Workout in progress';
  else if (top === 'draft') where = 'Built and waiting';
  else if (top === 'nextCardio') where = 'Next cardio, planned';
  else if (top === 'today') where = "Today's check-in";
  else where = { ai: 'Coach settings', profile: 'Your profile', mantra: 'Mantra settings' }[top] || top;
  return { where, field, reads, text: String(text).slice(0, 160) };
}
function dirHitsHtml(h) {
  if (h.short) return '<p class="muted small">Type at least three letters.</p>';
  const p = h.prompt, s = h.saved;
  return `<div class="dirhits"><p class="small"><b>${p.length ? `In what the coach is sent now: ${p.length}` : 'Not in anything the coach is sent right now.'}</b></p>
    ${p.map(x => `<div class="item"><div><b>${esc(x.where)}</b><span class="muted small">under “${esc(x.sec)}”: …${esc(x.snip)}…</span></div></div>`).join('')}
    <p class="small"><b>${s.length ? `Saved on this phone: ${s.length}${s.length >= 40 ? '+' : ''}` : 'Not saved anywhere on this phone.'}</b></p>
    ${s.map(x => `<div class="item"><div><b>${esc(x.where)}</b><span class="muted small">${esc(x.field)}${x.reads ? '' : ' · the coach does not read its words'}: “${esc(x.text)}”</span></div></div>`).join('')}
    ${!p.length && s.length ? '<p class="muted small">So the coach can\'t be reading it from here now. If it still says it, it is writing it anew, likely from the standing instructions or the playbook: look there for the idea behind it.</p>' : ''}</div>`;
}
function planSheet() {
  const p = ui.plan;
  openSheet(`<div class="eyebrow">~${planMin(p)} min${p.exercises.length ? ` · ${p.exercises.reduce((a, e) => a + e.sets.length, 0)} sets` : ''}</div><h2>${esc(p.title)}</h2>${p.rationale ? `${fold(esc(p.rationale), 'muted')}` : ''}${p.exercises.length && p.warmup ? warmRow(p.warmup) : ''}${p.exercises.length ? planRows(p.exercises) : ''}${p.cardio ? cardioRow(p.cardio).replace('Then: ', p.exercises.length ? 'Then: ' : '') : ''}
  <button class="btn primary big" data-a="planStart">${p.exercises.length ? 'Start workout' : 'Start cardio'}</button><div class="row"><button class="btn ghost" data-a="planTpl">Save as template</button>${p.tplId ? `<button class="btn ghost" data-a="tplEdit" data-id="${p.tplId}">Edit</button><button class="btn ghost danger" data-a="tplDel" data-id="${p.tplId}">Delete</button>` : ''}</div>`);
}

document.addEventListener('input', ({target}) => {
  if (target.dataset.lines != null) ui.tpl.exercises[target.dataset.lines].lines = target.value.split('\n').map(l => l.trim());
});
function tplSheet() {
  const t = ui.tpl;
  for (const e of t.exercises) e.lines ||= [];
  openSheet(`<h2>${t.isNew ? 'New template' : 'Edit template'}</h2>
  <label class="field"><span>Name</span><input data-bind="ui.tpl.name" value="${esc(t.name)}" placeholder="e.g. Upper A"></label>
  ${t.exercises.map((e, i) => `<div class="trow"><div class="head"><b>${esc(exById(e.exId).name)}</b><button class="more" data-a="tplRm" data-i="${i}" aria-label="Remove">✕</button></div>
    <div class="three"><label><span>Sets</span><input inputmode="numeric" data-num="1" data-bind="ui.tpl.exercises.${i}.sets" value="${e.sets}"></label>${isPractice(e) ? '' : `<label><span>Reps from</span><input inputmode="numeric" data-num="1" data-bind="ui.tpl.exercises.${i}.repRange.0" value="${e.repRange[0]}"></label><label><span>to</span><input inputmode="numeric" data-num="1" data-bind="ui.tpl.exercises.${i}.repRange.1" value="${e.repRange[1]}"></label>`}</div>
    <label class="field"><span>Instructions</span><textarea data-bind="ui.tpl.exercises.${i}.note" rows="2">${esc(e.note || '')}</textarea></label>
    <label class="field"><span>Set lines · one per row</span><textarea rows="3" data-lines="${i}" placeholder="Blank rows use the exercise or default line">${esc(e.lines.join('\n'))}</textarea></label>
    <label class="field"><span>Exercise fallback line</span><input data-bind="ui.tpl.exercises.${i}.mantra" value="${esc(e.mantra || '')}"></label></div>`).join('')}
  <button class="btn wide" data-a="pickOpen" data-mode="tpl">+ Add exercise</button>
  <button class="btn primary big" data-a="tplSave">Save template</button>`);
}

function pickSheet() {
  const all = ui.pick.all, list = allExercises().filter(e => all || isAvailable(e));
  openSheet(`<h2>${ui.pick.mode === 'swap' ? 'Swap exercise' : 'Add exercise'}</h2>
  <input id="pickQ" data-filter=".pk" placeholder="Search ${list.length} exercises" autocomplete="off">
  <div class="chips">${[['', 'My equipment'], ['1', 'Everything']].map(([v, l]) => `<button class="chip sm ${!!all === !!v ? 'on' : ''}" data-a="pickAll" data-v="${v}">${l}</button>`).join('')}</div>
  <div class="list scroll">${[{id:'practice', name:'Practice'}, ...MUSCLES].map(m => { const xs = list.filter(e => e.primary === m.id); return xs.length ? `<div class="month pk-h">${m.name}</div>` + xs.map(e => `<button class="item pk" data-a="pick" data-id="${e.id}" data-s="${esc((e.name + ' ' + m.name).toLowerCase())}"><div><b>${esc(e.name)}</b><span class="muted small">${e.kind === 'practice' ? 'Completion only' : e.kind === 'c' ? 'Compound' : 'Isolation'}${lastPerf(e.id) ? ' · logged before' : ''}</span></div></button>`).join('') : ''; }).join('')}</div>
  <div class="trow"><b>Not listed? Create it</b><div class="inline"><input id="cxName" placeholder="Exercise name"><select id="cxMuscle"><option value="practice">Practice · no load or reps</option>${MUSCLES.map(m => `<option value="${m.id}">${m.name}</option>`).join('')}</select></div><button class="btn wide" data-a="pickCreate">Create & add</button></div>`);
}

function exMenuSheet(ei) {
  const e = S.active.exercises[ei], ex = exById(e.exId);
  S.exInfo[e.exId] = S.exInfo[e.exId] || { note: '', avoid: false };
  const work = +(e.sets.find(s => +s.w > 0)?.w) || 0, bb = ex.load === 'bb';
  const barW = barOf(e).w, wu = work ? warmups(work, bb, e.ramp || 3) : [];
  const ser = exerciseSeries(e.exId);
  openSheet(`<div class="eyebrow">${isPractice(e) ? 'Practice' : MUSCLE_NAME[ex.primary]}${ex.secondary.length ? ' · ' + ex.secondary.map(m => MUSCLE_NAME[m]).join(', ') : ''}</div><h2>${esc(e.name)}</h2>
    ${wu.length ? `<div class="trow"><b>Warm-up ramp</b>${wu.map(s => `<span class="muted">${fmt(s.w)} × ${s.r}${bb ? ` — ${esc(plateCalc(s.w, barW).text)}` : ''}</span>`).join('')}</div>` : ''}
  <div class="field"><span>Rest between sets</span>${chips(`active.exercises.${ei}.restSec`, [[45, '0:45'], [60, '1:00'], [90, '1:30'], [120, '2:00'], [150, '2:30'], [180, '3:00']], e.restSec)}</div>
  ${S.mantra.on ? `<label class="field"><span>Exercise fallback line</span><input data-bind="active.exercises.${ei}.mantra" value="${esc(e.mantra || '')}" placeholder="${esc(S.mantra.text)}"></label>` : ''}
  ${isPractice(e) ? `<div class="field"><span>Optional self-rating</span>
    ${chips('exInfo.'+e.exId+'.measure', [['','Off'], ...measures.map(m => [m,m])], S.exInfo[e.exId].measure || '')}
    <p class="muted small">Rate before your first set and after your last. Tap a score again to clear it. Ratings stay on this device and in your exported backups.</p>
    <span>Append to lifting workouts</span>
    ${chips('exInfo.'+e.exId+'.frequency', [['','Manual'],['always','Every workout'],['2','2 sessions / 7 days'],['3','3 sessions / 7 days']], S.exInfo[e.exId].frequency || '')}
    <span>Sets when added automatically</span>${chips('exInfo.'+e.exId+'.rounds', [['2','2'],['3','3']], S.exInfo[e.exId].rounds || '2')}</div>` :
  `<button class="check ${S.exInfo[e.exId].sides ? 'on' : ''}" data-a="exSides" data-ei="${ei}"><i></i>Log left and right reps separately</button>`}
  <label class="field"><span>Standing exercise note</span><textarea rows="2" data-bind="exInfo.${e.exId}.note" placeholder="Stays with the lift every session and the coach reads it: seat on 4, left side first, stop at parallel, bothers my elbow past 20 reps…">${esc(S.exInfo[e.exId].note)}</textarea></label>
  ${ser.length > 1 ? `<div class="field"><span>Estimated 1RM, ${U()}</span>${lineChart(liftPoints(liftHistory(e.exId)), { unit: U(), label: 'Estimated 1RM', key: bestKey })}</div><button class="btn sm" data-a="liftOpen" data-id="${esc(e.exId)}">Every set, session by session</button>` : ''}
  <div class="row"><button class="btn" data-a="pickOpen" data-mode="swap" data-ei="${ei}">Swap</button><button class="btn" data-a="exMove" data-ei="${ei}" data-d="-1">Move up</button><button class="btn" data-a="exMove" data-ei="${ei}" data-d="1">Move down</button></div>
  <button class="btn ghost wide danger" data-a="exRemove" data-ei="${ei}">Remove from workout</button>
  <button class="btn ghost wide danger" data-a="exAvoid" data-ei="${ei}">Remove and never program it again</button>`);
}

function equipSheet() {
  const own = EQUIPMENT.filter(e => S.equipment[e.id]);
  for (const e of own) S.equipInfo[e.id] = S.equipInfo[e.id] || { max: '', note: '' };
  openSheet(`<h2>Limits and quirks</h2><p class="muted small">Per piece of equipment: the heaviest it goes, and anything odd about it. The coach treats these as hard constraints and the builder never loads past a max.</p>
  ${own.map(e => `<div class="trow"><b>${esc(e.name)}</b><label><span class="muted small">Heaviest load (${U()}), blank for no limit</span><input inputmode="decimal" data-num="1" data-bind="equipInfo.${e.id}.max" value="${esc(S.equipInfo[e.id].max)}" placeholder="e.g. 150"></label>
    <textarea rows="2" data-bind="equipInfo.${e.id}.note" placeholder="Quirks: stack jumps in 12.5s, sticks above 120, only one handle, seat doesn't adjust…">${esc(S.equipInfo[e.id].note)}</textarea></div>`).join('')}
  <button class="btn primary big" data-a="equipDone">Done</button>`);
}

async function modelSheet(el) {
  if (el) ui.modelFor = el.dataset.for || 'model';
  const key = ui.modelFor || 'model';
  openSheet(`<h2>Pick a model</h2><div class="empty small"><span class="spin"></span> Loading OpenRouter's list…</div>`);
  try { ui.models = await listModels(); } catch (e) { openSheet(`<h2>Pick a model</h2><p class="muted">${esc(e.message)}</p><label class="field"><span>Or type a model id</span><input data-bind="ai.model" value="${esc(S.ai.model)}"></label>`); return; }
  const sorts = { name: (a, b) => a.name.localeCompare(b.name), cheap: (a, b) => (a.pin + a.pout) - (b.pin + b.pout), pricey: (a, b) => (b.pin + b.pout) - (a.pin + a.pout), new: (a, b) => b.created - a.created };
  const ms = [...ui.models].sort(sorts[ui.modelSort]);
  const price = m => m.pin + m.pout === 0 ? 'free' : `$${fmt(m.pin)} in · $${fmt(m.pout)} out /M`;
  openSheet(`<h2>${({ liveModel: 'Model for set-by-set', bookModel: 'Model that writes the playbook' })[key] || 'Pick a model'}</h2><input data-filter=".pk" placeholder="Search ${ms.length} models" autocomplete="off">
  <div class="chips">${[['name', 'A–Z'], ['new', 'Newest'], ['cheap', 'Cheapest'], ['pricey', 'Priciest']].map(([v, l]) => `<button class="chip sm ${ui.modelSort === v ? 'on' : ''}" data-a="modelSort" data-v="${v}">${l}</button>`).join('')}</div>
  <div class="list scroll tall">${key !== 'model' ? `<button class="item ${S.ai[key] ? '' : 'sel'}" data-a="modelPick" data-id=""><div><b>Same as the coach</b><span class="muted small">${esc(S.ai.model)}</span></div>${S.ai[key] ? '' : '<span class="tag on">Current</span>'}</button>` : ''}${ms.map(m => `<button class="item pk ${m.id === S.ai[key] ? 'sel' : ''}" data-a="modelPick" data-id="${esc(m.id)}" data-s="${esc((m.name + ' ' + m.id).toLowerCase())}"><div><b>${esc(m.name)}</b><span class="muted small">${esc(m.id)}</span><span class="muted small">${price(m)} · ${Math.round(m.ctx / 1000)}k context</span></div>${m.id === S.ai[key] ? '<span class="tag on">Current</span>' : ''}</button>`).join('')}</div>`);
}

function keySheet() {
  openSheet(`<h2>Connect your coach</h2><p class="muted">Paste an OpenRouter API key. It's kept in this browser and sent only to openrouter.ai.</p>
  <label class="field"><span>API key</span><input type="password" autocomplete="off" data-bind="ai.key" value="${esc(S.ai.key)}" placeholder="sk-or-…"></label>
  ${nutritionKey() && nutritionKey() !== S.ai.key ? '<button class="btn wide" data-a="keyBorrow">Use the key from my Nutrition app</button>' : ''}<p class="muted small">Create one at openrouter.ai/keys. You choose the model afterwards.</p><button class="btn primary big" data-a="keySave">Save</button>`);
}

// Chat from before the last "new direction" stays on screen but is no longer sent to the coach.
const chatOld = m => !!S.ai.since && !(m.at >= S.ai.since);
const dirDivider = () => `<p class="dirline muted small">New direction from ${dateLabel(S.ai.since)}: the coach doesn't read the messages above</p>`;
async function sendChat(text) {
  text = (text || '').trim(); if (!text || ui.busy) return;
  closeSheet(); ui.tab = 'coach'; ui.view = null;
  if (!S.ai.key) { render(); keySheet(); return; }
  S.chat.push({ role: 'user', content: text, at: Date.now() }); ui.msg = ''; ui.busy = true; ui.stream = ''; render();
  try {
    const msgs = [{ role: 'system', content: systemPrompt(S.today) }, ...S.chat.filter(m => !m.err && !chatOld(m)).slice(-16).map(({ role, content }) => ({ role, content }))];
    const full = await chat(msgs, { onToken: t => { ui.stream = t; const el = $('#stream'); if (el) { el.innerHTML = renderParts(t, -1); window.scrollTo(0, document.body.scrollHeight); } } });
    S.chat.push({ role: 'assistant', content: full || '(The model sent back nothing. Try again or switch models.)', err: !full, at: Date.now() });
  } catch (e) { S.chat.push({ role: 'assistant', content: e.message, err: true, at: Date.now() }); }
  ui.busy = false; ui.stream = null; S.chat = S.chat.slice(-80); save(); render();
}

// ================= actions =================
const A = {
  tab(el) { ui.tab = el.dataset.t; ui.view = null; render(); },
  set(el) { const cur = getPath(el.dataset.path), v = el.dataset.val;
    if (el.dataset.path.endsWith('.measure') && cur !== v) {
      const affected = S.active?.exercises.filter(e => 'exInfo.' + e.exId + '.measure' === el.dataset.path && e.checkIn) || [];
      if (affected.length && !confirm('Changing this measure clears its ratings in this workout. Continue?')) return;
      affected.forEach(e => delete e.checkIn);
    }
    setPath(el.dataset.path, typeof cur === 'number' ? +v : v); save(); if ($('#sheet').classList.contains('on') && el.closest('#sheet')) { el.parentNode.querySelectorAll('.chip').forEach(c => c.classList.toggle('on', c === el)); } else render(); },
  toggle(el) { setPath(el.dataset.path, !getPath(el.dataset.path)); save(); render(); },
  step(el) { const p = el.dataset.path, lim = p.endsWith('sleep') ? [0, 14] : [15, 180]; setPath(p, Math.max(lim[0], Math.min(lim[1], (+getPath(p) || 0) + +el.dataset.d))); if (p.endsWith('sleep')) setSleep(dayKey(), S.today.sleep); save(); render(); },
  sore(el) { const c = checkin(), m = el.dataset.m; c.sore = c.sore.includes(m) ? c.sore.filter(x => x !== m) : [...c.sore, m]; save(); render(); },
  onboardDone() { if (+S.profile.bodyweight > 0) setBodyWeight(dayKey(), +S.profile.bodyweight); S.profile.onboarded = true; save(); render(); },
  unfold(el) { const k = el.dataset.k, open = el.classList.toggle('open'); ui.open ||= new Set(); if (open) { ui.open.add(k); el.classList.add('over'); } else { ui.open.delete(k); fitText(); } },
  liftOpen(el) { liftSheet(el.dataset.id); },
  closeSheet() { const v = ui.view === 'workout'; closeSheet(); if (v) render(); },
  resume() { ui.view = 'workout'; render(); keepAwake(); },
  minimize() { cancelListen(); ui.mg = null; ui.cm = null; document.body.classList.remove('lock'); ui.view = null; render(); },
  buildQuick() { S.draft = generateLocal(checkin()); save(); render(); $('#draft')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  async buildAI(el) {
    if (!S.ai.key) return keySheet();
    ui.building = true; render();
    try { S.draft = await generateAI(checkin(), !!el?.dataset?.force); }
    catch (e) { toast(e.message + ' Used the quick builder instead.', 5000); S.draft = generateLocal(checkin()); }
    ui.building = false; save(); render(); $('#draft')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  async dayCall() {
    if (!S.ai.key) return keySheet();
    ui.calling = true; render();
    try { checkin().call = await dayCall(checkin()); } catch (e) { toast(e.message, 5000); }
    ui.calling = false; save(); render();
  },
  callBuild() { const c = checkin(); if (SESSION_TYPES[c.call?.focus]) c.focus = c.call.focus; A.buildAI(); },
  callCardio() { const k = checkin().call.cardio; ui.cardio = { kind: k.kind, min: k.min, dist: '', incline: k.incline, speed: k.speed, hr: '', cal: '', date: dayKey(), from: `Coach's call: ${callRx(k)}${k.note ? '. ' + k.note : ''}. Change the numbers to what you actually did, then log.` }; cardioSheet(); },
  lastAte(el) { const f = checkin().food, v = el.dataset.h; if (v === 'fasted') { f.fasted = !f.fasted; delete f.lastAteAt; } else { f.fasted = false; f.lastAteAt = Date.now() - +v * 36e5; } syncFood(); save(); render(); },
  musEdit(el) { musPop(el.dataset.id); },
  musMain(el) { const m = $('#pop')._m; m.primary = el.dataset.m; m.secondary = m.secondary.filter(k => k !== m.primary); musPop(m.id, m); },
  musAlso(el) { const m = $('#pop')._m, k = el.dataset.m; m.secondary = m.secondary.includes(k) ? m.secondary.filter(x => x !== k) : [...m.secondary, k]; musPop(m.id, m); },
  musSave() { const m = $('#pop')._m; setMuscles(m.id, m); save(); A.musClose(); musRefresh(m.id); if (!$('#sheet').classList.contains('on')) render(); toast('Saved. Used everywhere from now on.', 2000); },
  musReset() { const m = $('#pop')._m; setMuscles(m.id, null); save(); A.musClose(); musRefresh(m.id); if (!$('#sheet').classList.contains('on')) render(); },
  musClose() { const el = $('#pop'); if (el) { el.classList.remove('on'); el.innerHTML = ''; } },
  callDrop() { delete checkin().call; save(); render(); },
  equipSheet,
  async healthSync() { await healthSync(true); },
  healthOff() { S.health = { on: false, at: 0, note: '' }; save(); render(); },
  async bookWrite() {
    if (!S.ai.key) return keySheet();
    if (S.ai.playbook.trim() && !confirm('Replace the current playbook with a revised one? Your own edits are given to the model to keep.')) return;
    ui.booking = true; render();
    try { S.ai.playbook = await writePlaybook(); S.ai.playbookAt = Date.now(); toast('Playbook written. Read it and fix anything wrong.', 4000); } catch (e) { toast(e.message, 5000); }
    ui.booking = false; save(); if (ui.tab === 'you' && !ui.view) render();
  },
  spendReset() { S.ai.spend = {}; save(); render(); },
  exAvoid(el) { const ei = +el.dataset.ei, id = S.active.exercises[ei].exId; S.exInfo[id] = { ...S.exInfo[id], avoid: true }; S.active.exercises.splice(ei, 1); save(); closeSheet(); render(); toast('Ruled out. Undo it under You.'); },
  exSides(el) { const ei = +el.dataset.ei, i = S.exInfo[S.active.exercises[ei].exId]; i.sides = !i.sides; save(); exMenuSheet(ei); },
  backupLater() { S.backupSnooze = Date.now(); save(); render(); },
  exAllow(el) { if (S.exInfo[el.dataset.id]) S.exInfo[el.dataset.id].avoid = false; save(); render(); },
  equipDone() { for (const [id, i] of Object.entries(S.equipInfo)) if (!(+i.max > 0) && !(i.note || '').trim()) delete S.equipInfo[id]; save(); closeSheet(); render(); },
  mantraGo(el) { ensureAudio(); listenFor(+el.dataset.ei, +el.dataset.si); },
  felt(el) { const s = S.active?.exercises[el.dataset.ei]?.sets[el.dataset.si]; if (!s) return; s.felt = s.felt === el.dataset.v ? null : el.dataset.v; save(); paintMantra(+el.dataset.ei); },
  cfelt(el) { const c = tmc() || S.active?.warmup?.tm, t = c?.tones?.at(-1); if (!t) return; t.felt = t.felt === el.dataset.v ? null : el.dataset.v; save(); if (S.active?.warmup?.tm === c) paintWu(); else render(); },
  mantraCancel() { cancelListen(); ui.mg = null; S.active?.exercises.forEach((e, i) => paintMantra(i)); paintFrame(); },
  async mantraImgDel(el) { await removePhoto(el.dataset.id); render(); },
  mantraSkip(el) { cancelListen(); document.body.classList.remove('lock'); const e = S.active.exercises[el.dataset.ei], s = e.sets[el.dataset.si]; s.line = mantraFor(e, s); s.said = 'skipped'; ui.mg = null; save(); render(); },
  liveAsk(el) { const e = S.active.exercises[el.dataset.ei], si = e.sets.map(s => s.done).lastIndexOf(true); if (si >= 0 && !e.live?.loading) askLive(e, si); },
  liveDismiss(el) { const e = S.active.exercises[el.dataset.ei]; delete e.live; save(); paintLive(e); },
  liveApply(el) {
    const w = S.active, ei = +el.dataset.ei, e = w.exercises[ei], l = e.live; if (!l) return;
    const put = (x, t, s) => { if (!isPractice(t) && x.w) { s.w = fmt(Math.min(x.w, loadCap(exById(t.exId)))); } if (!isPractice(t) && x.r) { s.t = x.r; s.r = ''; delete s.rl; delete s.rr; } if (x.mantra && !s.said) s.mantra = x.mantra; };
    // A lift as a whole: its rest, how many sets it has (sets already done or said stay), one line for every set left.
    const whole = (x, t) => {
      if (x.rest) t.restSec = x.rest;
      if (x.count) {
        const keep = t.sets.filter(q => q.done || q.said).length, n = Math.max(keep, 1, x.count);
        while (t.sets.length > n && !t.sets.at(-1).done && !t.sets.at(-1).said) t.sets.pop();
        while (t.sets.length < n) { const z = t.sets.at(-1) || {}; t.sets.push({ w: z.w ?? '', r: '', ...(z.t ? { t: z.t } : {}), ...(z.mantra && !S.mantra.unique ? { mantra: z.mantra } : {}), rir: null, done: false }); } // an added set carries the newest line, not the lift's old one
      }
      if (x.mantra && !(S.mantra.on && S.mantra.unique)) { t.mantra = x.mantra; t.sets.filter(q => !q.done && !q.said).forEach(q => { q.mantra = x.mantra; }); }
    };
    if (l.lift) whole(l.lift, e);
    for (const x of l.sets) { const s = e.sets[x.set - 1]; if (s && !s.done) put(x, e, s); }
    for (const x of l.later) {
      const ti = w.exercises.findIndex((q, i) => i !== ei && norm(q.name) === norm(x.name)), t = w.exercises[ti]; if (!t) continue;
      if (x.count === 0) { if (!t.sets.some(q => q.done || q.said)) { w.exercises.splice(ti, 1); ui.nsi = {}; } continue; }
      whole(x, t); t.sets.filter(s => !s.done).forEach(s => put({ ...x, mantra: null }, t, s));
    }
    l.applied = true; (e.coached = e.coached || []).push({ si: l.si, say: String(l.say).slice(0, 600), ...(l.note ? { note: l.note.text, scope: l.note.scope } : {}) }); save(); render();
  },
  noteSet(el) { (ui.nsi ||= {})[el.dataset.ei] = +el.dataset.si; render(); setTimeout(() => $(`textarea[data-bind="active.exercises.${el.dataset.ei}.sets.${el.dataset.si}.note"]`)?.focus(), 50); },
  noteSend(el) {
    const e = S.active.exercises[el.dataset.ei], si = +el.dataset.si, text = (e.sets[si]?.note || '').trim();
    if (!text) { toast('Write the note first.'); $(`textarea[data-bind="active.exercises.${el.dataset.ei}.sets.${si}.note"]`)?.focus(); return; }
    if (e.live?.loading) return;
    save(); askLive(e, si, { text, scope: el.dataset.scope });
  },
  async eyeTest() {
    const words = { on: 'On the screen', away: 'Looking away', closed: 'Eyes closed', gone: "Can't see your face" };
    openSheet(`<div class="eyebrow">Eye log</div><h2>Test it</h2><p class="muted small">Hold the phone where it sits during rest. Look at it, look across the room, close your eyes for a second, turn away. The words should follow you. Quick glances and blinks change the measured time but only sustained movements count as events.</p>
      <div class="eyelive"><b id="eyeState">Starting the camera…</b><span class="muted small num" id="eyeNum"></span></div><button class="btn wide" data-a="closeSheet">Done</button>`);
    eyeTestActive = true;
    const r = await gazeStart(x => {
      const a = $('#eyeState'); if (!a) return endEyeTest();
      a.textContent = x.error ? 'Tracking interrupted' : words[classify(x)];
      const n = $('#eyeNum'), cm = v => Math.round(v * 100);
      if (n) n.textContent = x.face ? `${x.hit?.length ? `gaze ${cm(Math.abs(x.hit[0]))} cm ${x.hit[0] < 0 ? 'left' : 'right'} of the camera, ${cm(Math.abs(x.hit[1]))} cm ${x.hit[1] < 0 ? 'below' : 'above'} it` : 'gaze not toward the phone'} · ${cm(x.dist || 0)} cm away · lids ${Math.round((x.blink?.[0] || 0) * 100)}/${Math.round((x.blink?.[1] || 0) * 100)}` : '';
    });
    if (!r.ok && r.reason !== 'cancelled') { const a = $('#eyeState'); if (a) a.textContent = GAZE_WHY[r.reason] || 'Eye log unavailable.'; }
  },
  startDraft() { const d = S.draft; if (startPlan(d)) { S.draft = null; save(); } },
  draftTpl() { S.templates.push(planToTpl(S.draft)); save(); render(); toast('Saved to templates'); },
  draftDrop() { S.draft = null; save(); render(); },
  emptyStart() { startWorkout({ title: 'Workout', exercises: [] }); },
  // templates
  tplOpen(el) { const t = S.templates.find(x => x.id === el.dataset.id); ui.plan = { ...tplToPlan(t), tplId: t.id }; planSheet(); },
  tplNew() { ui.tpl = { isNew: true, id: uid(), name: '', exercises: [] }; tplSheet(); },
  tplEdit(el) { ui.tpl = JSON.parse(JSON.stringify(S.templates.find(x => x.id === el.dataset.id))); tplSheet(); },
  tplRm(el) { ui.tpl.exercises.splice(+el.dataset.i, 1); tplSheet(); },
  tplSave() {
    const t = ui.tpl; if (!t.exercises.length) return toast('Add at least one exercise');
    t.name = t.name.trim() || 'Template'; delete t.isNew;
    for (const e of t.exercises) { e.sets = Math.max(1, Math.min(10, Math.floor(+e.sets || 3))); e.lines = e.lines.slice(0, e.sets); e.repRange = [Math.max(1, +e.repRange[0] || 8), Math.max(+e.repRange[0] || 8, +e.repRange[1] || 12)]; }
    const i = S.templates.findIndex(x => x.id === t.id); if (i >= 0) S.templates[i] = t; else S.templates.push(t);
    ui.tpl = null; save(); closeSheet(); render(); toast('Template saved');
  },
  tplDel(el) { if (!confirm('Delete this template?')) return; S.templates = S.templates.filter(x => x.id !== el.dataset.id); save(); closeSheet(); render(); },
  planStart() { startPlan(ui.plan); },
  planTpl() { S.templates.push(planToTpl(ui.plan)); save(); closeSheet(); render(); toast('Saved to templates'); },
  coachPlan(el) { try { ui.plan = planToWorkout(splitWorkoutBlocks(S.chat[+el.dataset.mi].content)[+el.dataset.pi].plan); save(); planSheet(); } catch (e) { toast(e.message); } },
  // picker
  pickOpen(el) { ui.pick = { mode: el.dataset.mode, ei: +el.dataset.ei, all: false }; pickSheet(); },
  pickAll(el) { ui.pick.all = !!el.dataset.v; pickSheet(); },
  pick(el) { applyPick(el.dataset.id); },
  pickCreate() { const name = $('#cxName').value.trim(); if (!name) return toast('Give it a name'); if (findExercise(name)) return toast('Already listed. Select it above.');
    const ex = addCustomExercise({ name, primary: $('#cxMuscle').value }); save(); applyPick(ex.id); },
  // active workout
  rir(el) { const s = S.active.exercises[el.dataset.ei].sets[el.dataset.si], cyc = [null, 3, 2, 1, 0, 4]; s.rir = cyc[(cyc.indexOf(s.rir) + 1) % cyc.length]; el.textContent = s.rir == null ? '–' : s.rir; saveSoon(); },
  done(el) {
    ensureAudio();
    const w = S.active, ex = w.exercises[el.dataset.ei], si = +el.dataset.si, s = ex.sets[si];
    if (s.done) { if (ex.checkIn) delete ex.checkIn.after; s.done = false; save(); return render(); }
    if (lineIssues().has(s)) return lineSheet();
    if (needsMantra(ex, s)) { const ei = +el.dataset.ei; if (!(ui.mg?.ei === ei && ui.mg.si === si && /opening|listening|checking/.test(ui.mg.phase))) { toast('Say your mantra first.', 1800); const cur = ex.sets.findIndex(x => !x.done); listenFor(ei, cur === si ? si : cur); } return; }
    if (isPractice(ex)) { s.r = '1'; s.w = ''; }
    const lp = lastPerf(ex.exId), pv = lp?.sets[si];
    if (!(+s.r > 0)) { if (+s.t > 0) s.r = String(s.t); else if (pv) s.r = String(pv.r); else { toast('Enter your reps first'); el.parentNode.querySelectorAll('input')[1]?.focus(); return; } }
    if (s.w === '' && pv && +pv.w > 0) s.w = fmt(pv.w);
    const best = bestE1rm(ex.exId), mine = e1rm(s.w, s.r), sess = Math.max(0, ...ex.sets.filter(x => x.done).map(x => e1rm(x.w, x.r)));
    s.done = true; if (echo?.s === s) stopEcho(); if (ui.nsi) delete ui.nsi[el.dataset.ei];
    haptic('set'); ui.pop = { ei: +el.dataset.ei, si, at: Date.now() }; // the tick pops on the re-render below
    const nx = ex.sets[si + 1]; if (nx && !nx.done && nx.w === '') nx.w = s.w;
    if (best > 0 && mine > best + 0.01 && mine > sess) toast(`PR. Estimated 1RM ${Math.round(mine)} ${U()} on ${ex.name}.`, 3500);
    if (wuRunning(w.warmup)) wuEnd(w.warmup);
    // Moving to another lift: plates off and on, walking over, its ramp sets. That time is added before the rest.
    const nextEx = ex.sets.some(x => !x.done) ? null : w.exercises.find(e => e !== ex && e.sets.some(x => !x.done));
    const change = nextEx ? changeover(ex, nextEx, e => barOf(e).w) : 0, now = Date.now();
    w.timer = nextEx || ex.sets.some(x => !x.done) ? { end: now + (change + ex.restSec) * 1000, total: change + ex.restSec, ...(change ? { change, chEnd: now + change * 1000 } : {}) } : null;
    save(); render();
    if (S.ai.live === 'auto' && offTarget(ex, s) && !ex.live?.loading) askLive(ex, si);
  },
  postTag(el) { const t = ui.post.post.tags, v = el.dataset.v, i = t.indexOf(v); i >= 0 ? t.splice(i, 1) : t.push(v); el.classList.toggle('on', i < 0); save(); },
  barSet(el) { const e = S.active.exercises[el.dataset.ei]; e.bar = el.dataset.v; S.barPref[e.exId] = e.bar; save(); render(); },
  addSet(el) { const ex = S.active.exercises[el.dataset.ei], l = ex.sets[ex.sets.length - 1]; if (ex.checkIn) delete ex.checkIn.after; ex.sets.push({ w: l ? l.w : '', r: '', rir: null, done: false }); save(); render(); },
  delSet(el) { const sets = S.active.exercises[el.dataset.ei].sets;
    if (sets.length <= 1 || sets.at(-1).done || sets.at(-1).said) return toast('Keep logged sets. Undo completion first.');
    sets.pop(); save(); render(); },
  ratePractice(el) {
    const {ei, phase, n} = el.dataset, e = S.active?.exercises[ei];
    if (!e || !isPractice(e) || !rating(+n)) return;
    if (phase === 'before' ? e.sets.some(s => s.done) : phase !== 'after' || !e.sets.every(s => s.done)) return;
    const metric = e.checkIn?.metric || S.exInfo[e.exId]?.measure;
    if (!measures.includes(metric)) return;
    const c = e.checkIn ||= {metric};
    if (c[phase] === +n) delete c[phase]; else c[phase] = +n;
    if (!rating(c.before) && !rating(c.after)) delete e.checkIn;
    save(); render();
  },
  lines: lineSheet,
  linesDone() { save(); if (lineIssues().size) { lineSheet(); toast('Check the marked lines'); } else { closeSheet(); render(); } },
  exMenu(el) { exMenuSheet(+el.dataset.ei); },
  exMove(el) { const a = S.active.exercises, i = +el.dataset.ei, j = i + +el.dataset.d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; save(); closeSheet(); render(); },
  exRemove(el) { S.active.exercises.splice(+el.dataset.ei, 1); save(); closeSheet(); render(); },
  timerAdj(el) { const t = S.active?.timer; if (!t) return; t.end += +el.dataset.d * 1000; t.total = Math.max(t.total, (t.end - Date.now()) / 1000); save(); tick(); },
  // The first line is due at once, as in timed cardio; then one every cardioGap seconds.
  wuStart() { ensureAudio(); const k = S.active.warmup; k.start = Date.now(); k.end = k.start + k.min * 60000; k.tm = { id: uid(), said: 0, skipped: 0, next: k.start, lines: k.mantras || [] }; save(); render(); allowAlerts(); },
  wuDone() { wuEnd(S.active.warmup); render(); },
  wuSkip() { wuEnd(S.active.warmup, 'skip'); render(); },
  timerSkip() { ensureAudio(); if (S.active) { S.active.timer = null; save(); tick(); autoListen(); } },
  cancelWorkout() { if (!confirm('Discard this workout? Nothing from it will be saved.')) return; if (ui.cm) { cancelListen(); ui.cm = null; } S.active = null; ui.view = null; save(); render(); },
  finish() {
    const w = S.active, undone = w.exercises.reduce((a, e) => a + e.sets.filter(s => !s.done).length, 0);
    const exs = w.exercises.map(e => ({ exId: e.exId, ...(e.checkIn ? {checkIn:e.checkIn} : {}), name: e.name, repRange: e.repRange, rir: e.rir, restSec: e.restSec, note: e.note, comment: (e.comment || '').trim(), plan: e.plan, ...(e.ramp ? { ramp: e.ramp } : {}), ...(e.coached?.length ? { coached: e.coached } : {}), sets: e.sets.filter(s => s.done && +s.r > 0).map(s => ({ ...s, line: s.said ? s.line || s.tone?.line || mantraFor(e, s) : '' })).map(({ w, r, rir, rl, rr, said, line, tone, felt, tries, gaze, note }) => ({ w, r, rir, done: true, ...(+rl > 0 && +rr > 0 ? { rl: +rl, rr: +rr } : {}), ...(said ? { mantra: said === 'skipped' ? 'skipped' : 'said', said, line } : {}), ...(tone ? { tone } : {}), ...(felt ? { felt } : {}), ...(tries > 1 ? { tries } : {}), ...(gaze ? { gaze } : {}), ...((note || '').trim() ? { note: note.trim() } : {}) })) })).filter(e => e.sets.length);
    if (!exs.length) { if (confirm('Nothing logged. Discard this workout?')) { S.active = null; ui.view = null; save(); render(); } return; }
    if (undone && !confirm(`${undone} set${undone > 1 ? 's' : ''} not checked off. Finish anyway?`)) return;
    const prs = exs.map(e => { const from = bestE1rm(e.exId), to = Math.max(...e.sets.map(s => e1rm(s.w, s.r))); return from > 0 && to > from + 0.01 ? { name: e.name, from: Math.round(from), to: Math.round(to) } : null; }).filter(Boolean);
    if (ui.cm) { cancelListen(); ui.cm = null; }
    const fin = { id: w.id, title: (w.title || 'Workout').trim(), source: w.source, rationale: w.rationale, start: w.start, end: Date.now(), checkin: w.checkin, planned: w.planned, ...(w.warmup ? { warmup: wuLog(w.warmup) } : {}), exercises: exs };
    addWorkout(fin); S.active = null; ui.view = null; ui.tab = 'today'; wake?.release?.(); save(); render(); summarySheet(fin, prs);
  },
  // walks
  cardioStart() { startCardio(null); },
  cardioNext() { startCardio(S.nextCardio); },
  cardioNextDrop() { S.nextCardio = null; save(); render(); },
  callStart() { startCardio(checkin().call.cardio); },
  cardioResume() { const c = S.activeCardio; if (c.end) return A.cardioFinish(); ensureAudio(); ui.view = 'cardio'; render(); keepAwake(); },
  cardioBack() { cancelListen(); ui.cm = null; ui.view = null; render(); },
  cardioNow() { ensureAudio(); promptCardio(); },
  cardioAgain() { ensureAudio(); if (ui.cm && tmc()) cardioAttempt(tmc().id); },
  cardioSkip() { cancelListen(); const c = tmc(); ui.cm = null; if (c) { c.skipped++; mantraDone(c); save(); } paintCframe(); if (c) tmRepaint(c); },
  cardioDiscard() { if (!confirm('Discard this session? Nothing from it will be saved.')) return; cancelListen(); stopEcho(); cardioAlerts([]); ui.cm = null; S.activeCardio = null; ui.view = null; save(); render(); },
  cardioFinish() {
    const c = S.activeCardio; cancelListen(); stopEcho(); cardioAlerts([]); ui.cm = null; c.end = c.end || Date.now(); c.done = progress(c); save();
    const min = Math.round((c.end - c.start) / 6000) / 10;
    ui.cardio = { kind: c.kind, min, dist: '', incline: c.plan?.segs ? '' : c.plan?.incline || (c.kind === 'walk' ? 10 : ''), speed: c.plan?.segs ? '' : c.plan?.speed || '', hr: '', cal: '', date: dayKey(), live: c.id,
      from: `Timed: ${clock((c.end - c.start) / 1000)}${c.plan?.segs ? `, ${c.done.segs} of ${c.plan.segs.length} segments${hardList(c).length ? `, ${c.done.hard} of ${hardList(c).length} hard intervals` : ''}` : ''}${c.said || c.skipped ? `, mantra said ${c.said}×${c.skipped ? `, skipped ${c.skipped}` : ''}` : ''}. Add distance, incline and speed from the machine, then log it.` };
    ui.view = null; render(); cardioSheet();
  },
  walkSheet() { ui.cardio = { kind: 'walk', min: 30, dist: '', incline: 10, speed: 3, hr: '', cal: '', date: dayKey(), from: '' }; cardioSheet(); },
  walkSave() {
    const c = ui.cardio, min = +c.min; if (!(min > 0)) return toast('How many minutes?');
    const lv = c.live && S.activeCardio?.id === c.live ? S.activeCardio : null;
    const end = lv ? lv.end : c.date && c.date !== dayKey() ? new Date(c.date + 'T12:00').getTime() : Date.now();
    const had = new Set(S.workouts);
    addWorkout({ id: uid(), title: c.kind === 'run' ? 'Run' : c.kind === 'row' ? 'Row' : c.kind === 'walk' ? 'Incline walk' : 'Cardio', source: 'cardio', start: lv ? lv.start : end - min * 6e4, end, exercises: [], cardio: { ...(lv && (lv.said || lv.skipped) ? { mantra: { said: lv.said, skipped: lv.skipped, ...(lv.tones?.length ? { tones: lv.tones } : {}) } } : {}), ...(lv?.plan ? { plan: { kind: lv.kind, name: lv.plan.name || '', min: lv.plan.min, rx: lv.plan.segs ? segRx(lv.plan.segs) : cRx({ ...lv.plan, min: 0 }), segs: lv.plan.segs?.length || 1, hard: hardList(lv).length }, done: lv.done || progress(lv) } : {}), kind: c.kind, min, dist: +c.dist || 0, incline: +c.incline || 0, speed: +c.speed || 0, hr: +c.hr || 0, cal: +c.cal || 0 } });
    if (lv) S.activeCardio = null;
    save(); closeSheet(); render(); cardioSummary2(S.workouts.find(x => !had.has(x)));
  },
  // history
  histOpen(el) { historySheet(el.dataset.id); },
  histDel(el) { if (!confirm('Delete this session?')) return; S.workouts = S.workouts.filter(w => w.id !== el.dataset.id); save(); closeSheet(); render(); },
  histRepeat(el) { const w = S.workouts.find(x => x.id === el.dataset.id); startWorkout({ ...tplToPlan(planToTpl(w, true)), source: 'repeat' }); },
  histTpl(el) { const w = S.workouts.find(x => x.id === el.dataset.id); S.templates.push(planToTpl(w, true)); save(); closeSheet(); toast('Saved to templates'); },
  // progress
  logWeight() { const v = +$('#bwIn').value; if (!(v > 0)) return toast('Enter a weight'); setBodyWeight(dayKey(), v); save(); render(); toast('Weight logged'); },
  logSleep() { const v = +$('#slIn').value; if (!(v > 0 && v < 20)) return toast('Enter hours slept'); setSleep(dayKey(), v); checkin().sleep = v; save(); render(); toast('Sleep logged'); },
  // coach
  ask(el) { sendChat(el.dataset.q); },
  send() { sendChat(ui.msg); },
  dirOpen() { dirSheet(); },
  dirStart() { S.ai.since = Date.now(); save(); dirSheet(); render(); toast('New direction from today. Clear any old notes below.', 3500); },
  dirUndo() { if (!confirm('Let the coach read the words from before again?')) return; S.ai.since = 0; save(); dirSheet(); render(); },
  dirClearBook() { if (!confirm('Clear the playbook?')) return; S.ai.playbook = ''; S.ai.playbookAt = 0; save(); dirSheet(); },
  dirClearNote(el) { const x = S.exInfo[el.dataset.id]; if (x) x.note = ''; save(); dirSheet(); },
  dirFind() { ui.dirHits = dirFind(ui.dirQ || ''); dirSheet(); },
  dirClearActive() { for (const e of S.active?.exercises || []) { delete e.mantra; e.sets.forEach(q => { if (!q.said) delete q.mantra; }); } save(); dirSheet(); render(); toast('Cleared. The sets left use your default mantra until the coach writes new lines.', 3500); },
  dirClearTpl(el) { const x = S.templates.find(t => t.id === el.dataset.id); if (x) x.exercises.forEach(e => { delete e.mantra; delete e.lines; }); save(); dirSheet(); },
  dirDropCardio() { S.nextCardio = null; save(); dirSheet(); render(); },
  dirDropDraft() { S.draft = null; save(); dirSheet(); render(); },
  dirDone() { for (const e of S.customExercises) if (!e.name.trim()) e.name = e.id.replace(/^c-/, '').replace(/-/g, ' '); exercisesChanged(); save(); closeSheet(); render(); },
  chatClear() { if (confirm('Clear the conversation?')) { S.chat = []; save(); render(); } },
  modelSheet, keySheet,
  keyBorrow() { S.ai.key = nutritionKey(); save(); closeSheet(); render(); toast('Coach connected with your Nutrition key'); },
  keySave() { S.ai.key = S.ai.key.trim(); save(); closeSheet(); render(); toast(S.ai.key ? 'Coach connected' : 'No key saved'); },
  modelSort(el) { ui.modelSort = el.dataset.v; modelSheet(); },
  modelPick(el) { const k = ui.modelFor || 'model'; S.ai[k] = el.dataset.id; save(); closeSheet(); render(); toast(({ liveModel: 'Set-by-set runs on ', bookModel: 'Playbook is written by ' }[k] || 'Coach is now ') + (el.dataset.id.split('/').pop() || 'the coach model')); },
  // data
  async exportData() { S.lastBackup = Date.now(); save(); if (ui.tab === 'today') render();
    if (isNative) { try { await shareFile(`hyper-backup-${dayKey()}.json`, JSON.stringify(exportState())); } catch (e) { if (!/cancel/i.test(e.message || '')) toast(e.message || 'Could not share the backup', 5000); } return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(exportState())], { type: 'application/json' })); a.download = `hyper-backup-${dayKey()}.json`; a.click(); },
  resetAll() { if (confirm('Erase every workout, metric and setting on this device?') && confirm('Really? This cannot be undone.')) { replaceState(null); ui.tab = 'today'; ui.view = null; render(); } },
};

function applyPick(id) {
  const k = ui.pick, ex = exById(id);
  const range = ex.kind === 'c' ? [6, 10] : [10, 15], rest = ex.kind === 'c' ? 150 : 75;
  if (k.mode === 'tpl') { ui.tpl.exercises.push({ exId: id, sets: 3, repRange: range, restSec: rest }); return tplSheet(); }
  if (k.mode === 'swap') { const old = S.active.exercises[k.ei];
    if (old.sets.some(q => q.done || q.said)) return toast('Already logged. Add a new exercise instead.'); S.active.exercises[k.ei] = makeExercise(id, old.sets.length, old.repRange, old.rir, old.restSec); if (old.mantra) S.active.exercises[k.ei].mantra = old.mantra;
    old.sets.forEach((q,i) => { if (q.mantra) S.active.exercises[k.ei].sets[i].mantra = q.mantra; }); }
  else S.active.exercises.push(makeExercise(id, 3, range, 2, rest));
  save(); closeSheet(); render();
}

function showPlates(el) {
  const m = /^active\.exercises\.(\d+)\.sets\.\d+\.w$/.exec(el.dataset.bind || ''), ei = m ? m[1] : el.classList.contains('ezw') ? el.dataset.ei : null;
  const box = ei != null && $(`#pl${ei} .pvis`); if (!box) return;
  box.innerHTML = plateVis(S.active.exercises[ei], m ? el.value : undefined);
}

async function readFile(el) {
  const f = el.files[0]; if (!f) return;
  if (el.dataset.file === 'mantraImg') { const fs = [...el.files]; el.value = ''; ui.adding = fs.length; render(); const n = await addPhotos(fs); ui.adding = 0; render(); return toast(n ? `Added ${n} picture${n > 1 ? 's' : ''}` : 'Could not read those pictures', 3000); }
  if (el.dataset.file === 'cardio') { el.value = ''; return readCardio(f); } const text = await f.text(); el.value = '';
  try {
    if (el.dataset.file === 'strong') { const n = importStrong(text); toast(n ? `Imported ${n} sessions from Strong` : 'Nothing new in that file'); }
    else if (el.dataset.file === 'nutrition') { const n = importNutritionBackup(text); toast(`Linked ${n} days of nutrition`); }
    else if (el.dataset.file === 'withings') { const r = importWithings(text); toast(`Imported ${r.n} ${r.kind === 'weight' ? 'weigh-ins' : 'nights of sleep'}`); }
    else { const j = JSON.parse(text); if (!j.profile || !Array.isArray(j.workouts)) throw new Error('Not a Hyper backup.'); if (!confirm('Replace everything on this device with this backup?')) return; const key = S.ai.key; replaceState(j); S.ai.key = key; }
    save(); render();
  } catch (e) { toast(e.message, 5000); }
}

// ================= events =================
document.addEventListener('click', e => {
  const el = e.target.closest('[data-a]'); if (!el || el.disabled) return;
  const fn = A[el.dataset.a]; if (fn) { e.preventDefault(); fn(el); }
});
document.addEventListener('input', e => {
  const el = e.target;
  if (el.dataset.filter) { const q = el.value.toLowerCase().trim(); el.closest('.panel').querySelectorAll(el.dataset.filter).forEach(r => { r.hidden = !!q && !r.dataset.s.includes(q); }); el.closest('.panel').querySelectorAll('.pk-h').forEach(h => { h.hidden = !!q; }); return; }
  if (!el.dataset.bind) return;
  if (el.matches('.snote textarea')) { grow(el); const r = el.parentNode.querySelector('.nrow'); if (r) r.hidden = !el.value.trim() && !r.dataset.cur; }
  setPath(el.dataset.bind, el.dataset.num ? (el.value === '' ? '' : +el.value) : el.value);
  const lr = /^(active\.exercises\.\d+\.sets\.\d+)\.r[lr]$/.exec(el.dataset.bind); // per-side reps: the weaker side is the set's count
  if (el.dataset.bind.startsWith('today.food.')) syncFood();
  if (lr) { const s = getPath(lr[1]), v = [+s.rl, +s.rr].filter(x => x > 0); s.r = v.length ? String(Math.min(...v)) : ''; }
  saveSoon();
  showPlates(el);
  if (el.dataset.render === '1') render();
  if (el.id === 'msg') { el.style.height = 'auto'; el.style.height = Math.min(140, el.scrollHeight) + 'px'; }
});
document.addEventListener('change', e => { if (e.target.dataset.file) readFile(e.target); else if (e.target.dataset.render === 'blur') { save(); render(); } });
document.addEventListener('keydown', e => {
  if (e.target.id === 'msg' && e.key === 'Enter' && !e.shiftKey && matchMedia('(pointer:fine)').matches) { e.preventDefault(); sendChat(ui.msg); }
  if (e.key === 'Enter' && e.target.matches?.('.set input')) e.target.blur();
});
document.addEventListener('focusin', e => { if (e.target.matches?.('.set input')) { e.target.select(); showPlates(e.target); } });
// Leaving the app: let go of the mic at once (iOS interrupts a capture left open in the background, and the next one
// could come back dead) and reset the audio route before the next listen.
function micAway() { markAway(); if (ui.mg && /opening|listening/.test(ui.mg.phase)) cancelListen(); }
document.addEventListener('visibilitychange', () => { if (document.visibilityState !== 'visible') { micAway(); stopEyes(); } cardioAway(document.visibilityState !== 'visible'); if (document.visibilityState === 'visible') { keepAwake(); tick(); if (syncNutrition() && ui.tab === 'today' && !ui.view && !$('#sheet').classList.contains('on')) render(); } else save(); });
window.addEventListener('pagehide', () => { stopEyes(); save(); });

for (const e of S.active?.exercises || []) if (e.live?.loading) delete e.live; // a call that died with the page
navigator.storage?.persist?.().catch(() => {}); // ask the browser not to evict the log
syncNutrition();
initCharts();
setInterval(tick, 500);
render();

// ================= Apple Health (iPhone app build) =================
async function healthSync(manual) {
  if (!isNative || ui.hsync) return;
  ui.hsync = true; if (manual) render();
  try {
    const first = !S.health.on;
    if (first) await healthConnect();
    const d = await healthPull(first ? 120 : 30), kg = U() === 'kg', today = dayKey();
    let nw = 0, ns = 0, nc = 0;
    for (const x of d.weights) { const v = Math.round((kg ? x.kg : x.kg * 2.2046226) * 10) / 10; if (!S.body.some(b => b.date === x.date && Math.abs(b.weight - v) < 0.05)) { setBodyWeight(x.date, v); nw++; } }
    for (const x of d.sleep) { if (!S.sleepLog.some(s => s.date === x.date && Math.abs(s.hours - x.hours) < 0.05)) { setSleep(x.date, x.hours); ns++; } if (x.date === today && S.today?.date === today) S.today.sleep = x.hours; }
    for (const c of d.cardio) { // skip anything already imported, or already logged by hand or from a screenshot around the same time
      if (S.workouts.some(w => w.id === c.id || (w.cardio && Math.abs(w.start - c.start) < 20 * 6e4))) continue;
      addWorkout({ id: c.id, title: c.title, source: 'health', start: c.start, end: c.end, exercises: [], cardio: c.cardio }); nc++;
    }
    const seen = new Map(S.vitals.map(v => [v.date, v])); for (const v of d.vitals) seen.set(v.date, v);
    S.vitals = [...seen.values()].sort((a, b) => a.date < b.date ? -1 : 1).slice(-90);
    const got = d.weights.length + d.sleep.length + d.cardio.length + d.vitals.length;
    S.health = { on: true, at: Date.now(), note: got ? `${nw} new weigh-in${nw === 1 ? '' : 's'}, ${ns} night${ns === 1 ? '' : 's'}, ${nc} cardio session${nc === 1 ? '' : 's'}` : 'Health returned nothing; check that Hyper is allowed to read' };
    if (manual) toast(got ? `Apple Health: ${S.health.note}` : 'Apple Health returned nothing. Check the permissions.', 4500);
  } catch (e) { if (manual) toast(e.message || 'Apple Health sync failed', 5000); }
  ui.hsync = false; save();
  if (manual || (!ui.view && idle())) render();
}
const autoHealth = () => { if (isNative && S.health.on && Date.now() - S.health.at > 30 * 6e4) healthSync(false); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') autoHealth(); });
setTimeout(autoHealth, 1500);

// ================= self-update =================
// A home-screen web app is rarely relaunched: iOS just resumes the page it already has in memory, so a new
// release never loads by itself. Each time the app comes to the foreground, ask for a newer service worker;
// when one takes over, reload at the first moment that cannot interrupt anything.
let stale = false;
const idle = () => !ui.cm && !ui.mg && !ui.busy && !ui.building && !ui.calling && !ui.booking && !ui.reading && !$('#sheet').classList.contains('on') && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') && !S.active?.exercises.some(e => e.live?.loading);
function maybeReload() { if (stale && idle()) { stale = false; save(); location.reload(); } }
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  const sw = navigator.serviceWorker; let controlled = !!sw.controller;
  sw.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 30 * 60e3);
  }).catch(() => {});
  sw.addEventListener('controllerchange', () => { if (!controlled) { controlled = true; return; } stale = true; maybeReload(); });
  setInterval(maybeReload, 2000);
}
const readVer = () => window.caches?.keys().then(ks => { const v = (ks.find(k => k.startsWith('hyper-v')) || '').replace('hyper-v', ''); if (v && v !== ui.ver) { ui.ver = v; if (ui.tab === 'you' && !ui.view && idle()) render(); } }).catch(() => {});
readVer(); navigator.serviceWorker?.ready.then(() => setTimeout(readVer, 300)).catch(() => {});
