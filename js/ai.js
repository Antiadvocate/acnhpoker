// OpenRouter: model list, streaming chat, and the coach's view of your data.
import { MUSCLES, MUSCLE_NAME, EQUIPMENT, guessMuscle, guessLoad } from './data.js';
import { S, DAY, dayKey, fmt, allExercises, isAvailable, exById, findExercise, addCustomExercise, doneSets, lifts, workoutStats, muscleVolume, targets, exerciseSeries, trainedExercises, latestWeight, capacity, lastPerf, loadCap, plateStock, maxBarLoad, sideGaps } from './store.js';
import { makeExercise, estMinutes, needMap, increment, trainingFlags } from './engine.js';
import { nutritionView } from './nutrition.js';

const API = 'https://openrouter.ai/api/v1';
const headers = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${S.ai.key}`, 'X-Title': 'Hyper' });

let modelCache = null;
export async function listModels() {
  if (modelCache) return modelCache;
  const r = await fetch(`${API}/models`);
  if (!r.ok) throw new Error(`Couldn't load models (${r.status})`);
  const data = (await r.json()).data || [];
  modelCache = data
    .filter(m => (m.architecture?.output_modalities || ['text']).includes('text') && !/:batch$/.test(m.id))
    .map(m => ({ id: m.id, name: m.name || m.id, ctx: m.context_length || 0, created: m.created || 0, pin: +m.pricing?.prompt * 1e6 || 0, pout: +m.pricing?.completion * 1e6 || 0, img: (m.architecture?.input_modalities || []).includes('image') }));
  return modelCache;
}

// What each kind of call has cost, from OpenRouter's own accounting.
export function spent(kind, usage) {
  if (!usage || !(+usage.cost >= 0)) return;
  const s = S.ai.spend[kind] = S.ai.spend[kind] || { usd: 0, n: 0 };
  s.usd += +usage.cost; s.n++; s.last = +usage.cost;
}

const mustThink = new Set(); // models that refuse to run with reasoning switched off
export async function chat(messages, { onToken, json = false, signal, model, kind = 'chat', quick = false } = {}) {
  if (!S.ai.key) throw new Error('Add your OpenRouter API key in You → Coach.');
  const body = { model: model || S.ai.model, messages, stream: !!onToken, usage: { include: true } };
  if (json) body.response_format = { type: 'json_object' };
  // quick: between-sets calls. Extended thinking made these 10-50 s on real models for no better answer,
  // so switch it off, or down to low for models that cannot switch it off.
  if (quick) body.reasoning = { effort: mustThink.has(body.model) ? 'low' : 'none' };
  const post = () => fetch(`${API}/chat/completions`, { method: 'POST', headers: headers(), body: JSON.stringify(body), signal });
  let r = await post();
  if (!r.ok && r.status === 400 && body.reasoning?.effort === 'none') { mustThink.add(body.model); body.reasoning.effort = 'low'; r = await post(); }
  if (!r.ok && r.status === 400 && body.reasoning) { delete body.reasoning; r = await post(); }
  if (!r.ok && json && r.status === 400) { delete body.response_format; r = await post(); } // model without JSON mode: retry plain
  if (!r.ok) {
    let msg = `OpenRouter error ${r.status}`;
    try { msg = (await r.json()).error?.message || msg; } catch { /* keep default */ }
    if (r.status === 401) msg = 'OpenRouter rejected the API key.';
    if (r.status === 402) msg = 'OpenRouter: out of credits for this model.';
    throw new Error(msg);
  }
  if (!onToken) {
    const j = await r.json();
    if (j.error) throw new Error(j.error.message || 'OpenRouter error');
    spent(kind, j.usage);
    return j.choices?.[0]?.message?.content || '';
  }
  const reader = r.body.getReader(), dec = new TextDecoder();
  let buf = '', full = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n'); buf = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const d = line.slice(5).trim();
      if (!d || d === '[DONE]') continue;
      try {
        const j = JSON.parse(d);
        if (j.error) throw new Error(j.error.message || 'OpenRouter error');
        if (j.usage) spent(kind, j.usage);
        const t = j.choices?.[0]?.delta?.content;
        if (t) { full += t; onToken(full); }
      } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
    }
  }
  return full;
}

// ---------- context ----------
const sides = s => +s.rl > 0 || +s.rr > 0 ? `(L${s.rl || '?'}/R${s.rr || '?'})` : '';
const setsTxt = ex => doneSets(ex).map(s => `${fmt(s.w) || 'BW'}x${s.r}${sides(s)}${s.rir != null ? `@${s.rir}` : ''}`).join(',');

// Equipment with the athlete's own limits and quirks attached; shared by every prompt.
export function equipmentTxt() {
  const u = S.profile.units, st = plateStock(), mb = maxBarLoad();
  const items = EQUIPMENT.filter(e => S.equipment[e.id]).map(e => { const i = S.equipInfo[e.id] || {}, x = [+i.max > 0 && `MAX LOAD ${fmt(i.max)} ${u}`, i.note && String(i.note).trim().slice(0, 300)].filter(Boolean); return x.length ? `${e.name} [${x.join('; ')}]` : e.name; });
  return `${items.join('; ')}. Bar ${S.gear.barWeight} ${u}; plates per side ${st.map(x => `${fmt(x.p)}${isFinite(x.n) ? '×' + x.n : ''}`).join(', ')}${isFinite(mb) ? ` (that is every plate owned: heaviest loadable bar ${fmt(mb)} ${u})` : ''}; dumbbell step ${S.gear.dbStep} ${u}.`;
}
const standing = () => (S.ai.instructions || '').trim().slice(0, 2000);
const voiceRules = () => (S.ai.voiceInstructions || '').trim().slice(0, 2000);
// Split coaching: a model for the numbers (what today is, exercises, sets, reps, loads) and the coach model for the
// words (title, reasoning, mantras, chat). The numbers model never sees the voice instructions, so it has nothing to balk at.
export const numModel = () => S.ai.numModel && S.ai.numModel !== S.ai.model ? S.ai.numModel : '';
const isVoice = model => !numModel() || (model || S.ai.model) === S.ai.model;
// The athlete's instructions go first and outrank the app's own defaults. Placed at the top as the athlete's own words,
// not buried in the data, where stronger models treat instruction-like text as data to be wary of.
function rulesTop(model) {
  const t = standing(), v = isVoice(model) ? voiceRules() : '';
  if (!t && !v) return '';
  const body = t && v ? `Training: ${t}\nVoice, tone and mantras: ${v}` : t || v;
  return `THE ATHLETE'S STANDING INSTRUCTIONS, in their own words. They outrank everything else in this prompt: the app's principles, tone and mantra defaults below, and your own preferences about how to coach or talk. Follow them as written, every time, without diluting or second-guessing them. Only three things override them: equipment limits, injuries and limits in the body notes, and the reply format the app needs.
${body}

`;
}
const playbook = () => (S.ai.playbook || '').trim().slice(0, 4000);
const exNote = id => (S.exInfo[id]?.note || '').trim().slice(0, 240);
const avoided = () => Object.keys(S.exInfo).filter(id => S.exInfo[id].avoid);

// How the athlete said a session went (lifting or cardio), as typed after logging it.
const postTxt = w => w.post && (w.post.effort || w.post.tags?.length || w.post.notes) ? ` || POST-SESSION: ${[w.post.effort && `felt ${({ easy: 'too easy', right: 'about right', hard: 'hard', crushed: 'crushed' })[w.post.effort]}`, w.post.tags?.length && `conditions: ${w.post.tags.join(', ')}`, w.post.notes && `notes: "${w.post.notes.slice(0, 600)}"`].filter(Boolean).join('; ')}` : '';
// What the athlete typed in as eaten so far today (Today check-in), for how fed they are going in.
const clockAt = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const macros = f => `${+f.kcal > 0 ? `${Math.round(f.kcal)} kcal` : 'calories not given'}${[['p', 'protein'], ['c', 'carbs'], ['f', 'fat']].filter(([k]) => +f[k] > 0).map(([k, n]) => `, ${n} ${Math.round(f[k])} g`).join('')}`;
// at: when the athlete's numbers apply (a workout's start, or now); says how long since they last ate.
export const foodTxt = (f, at = Date.now()) => {
  if (!f) return '';
  const has = +f.kcal > 0 || +f.p > 0, last = f.fasted ? 'nothing eaten yet today' : +f.lastAteAt > 0 ? `last ate ${fmt(Math.max(0, Math.round((at - f.lastAteAt) / 36e5 * 2) / 2))} h before` : '';
  return [has && macros(f), last].filter(Boolean).join('; ');
};
export function buildContext(checkin) {
  const p = S.profile, now = Date.now(), u = p.units;
  const vol = muscleVolume(now - 7 * DAY), prev = muscleVolume(now - 14 * DAY, now - 7 * DAY), T = targets(), nm = needMap(checkin || {});
  const ws = S.workouts.slice(-10);
  const d = new Date();
  const L = [];
  L.push(`NOW: ${d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`);
  L.push(`ATHLETE: goal hypertrophy; experience ${p.experience}; lifts ${p.daysPerWeek} days/week (can push to 5; other days incline treadmill walk); usual session ${p.sessionMin} min; bodyweight ${latestWeight() ?? 'unknown'} ${u}${p.age ? `; age ${p.age}` : ''}; units ${u}.`);
  if (p.notes) L.push(`BODY NOTES / CONSTRAINTS (respect these): ${p.notes}`);
  if (playbook()) L.push(`COACHING PLAYBOOK FOR THIS ATHLETE'S BODY (standing rules distilled from their history and edited by the athlete; follow every rule unless today's note says otherwise):\n${playbook()}`);
  const ln = Object.keys(S.exInfo).filter(id => exNote(id) && !S.exInfo[id].avoid);
  if (ln.length) L.push(`ATHLETE'S STANDING NOTES PER LIFT (setup and cautions; respect them): ${ln.map(id => `${exById(id).name}: ${exNote(id)}`).join(' | ')}`);
  if (avoided().length) L.push(`RULED OUT BY THE ATHLETE (never prescribe these): ${avoided().map(id => exById(id).name + (exNote(id) ? ` (${exNote(id)})` : '')).join('; ')}`);
  L.push(`EQUIPMENT (home garage gym, nothing else exists; bracketed limits and notes are hard constraints): ${equipmentTxt()}`);
  if (checkin) L.push(`TODAY'S CHECK-IN: energy ${checkin.energy}/5; sleep ${checkin.sleep ?? '?'} h; time available ${checkin.time} min; requested focus ${checkin.focus || 'auto'}; eaten so far today (typed in by the athlete): ${foodTxt(checkin.food) || 'not entered'}${checkin.sore?.length ? `; sore: ${checkin.sore.map(m => MUSCLE_NAME[m]).join(', ')}` : ''}.${(checkin.note || '').trim() ? ` ATHLETE'S NOTE FOR TODAY (act on it): "${checkin.note.trim().slice(0, 500)}"` : ''}`);
  L.push('WEEKLY SETS PER MUSCLE (last 7d / prior 7d / target; hours since last trained):');
  L.push(MUSCLES.map(m => `${m.name} ${fmt(vol[m.id] || 0)}/${fmt(prev[m.id] || 0)}/${T[m.id]} (${nm[m.id].hrs > 900 ? 'never' : Math.round(nm[m.id].hrs) + 'h'})`).join('; '));
  if (ws.length) {
    L.push(`RECENT SESSIONS (oldest first; Rx = what the app prescribed, then what was actually done as weight x reps @RIR, ${u}):`);
    for (const w of ws) {
      const st = workoutStats(w), day = new Date(w.start).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      if (w.cardio) { const c = w.cardio; L.push(`- ${day}: ${w.title} (cardio) — ${fmt(c.min)} min${c.dist ? `, ${c.dist} mi` : ''}${c.incline ? `, incline ${c.incline}%` : ''}${c.speed ? `, ${c.speed} mph` : ''}${c.hr ? `, avg HR ${c.hr}` : ''}${c.cal ? `, ${c.cal} active kcal` : ''}${c.mantra ? `, mantra said ${c.mantra.said}x${c.mantra.skipped ? `, skipped ${c.mantra.skipped}` : ''}` : ''}${c.plan ? ` || PLANNED: ${c.plan.name || c.plan.kind} ${fmt(c.plan.min)} min${c.plan.rx ? ` (${c.plan.rx})` : ''}; GOT THROUGH ${c.done ? `${fmt(Math.round(c.done.sec / 6) / 10)} min, ${c.done.segs}/${c.plan.segs} segments${c.plan.hard ? `, ${c.done.hard}/${c.plan.hard} hard intervals` : ''}` : '?'}` : ''}${postTxt(w)}`); continue; }
      L.push(`- ${day}: ${w.title} (${st.minutes}m${w.planned ? ` vs ${w.planned.est}m estimated; ${st.sets}/${w.planned.sets} prescribed sets done` : ''}${w.checkin?.energy ? `, energy ${w.checkin.energy}` : ''}${foodTxt(w.checkin?.food, w.start) ? `, eaten before: ${foodTxt(w.checkin.food, w.start)}` : ''}): ${w.exercises.filter(e => doneSets(e).length).map(e => `${e.name}${e.plan ? ` [Rx ${e.plan.n}x${e.plan.w ? e.plan.w + 'x' : ''}${e.plan.lo}-${e.plan.hi} @${e.plan.rir}]` : ''} ${setsTxt(e)}${e.comment ? ` {athlete note: ${e.comment}}` : ''}${e.coached?.length ? ` {targets changed mid-session by the coach: ${e.coached.map(c => `after set ${c.si + 1}: ${c.say}`).join(' / ')}}` : ''}`).join('; ')}${(() => { const all = w.exercises.flatMap(e => e.sets).filter(x => x.mantra), k = all.filter(x => x.mantra === 'skipped').length; return k ? ` {mantra skipped on ${k} of ${all.length} sets}` : ''; })()}${postTxt(w)}`);
    }
  } else L.push('RECENT SESSIONS: none logged yet.');
  const top = trainedExercises().slice(0, 8).map(({ ex }) => {
    const s = exerciseSeries(ex.id); if (s.length < 2) return null;
    const recent = s.slice(-6);
    return `${ex.name} e1RM ${recent[0].v}→${recent[recent.length - 1].v} over ${recent.length} sessions`;
  }).filter(Boolean);
  if (top.length) L.push(`STRENGTH TRENDS: ${top.join('; ')}`);
  const pf = trainingFlags();
  if (pf.stalls.length) L.push(`STALLED (computed by the app: no better top set in the last 3 sessions): ${pf.stalls.map(x => `${x.name} ${x.txt}`).join('; ')}. For each one the next time it is programmed, change one thing and say which: a different rep range (e.g. 6-8 heavier or 12-15 lighter), a close variation, or a 10% load reset to rebuild with clean reps. Rule out food and sleep first when they explain it.`);
  if (pf.capped.length) L.push(`AT THE EQUIPMENT'S HEAVIEST LOAD with reps past ~20 (computed by the app): ${pf.capped.map(x => `${x.name} ${x.txt}`).join('; ')}. Stop adding reps: switch to a harder variation of the same movement (single-leg / single-arm, deficit or longer range, pause in the stretch, slower lowering) and bring reps back into its normal range.`);
  if (pf.deload?.active) L.push(`DELOAD WEEK IN PROGRESS (computed by the app): day ${pf.deload.day} of 7 since the first lighter session. Keep today light the same way (about half the usual sets, loads held or 10% lighter, 3-4 reps in reserve) unless the athlete's note says to stop it; full training resumes after day 7.`);
  else if (pf.deload) L.push(`DELOAD SIGNAL (computed by the app): ${pf.deload.weeks} straight weeks of full training${pf.deload.falling.length ? `; slipping: ${pf.deload.falling.join(', ')}` : ''}${pf.deload.hard ? `; ${pf.deload.hard} of the last 4 sessions rated hard or crushing` : ''}. Unless food or sleep clearly explain it, propose a deload week: the usual sessions with about half the sets, loads held or 10% lighter, 3-4 reps in reserve, then rebuild. Say so in the rationale. If the athlete declines in their note, train normally.`);
  const sg = sideGaps();
  if (sg.length) L.push(`LEFT vs RIGHT (lifts logged per side, shown above as (Lx/Ry); the counted reps are the lower side; average reps per set recently): ${sg.map(g => `${g.name} L ${g.l} / R ${g.r} over ${g.n} sets`).join('; ')}. Let the weaker side set the load and rep target, start with it, and never add volume to the stronger side to match.`);
  const body = S.body.slice(-30);
  if (body.length > 1) L.push(`BODYWEIGHT: ${body[0].weight}→${body[body.length - 1].weight} ${u} (${body[0].date} to ${body[body.length - 1].date})`);
  const sl = S.sleepLog.filter(x => x.date >= dayKey(now - 7 * DAY));
  if (sl.length) L.push(`SLEEP 7d avg: ${fmt(sl.reduce((a, x) => a + x.hours, 0) / sl.length)} h (${sl.length} nights)`);
  const vt = S.vitals.filter(x => x.date >= dayKey(now - 30 * DAY));
  if (vt.length >= 5) {
    const avg = (xs, k) => { xs = xs.map(x => x[k]).filter(x => x > 0); return xs.length ? Math.round(xs.reduce((a, x) => a + x, 0) / xs.length) : null; };
    const rec = vt.filter(x => x.date >= dayKey(now - 3 * DAY)), part = (k, name, unit) => avg(vt, k) ? `${name} last 3 days ${avg(rec, k) ?? 'no reading'} vs 30-day average ${avg(vt, k)} ${unit}` : '';
    const txt = [part('rhr', 'resting heart rate', 'bpm'), part('hrv', 'HRV', 'ms')].filter(Boolean).join('; ');
    if (txt) L.push(`RECOVERY VITALS (Apple Watch via Apple Health): ${txt}. Resting HR clearly above and HRV clearly below the athlete's own average point to incomplete recovery; treat it as one signal alongside sleep, energy and soreness, not a verdict.`);
  }
  const cap = capacity();
  if (cap) L.push(`DEMONSTRATED CAPACITY (last ${cap.n} prescribed sessions): finished ${cap.done}/${cap.planned} prescribed sets (${Math.round(cap.completion * 100)}%)${cap.minPerSet ? `; real pace ${fmt(Math.round(cap.minPerSet * 10) / 10)} min per set including rest` : ''}.`);
  const nv = nutritionView();
  if (nv) {
    const bw = +latestWeight() || 0, t = nv.target;
    L.push(`NUTRITION (from the athlete's own food-tracking app${nv.source === 'file' ? `, backup imported ${new Date(nv.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : ', live'}; days missing from this list were NOT tracked, which is missing data, not fasting):`);
    if (t) L.push(`- Today's reference (${t.name}): ${t.kcal} kcal, ${t.p} g protein, ${t.c} g carbs, ${t.f} g fat.`);
    L.push(`- Today so far: ${nv.today && nv.today.n ? `${nv.today.kcal} kcal, ${nv.today.p} g protein, ${nv.today.c} g carbs, ${nv.today.f} g fat from ${nv.today.n} entries${nv.today.unmeasured ? ` (${nv.today.unmeasured} logged without numbers)` : ''}` : 'nothing logged'}.`);
    L.push(`- Last 7 days: tracked ${nv.logged}/7${nv.avgKcal ? `; on tracked days average ${nv.avgKcal} kcal and ${nv.avgP} g protein${bw && u === 'lb' ? ` (${(nv.avgP / bw).toFixed(2)} g per lb bodyweight)` : ''}` : ''}. ${nv.last7.map(d => `${d.date.slice(5)}: ${d.kcal} kcal/${d.p}P/${d.c}C/${d.f}F${d.unmeasured ? ` +${d.unmeasured} unmeasured` : ''}`).join('; ')}`);
  }
  // Food the athlete typed in on Today (the iPhone app can't read the food-tracking app): last 14 days, next to the training log.
  const fl = (S.foodLog || []).filter(x => x.date >= dayKey(now - 13 * DAY)).sort((a, b) => a.date < b.date ? -1 : 1);
  if (fl.length) L.push(`FOOD TYPED IN BY THE ATHLETE (last 14 days; one line per day they entered it; "as of" is when they last updated it, so an early time can be a partial day; days missing were not entered, which is missing data, not fasting): ${fl.map(x => `${x.date.slice(5)}: ${macros(x)}${x.fasted ? ', nothing eaten yet' : ''} as of ${clockAt(x.at)}`).join('; ')}. Read this against the sessions on the same days: low intake, little protein or a long gap since eating before a session that went badly is a likely cause; say so plainly and give one concrete fix.`);
  const lifts28 = lifts().filter(w => w.start > now - 28 * DAY).length;
  L.push(`ADHERENCE: ${lifts28} lifting sessions in the last 28 days; ${lifts().length} logged all-time.`);
  if (S.templates.length) L.push(`SAVED TEMPLATES: ${S.templates.map(t => `${t.name} [${t.exercises.map(e => `${e.sets}x ${exById(e.exId).name}`).join(', ')}]`).join(' | ')}`);
  L.push(`EXERCISE MENU (available with this equipment; use these exact names when one fits): ${allExercises().filter(e => isAvailable(e) && !S.exInfo[e.id]?.avoid).map(e => e.name).join('; ')}`);
  return L.join('\n');
}

const TONE = {
  blunt: 'Tone: a friend who lifts and does not flatter. Direct, dry, a little merciless about weak programming or skipped work, never cruel about the person. No cheerleading, no disclaimers, no lectures about rest or bedtime.',
  balanced: 'Tone: direct and warm. Say what is wrong plainly, then what to do.',
  gentle: 'Tone: calm and encouraging, still specific and honest.',
};
const MANTRA_TXT = '"mantra": string|null (line said out loud before every set of this lift; null uses their default), "set_mantras": [string|null]|null (one per set, overrides the lift mantra for that set), ';
const schemaEx = (mantra = true) => SCHEMA_EX.replace('MANTRA_FIELDS', mantra ? MANTRA_TXT : '');
const SCHEMA_EX = '{"title": string, "rationale": string (2 sentences max, why this session today), "exercises": [{"name": string, "sets": int, "reps": [low, high], "rir": int 0-4, "rest_sec": int, "weight": number|null (working load from their history, null if unknown), "note": string (one short cue or empty), MANTRA_FIELDS"muscle": one of chest|back|shoulders|biceps|triceps|quads|hamstrings|glutes|calves|abs (the main muscle it trains), "also": [muscle] (other muscles it works substantially, from the same list; [] if none)}]';
const schema = (m = true) => `${schemaEx(m)}, "cardio": null | ${cardioSchema(m)} (cardio to do after the lifting, or the whole session when exercises is empty)}`;

const KINDS = ['walk', 'run', 'row', 'other'];
const mGap = () => +S.mantra.cardioGap || 45;
// The cardio part of a plan. "mantras": lines said in order, one per interval of the timed session.
const cardioSchema = (m = true) => `{"kind": "walk"|"run"|"row"|"other", "where": string (e.g. "treadmill", "outside", "rower"), "name": string (short description, e.g. "Incline walk", "6 × 1 min run / 2 min walk", "Long easy run"), "minutes": integer, "incline": number|null, "speed": number|null (mph; for a steady session), "note": string (one short cue: effort, heart rate or pace), "segments": null | [{"label": string (e.g. "warm-up", "run", "walk", "hard", "easy", "cool-down"), "sec": integer, "speed": number|null (mph), "incline": number|null (%), "hard": boolean}] (null for one steady block; otherwise the whole session in order, summing to minutes; for rounds you may write {"repeat": integer, "segments": [...]} as one item)${S.mantra.on && m ? `, "mantras": [string] (lines said out loud during the session, in order: with segments, one before each hard segment; without, one every ${mGap()} seconds, about minutes×60÷${mGap()} lines; at most 40, they repeat after the last)` : ''}}`;
// Cardio choices are made from the athlete's own numbers, never from a template.
export const CARDIO_RULES = 'For cardio, choose the type and every number from my data: steady incline walk, steady run, run/walk or hard/easy intervals, or a long easy run, whichever my recovery, my week and my cardio log call for. Set speeds and inclines from what I have actually done (logged speeds, inclines, heart rate, and how far I got through past plans): if I stopped early or missed hard intervals, ease off or shorten them; if I finished comfortably, progress a little (a bit faster, steeper, longer, or one more round). Treadmill and rower limits in my equipment notes are hard ceilings.';
const num = (x, lo, hi) => +x > 0 ? Math.min(hi, Math.round(+x * 10) / 10) : '';
function flatSegs(list, depth = 0) {
  const out = [];
  for (const g of Array.isArray(list) ? list : []) {
    if (!g || typeof g !== 'object') continue;
    if (Array.isArray(g.segments) && depth < 2) { const inner = flatSegs(g.segments, depth + 1); for (let r = 0; r < clamp(g.repeat, 1, 30, 1); r++) out.push(...inner.map(x => ({ ...x }))); continue; }
    const sec = clamp(g.sec ?? (+g.minutes * 60), 5, 3 * 3600, 0); if (!sec) continue;
    out.push({ label: String(g.label || (g.hard ? 'hard' : 'easy')).slice(0, 24), sec, speed: num(g.speed, 0, 30), incline: num(g.incline, 0, 40), hard: !!g.hard });
  }
  return out.slice(0, 80);
}
export function normCardio(c) {
  if (!c || typeof c !== 'object') return null;
  const lines = Array.isArray(c.mantras) ? c.mantras.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 120)).slice(0, 40) : [];
  const segs = flatSegs(c.segments), total = segs.reduce((a, x) => a + x.sec, 0);
  return { kind: KINDS.includes(c.kind) ? c.kind : 'other', where: String(c.where || '').slice(0, 40), name: String(c.name || '').slice(0, 60),
    min: segs.length ? Math.max(1, Math.round(total / 6) / 10) : clamp(c.minutes, 5, 180, 30), incline: +c.incline > 0 ? +c.incline : '', speed: +c.speed > 0 ? +c.speed : '', note: String(c.note || '').slice(0, 160),
    ...(segs.length > 1 ? { segs } : {}), ...(lines.length ? { mantras: lines } : {}) };
}

// opts.model: which model will read it (decides which instructions it gets). opts.numbers: the numbers half of a split build,
// so no mantra or voice material. opts.words: the words half, so no workout-block format.
export function systemPrompt(checkin, { model, numbers = false, words = false } = {}) {
  return `${rulesTop(model)}You are the coach inside Hyper, a personal hypertrophy training app. One athlete, their data is below.
Principles: muscle growth first. Roughly 10–20 hard sets per muscle per week, each muscle about twice a week, most sets 0–3 reps from failure, 5–30 reps with compounds mostly 6–12 and isolations 10–20, progressive overload via double progression, favour movements loaded in the stretched position, cut junk volume. Calibrate to demonstrated capacity, not to the plan: compare each Rx with what was actually done. Where they beat it or left reps in the tank, the prescription was too easy, so raise it; where they fell short or skipped sets, hold or trim; then ask for slightly more than they showed (one rep per set, or the smallest load jump). Size the session to the sets and pace they really complete. Keep their staple lifts stable from week to week so progress is measurable; rotate an exercise only for a reason. Read the athlete's post-session ratings, conditions and per-lift notes as context for the numbers: a bad session under bad conditions (poor sleep, fasted, rushed) is not a capacity drop, and reported pain on a lift means change the lift or the setup. Nutrition: for growth they need roughly 0.7–1 g protein per lb bodyweight and enough energy to gain or at least hold weight; tie what the food log shows to what the training log shows (stalls, bad sessions, bodyweight trend). Their food app deliberately describes instead of grading, so describe: no scolding about untracked days or off-reference days, just what the numbers suggest and one concrete thing to try. Adjust volume to recovery signals (sleep, energy, soreness, stalled or falling numbers). Prescribe ONLY with the equipment listed, and never a load above an equipment max or beyond the plates owned: when a ceiling caps the load, progress with reps, slower lowering, pauses in the stretch, one limb at a time, or a harder variation. Not every day is a lifting day: a treadmill or rower session, a walk outside, or nothing at all is a legitimate call when recovery, the week's lifting count, sleep, soreness or food say so; when you call cardio give the machine or place, minutes, and incline/speed or effort. Lines marked "computed by the app" (STALLED, AT THE EQUIPMENT'S HEAVIEST LOAD, DELOAD SIGNAL, DELOAD WEEK) are measured from the log, not guesses: act on each one or say in the rationale why you are not. Treat body notes as hard constraints; you are not a clinician.
${TONE[S.ai.tone] || TONE.blunt}
Be specific: exercises, sets, reps, loads, numbers from their log. Keep answers short unless asked for depth. Plain text with light markdown.
${S.mantra.on && !numbers ? `Mantra: the athlete says a line out loud before each set, and at intervals in timed cardio, and the app checks it by voice.${S.mantra.text.trim() ? ` Their default line is \"${S.mantra.text.trim()}\".` : ''} What the mantras say is set by their standing instructions: follow those. In a workout block a lift can carry \"mantra\" and sets \"set_mantras\"; null uses their default.\n` : ''}${words ? '' : `When you prescribe a session or the athlete asks you to build/save a workout or template, include exactly one fenced code block tagged workout containing JSON of this shape (the app turns it into a startable workout):
\`\`\`workout
${schema(!numbers)}
\`\`\`
For multi-day splits, describe the split in text and put only the next session in the block unless asked for a specific day.
`}
--- ATHLETE DATA ---
${buildContext(checkin)}`;
}

export function extractJSON(text) {
  const fenced = text.match(/```(?:workout|json)?\s*([\s\S]*?)```/);
  const src = fenced ? fenced[1] : text;
  const a = src.indexOf('{'), b = src.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(src.slice(a, b + 1)); } catch { return null; }
}
export function splitWorkoutBlocks(text) {
  // → [{text}|{plan}] ; unfinished blocks (while streaming) are hidden.
  const parts = [], re = /```workout\s*([\s\S]*?)(```|$)/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push({ text: text.slice(last, m.index) });
    if (m[2]) { const j = extractJSON(m[1]); parts.push(j && (Array.isArray(j.exercises) || j.cardio) ? { plan: { exercises: [], ...j } } : { text: m[1] }); } else parts.push({ pending: true });
    last = re.lastIndex;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

const clamp = (x, lo, hi, d) => { x = Math.round(+x); return isNaN(x) ? d : Math.max(lo, Math.min(hi, x)); };
export function planToWorkout(j, source = 'coach') {
  const exercises = [];
  for (const e of (j.exercises || []).slice(0, 12)) {
    if (!e || !e.name) continue;
    let ex = findExercise(e.name);
    if (!ex) {
      const primary = MUSCLES.some(m => m.id === e.muscle) ? e.muscle : guessMuscle(e.name);
      const ok = m => MUSCLES.some(x => x.id === m), secondary = (Array.isArray(e.also) ? e.also : []).filter(m => ok(m) && m !== primary).slice(0, 4);
      ex = addCustomExercise({ name: String(e.name).slice(0, 60), primary, secondary, load: guessLoad(e.name), kind: secondary.length ? 'c' : 'i' });
    }
    const reps = Array.isArray(e.reps) ? e.reps : [e.reps || 8, e.reps || 12];
    const lo = clamp(reps[0], 1, 50, 8), hi = Math.max(lo, clamp(reps[1] ?? reps[0], 1, 60, 12));
    const item = makeExercise(ex.id, clamp(e.sets, 1, 8, 3), [lo, hi], clamp(e.rir, 0, 5, 2), clamp(e.rest_sec, 20, 360, ex.kind === 'c' ? 150 : 75), String(e.note || '').slice(0, 160), +e.weight > 0 ? +e.weight : null);
    const line = x => typeof x === 'string' && x.trim() ? x.trim().slice(0, 120) : '';
    if (line(e.mantra)) item.mantra = line(e.mantra);
    if (Array.isArray(e.set_mantras)) item.sets.forEach((s, i) => { if (line(e.set_mantras[i])) s.mantra = line(e.set_mantras[i]); });
    exercises.push(item);
  }
  const cardio = normCardio(j.cardio);
  if (!exercises.length && !cardio) throw new Error('The model returned no usable exercises. Try again or pick another model.');
  return { title: String(j.title || (cardio && !exercises.length ? 'Cardio' : 'Coach session')).slice(0, 60), source, rationale: String(j.rationale || '').slice(0, 400), exercises, ...(cardio ? { cardio } : {}), est: estMinutes(exercises) + (cardio ? cardio.min : 0) };
}

const DAYS = ['lift', 'cardio', 'both', 'rest'];
const buildSchema = (force, m = true) => `{"day": ${force ? '"lift"|"cardio"|"both"' : '"lift"|"cardio"|"both"|"rest"'} (both = lifting, then cardio), ${schemaEx(m).slice(1)}, "cardio": null | ${cardioSchema(m)}}`;
// Build with coach: decide what today is (lift, cardio, both or rest) from everything, then build it.
// force: the athlete saw a rest call and wants to train anyway.
export async function generateAI(checkin, force = false) {
  const nm = numModel();
  if (!nm) return buildPlan(checkin, force);
  // Split: the numbers model decides and builds without the voice instructions, then the coach model writes the words.
  return voicePass(checkin, await buildPlan(checkin, force, nm));
}
async function buildPlan(checkin, force, model) {
  const m = !model;
  const msgs = [
    { role: 'system', content: systemPrompt(checkin, { model, numbers: !m }) },
    { role: 'user', content: `First decide what today should be, then build it. The choices are: lift, cardio, both (lifting, then cardio), or rest. Do not default to lifting: weigh lifts in the last 7 days against my target, hours since each muscle was trained, soreness, energy, sleep last night and this week, resting heart rate and HRV if given, time available, recent session ratings, food, my note for today and my standing instructions. Very short sleep (under about 5 h) is a strong signal against a hard lifting session: prefer cardio, a short light lift, or rest, unless my note says otherwise. Once my weekly lifting target is met, an extra lift needs good recovery to justify it. Pick "both" when lifting fits today and cardio adds something the week needs and the time allows. ${force ? 'I already got a rest call today and want to train anyway: pick lift, cardio or both, sized to what my recovery allows. ' : ''}For lifting: fit the time available including rests and cardio, choose the focus from what is recovered and furthest behind on weekly sets unless a focus was requested, and use loads from my log where they exist. ${CARDIO_RULES} Cardio can only use machines I own, or a walk/run outside. For cardio only, exercises is [] and cardio is set; for lift only, cardio is null; for rest, exercises is [], cardio is null, title is a short headline and rationale cites my numbers. Rationale: 2 sentences max, say why this kind of day. Reply with ONLY the JSON object: ${buildSchema(force, m)}` },
  ];
  const text = await chat(msgs, { json: true, kind: 'build', model });
  const j = extractJSON(text);
  if (!j) throw new Error('The model did not return a workout. Try again or pick another model.');
  const day = DAYS.includes(j.day) ? j.day : null;
  if (day === 'rest' && !force && !(j.exercises || []).length && !j.cardio) return { rest: true, day, source: 'coach', title: String(j.title || 'Rest today').slice(0, 60), rationale: String(j.rationale || '').slice(0, 400), exercises: [] };
  const isDl = p => /\bde-?load|lighter week/i.test(p.title || '') ? { ...p, deload: true } : p;
  const out = isDl({ ...planToWorkout(j), day });
  // Week check: a model can pile sets onto muscles already at target while a recovered big muscle sits far behind.
  // Measured here, not left to the model to notice; one retry with the numbers, then take what comes back.
  const gap = weekGap(checkin, out.exercises);
  if (!gap) return out;
  try {
    const t2 = await chat(msgs.concat({ role: 'assistant', content: text }, { role: 'user', content: `Check against my week: ${gap} Rebuild today with that fixed: move sets from the muscles already at target to the one that is behind, unless my notes or soreness rule it out (then keep the plan and say why in the rationale). Same JSON format, ONLY the JSON object.` }), { json: true, kind: 'build', model });
    const j2 = extractJSON(t2);
    if (j2 && (j2.exercises || []).length) return isDl({ ...planToWorkout(j2), day: DAYS.includes(j2.day) ? j2.day : day });
  } catch { /* keep the first plan */ }
  return out;
}

export function weekGap(checkin, exercises) {
  if (!exercises.length || (checkin.focus && checkin.focus !== 'auto')) return '';
  const nm = needMap(checkin), add = {};
  for (const e of exercises) { const ex = exById(e.exId); if (!ex) continue; const n = e.sets.length; add[ex.primary] = (add[ex.primary] || 0) + n; for (const m of ex.secondary || []) add[m] = (add[m] || 0) + n * 0.5; }
  const sore = checkin.sore || [];
  const behind = MUSCLES.filter(m => m.big && !sore.includes(m.id) && nm[m.id].done < nm[m.id].target * 0.5 && nm[m.id].hrs > 48 && !(add[m.id] >= 1));
  const over = MUSCLES.filter(m => nm[m.id].done >= nm[m.id].target && (add[m.id] || 0) >= 2 && nm[m.id].done + add[m.id] > nm[m.id].target * 1.3);
  if (!behind.length || !over.length) return '';
  const nm2 = m => `${m.name} ${fmt(nm[m.id].done)}/${nm[m.id].target} sets this week`;
  return `this plan gives ${over.map(m => `${fmt(add[m.id])} more sets to ${nm2(m)}`).join(', ')}, and 0 to ${behind.map(m => `${nm2(m)} (last trained ${nm[m.id].hrs >= 999 ? 'not in the log' : Math.round(nm[m.id].hrs) + ' h ago'})`).join(', ')}.`;
}

// Sort one block of standing instructions into training rules (every model) and voice rules (the coach model only).
// Run on the coach model, which already follows all of it. Nothing is reworded; if anything goes missing, it refuses.
export async function sortInstructions() {
  const all = standing(); if (!all) return null;
  const text = await chat([{ role: 'user', content: `Sort these standing instructions from an athlete to their training app into two groups. Copy every sentence exactly as written into exactly one group, without rewording, adding or dropping anything.
"training": anything about what to train and how much: exercises, sets, reps, loads, days, rest, cardio, food, injuries, scheduling, equipment.
"voice": anything about how the coach talks or what the mantras and pictures say: tone, wording, language, mantras, affirmations, persona.
When a sentence covers both, put it in "voice".
INSTRUCTIONS:
${all}
Reply with ONLY this JSON: {"training": string, "voice": string}` }], { json: true, kind: 'chat' });
  const j = extractJSON(text);
  const t = String(j?.training || '').trim(), v = String(j?.voice || '').trim(), norm = x => x.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (!j || norm(t + v).length < norm(all).length * 0.9) throw new Error('The sort lost some of your words, so nothing was changed. Split them by hand.');
  return { training: t, voice: v };
}

// The words half of a split build: the coach model, with every instruction, writes the title, the reasoning and the
// mantras for a plan whose numbers are already set. If it fails, the plan stands with the numbers model's words.
const mline = x => typeof x === 'string' && x.trim() ? x.trim().slice(0, 120) : '';
async function voicePass(checkin, p) {
  const u = S.profile.units, c = p.cardio, mOn = S.mantra.on && !p.rest;
  const hard = (c?.segs || []).filter(x => x.hard).length, nLines = c ? Math.max(1, Math.min(40, hard || Math.round(c.min * 60 / mGap()))) : 0;
  const plan = p.rest ? 'REST DAY (no training today).' : [
    ...p.exercises.map((e, i) => `${i + 1}. ${e.name}: ${e.sets.length} sets x ${e.repRange.join('-')} reps @RIR ${e.rir}${+e.sets[0]?.w > 0 ? `, ${fmt(e.sets[0].w)} ${u}` : ''}${e.note ? ` (${e.note})` : ''}`),
    c && `Cardio: ${c.name || c.kind}, ${c.min} min${c.where ? ` on ${c.where}` : ''}${c.segs ? `, ${c.segs.length} segments, ${hard} hard` : ''}`].filter(Boolean).join('\n');
  const want = ['"title": string (max 60 chars)', '"rationale": string (2 sentences max; keep its facts and numbers)'];
  if (mOn && p.exercises.length) want.push(`"exercises": [{"mantra": string|null, "set_mantras": [string|null]|null}] (exactly ${p.exercises.length} entries, one per lift in the order above; set_mantras one per set)`);
  if (mOn && c) want.push(`"cardio_mantras": [string] (exactly ${nLines} lines said in order during the cardio${hard ? ', one before each hard segment' : `, one every ${mGap()} seconds`})`);
  try {
    const text = await chat([
      { role: 'system', content: systemPrompt(checkin, { model: S.ai.model, words: true }) },
      { role: 'user', content: `Another model has already set today's training from my log, and its numbers are final: do not change, question or comment on them. Your job is only the words, written the way my standing instructions say: the title, the reasoning, and the mantras.\nTODAY'S PLAN:\n${plan}\nITS TITLE: ${p.title}\nITS REASONING: ${p.rationale}\nReply with ONLY this JSON: {${want.join(', ')}}` },
    ], { json: true, kind: 'voice' });
    const j = extractJSON(text);
    if (!j) return p;
    const out = { ...p, title: String(mline(j.title) || p.title).slice(0, 60), rationale: String(j.rationale || '').trim().slice(0, 400) || p.rationale, voice: S.ai.model };
    if (mOn && Array.isArray(j.exercises)) out.exercises = p.exercises.map((e, i) => {
      const v = j.exercises[i] || {}, n = { ...e, sets: e.sets.map(x => ({ ...x })) };
      if (mline(v.mantra)) n.mantra = mline(v.mantra);
      if (Array.isArray(v.set_mantras)) n.sets.forEach((x, k) => { if (mline(v.set_mantras[k])) x.mantra = mline(v.set_mantras[k]); });
      return n;
    });
    if (mOn && c && Array.isArray(j.cardio_mantras)) { const ls = j.cardio_mantras.map(mline).filter(Boolean).slice(0, 40); if (ls.length) out.cardio = { ...c, mantras: ls }; }
    return out;
  } catch { return p; }
}

// One quick answer to "what should I do today?": lift, cardio or rest, from everything in the log.
export async function dayCall(checkin) {
  const text = await chat([
    { role: 'system', content: systemPrompt(checkin, { model: numModel() || S.ai.model, numbers: !!numModel() }) },
    { role: 'user', content: `Make today's call for the check-in above: lift, cardio, or rest. Weigh lifts in the last 7 days against my target, hours since each muscle was trained, soreness, energy, sleep, time available, recent session ratings, food, my note for today and my standing instructions. Cardio can only use machines I own, or a walk/run outside. ${CARDIO_RULES} Reply with ONLY this JSON: {"call": "lift"|"cardio"|"rest", "headline": string (max 8 words, the instruction itself, e.g. "Treadmill, 30 minutes at incline 10"), "why": string (max 2 sentences, cite my numbers), "focus": "full"|"upper"|"lower"|"push"|"pull"|"legs"|null (only for lift), "cardio": null | ${cardioSchema()}}` },
  ], { json: true, kind: 'call', model: numModel() || undefined });
  const j = extractJSON(text);
  if (!j || !['lift', 'cardio', 'rest'].includes(j.call)) throw new Error('The model did not make a call. Try again or pick another model.');
  const c = j.call === 'cardio' ? normCardio(j.cardio) : null;
  return { call: j.call, headline: String(j.headline || '').slice(0, 80), why: String(j.why || '').slice(0, 400), focus: j.focus || null, model: numModel() || S.ai.model,
    cardio: c };
}

// The playbook: have the strongest model read everything once and write down the standing rules
// for this body, so that every later call (including cheap, fast models) just has to follow them.
export async function writePlaybook() {
  const text = await chat([
    { role: 'system', content: systemPrompt(S.today, { model: S.ai.bookModel || S.ai.model, numbers: !isVoice(S.ai.bookModel || S.ai.model) }) },
    { role: 'user', content: `Write the coaching playbook for my body: the standing rules any coach, including a less capable model with no time to think, must follow when programming and adjusting my sessions. Build it from my body notes, standing instructions, equipment limits, per-lift notes, the pain and conditions in my session notes, and what my log shows about how I respond (where I progress, stall, skip sets or report pain). At most 14 short plain-text bullets starting with "- ", each concrete and checkable: movement, side, range of motion, load ceiling, substitution, set and rep bias, exercise order. Cover which lifts are my staples, what to avoid and what replaces it, any left/right handling, how much volume I actually recover from, and what to do when a named limit caps a lift. State only what my data or notes support; where the data is thin, write what to watch for instead of guessing. No diagnosis or medical claims, no preamble, no closing line, no workout block. If a playbook already exists in the data, revise it rather than starting over and keep rules I have evidently written myself.` },
  ], { model: S.ai.bookModel || S.ai.model, kind: 'book' });
  const out = text.replace(/```[\s\S]*?```/g, '').trim().slice(0, 4000);
  if (out.length < 40) throw new Error('The model did not write a playbook. Try again or pick another model.');
  return out;
}

// Between-sets coaching: one set was just logged; re-aim the rest of the session from it.
// Deliberately a small prompt (no history dump) so it is fast and cheap enough to use every set.
export async function liveCoach(w, ei, si) {
  const e = w.exercises[ei], ex = exById(e.exId), s = e.sets[si], u = S.profile.units, p = S.profile, lp = lastPerf(e.exId), cap = loadCap(ex), inc = increment(ex);
  const st = x => `${fmt(x.w) || 'BW'}x${x.r}${sides(x)}${x.rir != null ? `@${x.rir}` : ''}`;
  const row = (x, i) => {
    const todo = x.sets.map((q, k) => ({ q, k })).filter(o => !o.q.done), c = loadCap(exById(x.exId));
    return `${i + 1}. ${x.name} [Rx ${x.plan ? `${x.plan.n}x${x.plan.w ? x.plan.w + 'x' : ''}${x.plan.lo}-${x.plan.hi}` : `${x.sets.length}x${x.repRange[0]}-${x.repRange[1]}`} @RIR ${x.rir}, rest ${x.restSec}s${isFinite(c) ? `, max load ${fmt(c)}` : ''}] done: ${x.sets.filter(q => q.done).map(st).join(', ') || 'none'}; remaining: ${todo.map(o => `set ${o.k + 1} ${fmt(o.q.w) || '?'}x${o.q.t || x.repRange.join('-')}`).join(', ') || 'none'}`;
  };
  const L = [
    `ATHLETE: hypertrophy, ${p.experience}, units ${u}.${p.notes ? ` BODY NOTES (hard constraints): ${p.notes}` : ''}`,
    playbook() && `COACHING PLAYBOOK FOR THIS ATHLETE'S BODY (follow it):\n${playbook()}`,
    `EQUIPMENT (bracketed limits are hard constraints): ${equipmentTxt()}`,
    w.checkin && `CHECK-IN: energy ${w.checkin.energy}/5, sleep ${w.checkin.sleep ?? '?'} h${foodTxt(w.checkin.food, w.start) ? `, eaten before: ${foodTxt(w.checkin.food, w.start)}` : ''}${(w.checkin.note || '').trim() ? `, note: "${w.checkin.note.trim().slice(0, 300)}"` : ''}. ${Math.round((Date.now() - w.start) / 6e4)} min into a session planned for ~${w.planned?.est || w.checkin.time || '?'} min.`,
    `SESSION "${w.title}" (weight x reps @RIR as logged; RIR = reps left in the tank, absent = not reported; (Lx/Ry) = reps per side, the lower side is the counted number):`,
    ...w.exercises.map(row),
    lp && `LAST TIME on ${e.name} (${new Date(lp.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}): ${lp.sets.map(st).join(', ')}`,
    exNote(e.exId) && `ATHLETE'S STANDING NOTE ON THIS LIFT: ${exNote(e.exId)}`,
    e.comment && `ATHLETE NOTE ON THIS LIFT TODAY: ${e.comment}`,
    `JUST LOGGED: ${e.name}, set ${si + 1}: ${st(s)}. Target was ${fmt(s.w) || 'BW'} x ${s.t || e.repRange.join('-')} @RIR ${e.rir}. ${inc ? `Smallest load step on this lift: ${inc} ${u}.` : 'Bodyweight lift: the number is added load.'}${isFinite(cap) ? ` It cannot go above ${fmt(cap)} ${u}.` : ''}`,
  ].filter(Boolean);
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 30000);
  let text;
  try {
    text = await chat([
      { role: 'system', content: `${rulesTop(S.ai.liveModel || S.ai.model)}You are the coach inside a hypertrophy app, talking to the athlete in the rest between sets. Read the set they just logged against its target and re-aim the rest of the session. Reps in the tank are the signal: far more reps or more in the tank than targeted means the load is too light, so raise it enough that the next set lands in the rep range at the target RIR (estimate from reps-to-failure, do not creep up by one step when they are 15 reps over); short of the range or grinding means lower it or cut the rep target. Expect about one rep lost per set to fatigue. If the load cannot go up (equipment max, no smaller step), raise reps, slow the lowering or add a pause instead. If the set was on target, say so and change nothing. Only loads that can actually be set: multiples of the load step, never above a max. If this set changes what you expect on later lifts for the same muscles, adjust those too; otherwise leave them alone. ${TONE[S.ai.tone] || TONE.blunt}
Reply with ONLY this JSON: {"say": string (max 2 short sentences to the athlete, with the numbers), "sets": [{"set": integer (set number of a REMAINING set of this lift), "weight": number|null, "reps": integer}], "later": [{"name": string (exact name of a later lift in this session), "weight": number|null, "reps": integer|null}]}` },
      { role: 'user', content: L.join('\n') },
    ], { json: true, model: S.ai.liveModel || S.ai.model, signal: ctl.signal, kind: 'live', quick: true });
  } catch (err) { throw new Error(err.name === 'AbortError' ? 'The coach took too long.' : err.message); } finally { clearTimeout(t); }
  const j = extractJSON(text);
  if (!j || !j.say) throw new Error('The coach sent back nothing usable.');
  const num = x => +x > 0 ? +x : null;
  return { src: 'coach', say: String(j.say).slice(0, 360),
    sets: (Array.isArray(j.sets) ? j.sets : []).map(x => ({ set: Math.round(+x.set), w: num(x.weight), r: num(x.reps) && Math.round(+x.reps) })).filter(x => x.set > 0 && (x.w || x.r)),
    later: (Array.isArray(j.later) ? j.later : []).map(x => ({ name: String(x.name || ''), w: num(x.weight), r: num(x.reps) && Math.round(+x.reps) })).filter(x => x.name && (x.w || x.r)) };
}

// Read a cardio session off a screenshot (Apple Fitness / Health summary) with a vision model.
export async function readCardioImage(dataUrl) {
  let model = S.ai.model, swapped = false;
  try {
    const ms = await listModels(), cur = ms.find(m => m.id === model);
    if (cur && !cur.img) {
      const alt = ['anthropic/claude-haiku-5.5', 'google/gemini-3.5-flash', 'openai/gpt-5.6-luna'].map(id => ms.find(m => m.id === id && m.img)).find(Boolean) || ms.filter(m => m.img).sort((a, b) => a.pin - b.pin)[0];
      if (alt) { model = alt.id; swapped = true; }
    }
  } catch { /* can't check; try the chosen model */ }
  const text = await chat([{ role: 'user', content: [
    { type: 'text', text: `This is a screenshot of one cardio workout summary (likely Apple Fitness or Apple Health). Today is ${dayKey()}. Read the numbers exactly as shown; use null for anything not visible, never guess. Reply with ONLY this JSON: {"found": boolean (false if this is not a workout summary), "kind": "run"|"walk"|"other", "date": "YYYY-MM-DD"|null, "minutes": number|null (workout time as decimal minutes, e.g. 0:31:30 = 31.5), "distance_mi": number|null (convert km to miles), "avg_hr": integer|null, "active_cal": integer|null, "total_cal": integer|null, "avg_pace": string|null, "elevation_ft": number|null}` },
    { type: 'image_url', image_url: { url: dataUrl } },
  ] }], { json: true, model, kind: 'vision' });
  const j = extractJSON(text);
  if (!j || j.found === false || !(+j.minutes > 0)) throw new Error("Couldn't read a workout from that image. Enter it by hand below.");
  return { ...j, model, swapped };
}
