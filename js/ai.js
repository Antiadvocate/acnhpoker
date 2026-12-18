// OpenRouter: model list, streaming chat, and the coach's view of your data.
import { MUSCLES, MUSCLE_NAME, EQUIPMENT, guessMuscle, guessLoad } from './data.js';
import { practiceWeek, isPractice, S, DAY, dayKey, weekFrom, fmt, allExercises, isAvailable, exById, findExercise, addCustomExercise, doneSets, lifts, workoutStats, muscleVolume, muscleHits, targets, exerciseSeries, trainedExercises, latestWeight, capacity, lastPerf, loadCap, plateStock, maxBarLoad, sideGaps } from './store.js';
import { makeExercise, estMinutes, needMap, increment, trainingFlags, weekPace } from './engine.js';
import { nutritionView } from './nutrition.js';
import { toneLog, toneVsUsual, feltVsRead } from './tone.js';
import { gazeWords } from './gaze.js';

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
// The athlete's notes on single sets (words: left out from before a new direction).
const setNotesTxt = (e, w) => { const n = isOld(w.start) ? [] : e.sets.map((s, i) => (s.note || '').trim() && `set ${i + 1}: "${s.note.trim()}"`).filter(Boolean); return n.length ? ` {athlete's notes on sets: ${n.join('; ')}}` : ''; };
const setsTxt = ex => exById(ex.exId).kind === 'practice' ? doneSets(ex).length + ' practice sets' : doneSets(ex).map(s => `${fmt(s.w) || 'BW'}x${s.r}${sides(s)}${s.rir != null ? `@${s.rir}` : ''}`).join(',');

// Equipment with the athlete's own limits and quirks attached; shared by every prompt.
export function equipmentTxt() {
  const u = S.profile.units, st = plateStock(), mb = maxBarLoad();
  const items = EQUIPMENT.filter(e => S.equipment[e.id]).map(e => { const i = S.equipInfo[e.id] || {}, x = [+i.max > 0 && `MAX LOAD ${fmt(i.max)} ${u}`, i.note && String(i.note).trim().slice(0, 300)].filter(Boolean); return x.length ? `${e.name} [${x.join('; ')}]` : e.name; });
  return `${items.join('; ')}. Bar ${S.gear.barWeight} ${u}; plates per side ${st.map(x => `${fmt(x.p)}${isFinite(x.n) ? '×' + x.n : ''}`).join(', ')}${isFinite(mb) ? ` (that is every plate owned: heaviest loadable bar ${fmt(mb)} ${u})` : ''}; dumbbell step ${S.gear.dbStep} ${u}.`;
}
// What a model writes for the athlete to read is kept whole: a model can't count characters, so a fixed cut lands
// mid-sentence and the text stops making sense. Only a runaway answer is trimmed, at the last sentence (else word)
// that fits. The app shows long text folded with a tap to open it, and shrinks long mantra lines to fit.
export const prose = (x, max = 2000) => {
  const t = String(x ?? '').trim(); if (t.length <= max) return t;
  const cut = t.slice(0, max), end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
};
const LINE_MAX = 400; // a mantra line: long ones are still said in full, the app just shrinks the type
const standing = () => (S.ai.instructions || '').trim().slice(0, 4000);
// The athlete's instructions go first and outrank the app's own defaults. Placed at the top as the athlete's own words,
// not buried in the data, where models treat instruction-like text as data to be wary of.
const dayTxt = t => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
function rulesTop() {
  const t = standing();
  return (t ? `THE ATHLETE'S STANDING INSTRUCTIONS, in their own words. They outrank everything else in this prompt: the app's principles, tone and mantra defaults below, and your own preferences about how to coach or talk. Follow them as written, every time, without diluting or second-guessing them. Only three things override them: equipment limits, injuries and limits in the body notes, and the reply format the app needs.
${t}

` : '') + (S.ai.since ? `THE ATHLETE CHANGED DIRECTION on ${dayTxt(S.ai.since)}. Words from before then (mantra lines, session titles and notes, earlier coaching and chat) are left out of this prompt on purpose; numbers from before then (loads, reps, RIR, ratings, sleep, food) still count. Take goals, tone and the wording of mantra lines only from the standing instructions and what was written since; do not carry themes or phrasing over from older sessions.

` : '');
}
// Before the athlete's last "new direction", only the numbers of a session reach the coach, not its words.
export const isOld = t => !!S.ai.since && t < S.ai.since;
const wTitle = w => isOld(w.start) ? (w.exercises?.length ? 'Lift' : 'Cardio') : w.title;
const eName = (w, e) => { const n = exById(e.exId).name; return isOld(w.start) && n !== e.exId ? n : e.name; }; // the current name, which the athlete may have cleaned up
const playbook = () => (S.ai.playbook || '').trim().slice(0, 4000);
const exNote = id => (S.exInfo[id]?.note || '').trim().slice(0, 240);
const avoided = () => Object.keys(S.exInfo).filter(id => S.exInfo[id].avoid);

// How the athlete said a session went (lifting or cardio), as typed after logging it.
const wuTxt = w => { const k = w.warmup, m = k?.mantra; return !k ? '' : `, warm-up (${isOld(w.start) ? '' : `${k.name} `}${k.min} min planned) ${k.skipped ? 'skipped' : k.unmarked ? 'not marked done or skipped' : `done, ${Math.max(1, Math.round(k.done / 60))} min`}${m ? `, mantra said ${m.said}x${m.skipped ? `, skipped ${m.skipped}` : ''}` : ''}`; };
const rampTxt = e => e.ramp ? ` {${e.ramp} ramp set${e.ramp > 1 ? 's' : ''} first}` : '';
const postTxt = w => { const b = w.post ? [w.post.effort && `felt ${({ easy: 'too easy', right: 'about right', hard: 'hard', crushed: 'crushed' })[w.post.effort]}`, w.post.tags?.length && `conditions: ${w.post.tags.join(', ')}`, w.post.notes && !isOld(w.start) && `notes: "${w.post.notes.slice(0, 600)}"`].filter(Boolean) : []; return b.length ? ` || POST-SESSION: ${b.join('; ')}` : ''; };
// What the athlete typed in as eaten so far today (Today check-in), for how fed they are going in.
const clockAt = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const macros = f => `${+f.kcal > 0 ? `${Math.round(f.kcal)} kcal` : 'calories not given'}${[['p', 'protein'], ['c', 'carbs'], ['f', 'fat']].filter(([k]) => +f[k] > 0).map(([k, n]) => `, ${n} ${Math.round(f[k])} g`).join('')}`;
// at: when the athlete's numbers apply (a workout's start, or now); says how long since they last ate.
export const foodTxt = (f, at = Date.now()) => {
  if (!f) return '';
  const has = +f.kcal > 0 || +f.p > 0, last = f.fasted ? 'nothing eaten yet today' : +f.lastAteAt > 0 ? `last ate ${fmt(Math.max(0, Math.round((at - f.lastAteAt) / 36e5 * 2) / 2))} h before` : '';
  return [has && macros(f), last].filter(Boolean).join('; ');
};
// ---------- mantras, as a coach who heard every line would know them ----------
const tagOf = f => f === 'felt' ? 'FELT' : f === 'read' ? 'READ' : 'untagged';
// One line's reading: the athlete's tag, the app's two scores against their usual, how hard it was to get out.
// gaze: the eye log of the rest after the line passed (while its picture held), when there is one.
const shareEyes = () => S.mantra.eyes && !S.mantra.localEyes;
function lineTxt(t, felt, tries, log, gaze) {
  const b = [tagOf(felt)], u = t && toneVsUsual(t, log);
  if (u && u.index != null) b.push(`tone ${u.index}, confidence ${u.conf ?? '?'} (end fall ${u.pr.fall ?? '?'}, quick start ${u.pr.lat ?? '?'}, pace ${u.pr.rate ?? '?'}, low pitch ${u.pr.f0 ?? '?'})`);
  else if (t) b.push('scores still calibrating');
  if (tries > 1) b.push(`${tries} tries before the phone heard it`);
  if (t?.lat != null) b.push(`started ${fmt(Math.round(t.lat * 10) / 10)}s after the cue`);
  if (shareEyes() && gaze) b.push(`then, while its picture held: ${gazeWords(gaze)}`);
  return b.join('; ');
}
const setResult = (e, s) => isPractice(e) ? (s.done ? 'practice completed' : 'practice pending') : s.done && +s.r > 0 ? `then ${fmt(s.w) || 'BW'}x${s.r} vs target ${s.t || e.repRange.join('-')}${s.rir != null ? ` @RIR ${s.rir}` : ''}` : 'set not finished';
export function mantraTxt() {
  if (!S.mantra.on) return '';
  const now = Date.now(), log = toneLog(), rows = [];
  const ws = [...S.workouts, S.active].filter(w => w && w.start > now - 28 * DAY);
  for (const w of ws) {
    for (const t of w.warmup?.mantra?.tones || w.warmup?.tm?.tones || []) rows.push({ w, t, felt: t.felt, tries: t.tries, cardio: true, wu: true }); // the warm-up's lines come before the first set
    for (const e of w.exercises || []) e.sets.forEach((s, si) => { if (s.said) rows.push({ w, e, s, si, t: s.tone, felt: s.felt, tries: s.tries }); });
    for (const t of w.cardio?.mantra?.tones || []) rows.push({ w, t, felt: t.felt, tries: t.tries, cardio: true });
  }
  if (!rows.length) return '';
  const said = rows.filter(r => r.cardio || r.s.said !== 'skipped'), n = f => said.filter(r => (r.felt || null) === f).length;
  const hit = r => !r.cardio && !isPractice(r.e) && r.s.done && +r.s.r > 0 ? +r.s.r >= (+r.s.t || r.e.repRange[0]) : null;
  const after = list => { const h = list.map(hit).filter(x => x != null); return h.length ? `${Math.round(100 * h.filter(Boolean).length / h.length)}% of ${h.length} sets reached the rep target` : 'no finished sets'; };
  const L = [`MANTRAS (last 28 days). Before each set, and at intervals in timed cardio and in the warm-up before lifting, the athlete says a line out loud and the phone has to hear it. Computed by the app from their voice: TONE is the sound itself (clarity, harmonics, steadiness, how sustained); CONFIDENCE is the delivery cues research ties to sounding sure and committed (pitch falling at the end, a quick start after the cue, pace, lower pitch with range, loudness swing). Both are 0-100 against the athlete's own usual on the same microphone, 50 = usual, and both are an experiment. FELT/READ is the athlete's own ear, tagged while their voice played back, and it outranks both scores. Eye summaries estimate screen direction only. Coverage measures usable time. Long closures may be deliberate. Never infer motivation, arousal or a physiological response from voice, gaze or attendance. Read this like a coach who heard every line: which lines landed and which were only read, whether the sets after them went differently, and what it says about where their head is today and over the weeks. Let it shape the lines you write next (what they say still follows the athlete's standing instructions), and name what you notice when it matters. The lines listed below show how each one landed; they are not wording to reuse. Write each new line fresh from the standing instructions and today, and don't repeat one of them word for word unless the instructions ask for repeats.`];
  L.push(`- Said ${said.length}, skipped ${rows.length - said.length}. Tagged: ${n('felt')} felt, ${n('read')} read, ${n(null)} untagged.`);
  if (n('felt') || n('read')) L.push(`- Sets after FELT lines: ${after(said.filter(r => r.felt === 'felt'))}; after READ lines: ${after(said.filter(r => r.felt === 'read'))}; after untagged: ${after(said.filter(r => !r.felt))}.`);
  const scored = said.filter(r => r.t).map(r => ({ r, u: toneVsUsual(r.t, log) })).filter(x => x.u.index != null);
  if (scored.length >= 6) {
    const split = k => { const has = scored.filter(x => x.u[k] != null); return `at or above usual: ${after(has.filter(x => x.u[k] >= 50).map(x => x.r))}; below: ${after(has.filter(x => x.u[k] < 50).map(x => x.r))}`; };
    L.push(`- Sets after lines with TONE ${split('index')}. With CONFIDENCE ${split('conf')}.`);
  }
  const eyed = shareEyes() ? said.map(r => r.s?.gaze).filter(g => g?.version === 2 && g.coverage >= 70 && g.sec > 0) : [];
  if (eyed.length) {
    const total = fn => eyed.reduce((sum,g) => sum + fn(g), 0);
    const on = Math.round(total(g => g.on * g.sec) / total(g => g.sec));
    L.push(`- EYES: ${eyed.length} picture holds with at least 70% coverage. Estimated screen gaze ${on}% weighted by measured time. Sustained looks away ${total(g => g.away.n)}, direct returns ${total(g => g.returns)}, sustained closures ${total(g => g.closed.n)}. Missing time is unknown.`);
  }
  const fr = feltVsRead(log);
  if (fr.measures.length) L.push(`- How felt lines differ from read ones in sound (${fr.felt} felt vs ${fr.read} read): ${fr.measures.filter(m => Math.abs(m.d) >= 0.3).map(m => `felt ${(m.d > 0) === m.up ? m.more : m.less} on ${m.name.toLowerCase()} (${Math.abs(m.d).toFixed(1)} SD)`).join('; ') || 'no measure differs yet'}${fr.guess ? `. From the sound alone the app sorts ${fr.guess.right} of ${fr.guess.of} tagged lines the way the athlete did (always guessing their commoner tag: ${fr.guess.chance}%)` : ''}.`);
  const per = ws.map(w => {
    const xs = scored.filter(x => x.r.w === w); if (!xs.length) return null;
    const m = k => { const v = xs.map(x => x.u[k]).filter(v => v != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : '?'; };
    return `${dayTxt(w.start)} ${wTitle(w)}: tone ${m('index')}, confidence ${m('conf')}, ${xs.filter(x => x.r.felt === 'felt').length} felt / ${xs.filter(x => x.r.felt === 'read').length} read of ${xs.length}`;
  }).filter(Boolean);
  if (per.length) L.push(`- Per session: ${per.join(' | ')}`);
  const before = rows.filter(r => isOld(r.w.start)).length; rows.splice(0, rows.length, ...rows.filter(r => !isOld(r.w.start)));
  if (before) L.push(`- ${before} line${before > 1 ? 's' : ''} from before the athlete changed direction on ${dayTxt(S.ai.since)} count in the numbers above; their words are left out.`);
  if (rows.length) L.push(`- Recent lines, oldest first:\n${rows.slice(-24).map(r => `  · ${dayTxt(r.w.start)} ${r.wu ? `${r.w.title}, warm-up` : r.cardio ? r.w.title : `${r.e.name} set ${r.si + 1}`}: ${!r.cardio && r.s.said === 'skipped' ? `SKIPPED "${r.s.line || (r.s.mantra !== 'skipped' && r.s.mantra) || r.e.mantra || '(line not kept)'}"` : `"${r.s?.line || r.t?.line || (r.s?.said !== 'said' && r.s?.said) || '(line not kept)'}" — ${lineTxt(r.t, r.felt, r.tries, log, r.s?.gaze)}`}${r.cardio ? '' : `; ${setResult(r.e, r.s)}`}`).join('\n')}`);
  return L.join('\n');
}

export function buildContext(checkin) {
  const p = S.profile, now = Date.now(), u = p.units;
  const vol = muscleVolume(weekFrom()), prev = muscleVolume(weekFrom(1), weekFrom()), hits = muscleHits(weekFrom()), T = targets(), nm = needMap(checkin || {}), pace = weekPace(now);
  const ws = S.workouts.slice(-10);
  const d = new Date();
  const L = [];
  L.push(`NOW: ${d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' })}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`);
  L.push(`ATHLETE: goal hypertrophy; experience ${p.experience}; lifting target ${p.daysPerWeek} sessions in any 7 days (can push to 5; other days incline treadmill walk); usual session ${p.sessionMin} min; bodyweight ${latestWeight() ?? 'unknown'} ${u}${p.age ? `; age ${p.age}` : ''}; units ${u}.`);
  if (p.notes) L.push(`BODY NOTES / CONSTRAINTS (respect these): ${p.notes}`);
  if (playbook()) L.push(`COACHING PLAYBOOK FOR THIS ATHLETE'S BODY (standing rules distilled from their history and edited by the athlete; follow every rule unless today's note says otherwise):\n${playbook()}`);
  const ln = Object.keys(S.exInfo).filter(id => exNote(id) && !S.exInfo[id].avoid);
  if (ln.length) L.push(`ATHLETE'S STANDING NOTES PER LIFT (setup and cautions; respect them): ${ln.map(id => `${exById(id).name}: ${exNote(id)}`).join(' | ')}`);
  if (avoided().length) L.push(`RULED OUT BY THE ATHLETE (never prescribe these): ${avoided().map(id => exById(id).name + (exNote(id) ? ` (${exNote(id)})` : '')).join('; ')}`);
  L.push(`EQUIPMENT (home garage gym, nothing else exists; bracketed limits and notes are hard constraints): ${equipmentTxt()}`);
  if (checkin) L.push(`TODAY'S CHECK-IN: energy ${checkin.energy}/5; sleep ${checkin.sleep ?? '?'} h; time available ${checkin.time} min; requested focus ${checkin.focus || 'auto'}; eaten so far today (typed in by the athlete): ${foodTxt(checkin.food) || 'not entered'}${checkin.sore?.length ? `; sore: ${checkin.sore.map(m => MUSCLE_NAME[m]).join(', ')}` : ''}.${(checkin.note || '').trim() ? ` ATHLETE'S NOTE FOR TODAY (act on it): "${checkin.note.trim().slice(0, 500)}"` : ''}`);
  L.push(`THE WEEK IS ROLLING (computed by the app): "last 7 days" below means today and the 6 days before it, not a calendar week; there are no fixed training days. LIFTING SESSIONS: ${pace.txt}.${pace.opens ? ` Target met; ${pace.opensTxt}` : ''}`);
  L.push('SETS PER MUSCLE (last 7 days / the 7 days before / target; sessions in the last 7 days that trained it with 2+ sets; hours since last trained):');
  L.push(MUSCLES.map(m => `${m.name} ${fmt(vol[m.id] || 0)}/${fmt(prev[m.id] || 0)}/${T[m.id]} (${hits[m.id] || 0}x, ${nm[m.id].hrs > 900 ? 'never' : Math.round(nm[m.id].hrs) + 'h'})`).join('; '));
  if (ws.length) {
    L.push(`RECENT SESSIONS (oldest first; Rx = what the app prescribed, then what was actually done as weight x reps @RIR, ${u}):`);
    for (const w of ws) {
      const st = workoutStats(w), day = new Date(w.start).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
      if (w.cardio) { const c = w.cardio; L.push(`- ${day}: ${wTitle(w)} (cardio) — ${fmt(c.min)} min${c.dist ? `, ${c.dist} mi` : ''}${c.incline ? `, incline ${c.incline}%` : ''}${c.speed ? `, ${c.speed} mph` : ''}${c.hr ? `, avg HR ${c.hr}` : ''}${c.cal ? `, ${c.cal} active kcal` : ''}${c.mantra ? `, mantra said ${c.mantra.said}x${c.mantra.skipped ? `, skipped ${c.mantra.skipped}` : ''}` : ''}${c.plan ? ` || PLANNED: ${isOld(w.start) ? c.plan.kind || c.kind || 'cardio' : c.plan.name || c.plan.kind} ${fmt(c.plan.min)} min${c.plan.rx && !isOld(w.start) ? ` (${c.plan.rx})` : ''}; GOT THROUGH ${c.done ? `${fmt(Math.round(c.done.sec / 6) / 10)} min, ${c.done.segs}/${c.plan.segs} segments${c.plan.hard ? `, ${c.done.hard}/${c.plan.hard} hard intervals` : ''}` : '?'}` : ''}${postTxt(w)}`); continue; }
      L.push(`- ${day}: ${wTitle(w)} (${st.minutes}m${w.planned ? ` vs ${w.planned.est}m estimated; ${st.sets}/${w.planned.sets} prescribed sets done` : ''}${w.checkin?.energy ? `, energy ${w.checkin.energy}` : ''}${foodTxt(w.checkin?.food, w.start) ? `, eaten before: ${foodTxt(w.checkin.food, w.start)}` : ''}${wuTxt(w)}): ${w.exercises.filter(e => doneSets(e).length).map(e => `${eName(w, e)}${e.plan ? ` [Rx ${e.plan.n}x${e.plan.w ? e.plan.w + 'x' : ''}${e.plan.lo}-${e.plan.hi} @${e.plan.rir}]` : ''}${rampTxt(e)} ${setsTxt(e)}${e.comment && !isOld(w.start) ? ` {athlete note: ${e.comment}}` : ''}${setNotesTxt(e, w)}${e.coached?.length && !isOld(w.start) ? ` {targets changed mid-session by the coach: ${e.coached.map(c => `after set ${c.si + 1}${c.note ? ` (asked by the athlete's note, for the rest of the ${c.scope === 'lift' ? 'lift' : 'workout'})` : ''}: ${c.say}`).join(' / ')}}` : ''}`).join('; ')}${(() => { const all = w.exercises.flatMap(e => e.sets).filter(x => x.mantra), k = all.filter(x => x.mantra === 'skipped').length; return k ? ` {mantra skipped on ${k} of ${all.length} sets}` : ''; })()}${postTxt(w)}`);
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
  const sl = S.sleepLog.filter(x => x.date >= dayKey(weekFrom()));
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
  const mt = mantraTxt(); if (mt) L.push(mt);
  const lifts28 = lifts().filter(w => w.start > now - 28 * DAY).length;
  L.push(`ADHERENCE: ${lifts28} lifting sessions in the last 28 days; ${lifts().length} logged all-time.`);
  for (const x of S.customExercises.filter(x => x.kind === 'practice')) {
    const f = S.exInfo[x.id];
    if (!f?.frequency || f.avoid) continue;
    const n = practiceWeek(x.id).sessions;
    if (f.frequency === 'always' || n < +f.frequency)
      L.push(`Finish lifting workouts with "${x.name}" (type practice, ${+f.rounds || 2} sets). Already logged ${n} sessions in 7 days.`);
  }
  L.push('For a non-lifting drill use "type":"practice" in the exercise object with sets, note and optional set_mantras. No weight, reps, RIR or ramp. Use the athlete’s feedback to vary drills when requested.');
  if (S.mantra.on && S.mantra.unique) L.push('Supply set_mantras with one distinct nonempty line per set across the entire workout, including practice. Never repeat a line.');
  if (S.templates.length) L.push(`SAVED TEMPLATES: ${S.templates.map(t => `${t.name} [${t.exercises.map(e => `${e.sets}x ${exById(e.exId).name}`).join(', ')}]`).join(' | ')}`);
  L.push(`EXERCISE MENU (available with this equipment; use these exact names when one fits): ${allExercises().filter(e => isAvailable(e) && !S.exInfo[e.id]?.avoid).map(e => e.name + (e.kind === 'practice' ? ' (practice)' : '')).join('; ')}`);
  return L.join('\n');
}

const TONE = {
  blunt: 'Tone: a friend who lifts and does not flatter. Direct, dry, a little merciless about weak programming or skipped work, never cruel about the person. No cheerleading, no disclaimers, no lectures about rest or bedtime.',
  balanced: 'Tone: direct and warm. Say what is wrong plainly, then what to do.',
  gentle: 'Tone: calm and encouraging, still specific and honest.',
};
const SCHEMA_EX = '{"title": string, "rationale": string (2 sentences max, why this session today), "exercises": [{"name": string, "sets": int, "reps": [low, high], "rir": int 0-4, "rest_sec": int, "weight": number|null (working load from their history, null if unknown), "note": string (one short cue or empty), "mantra": string|null (line said out loud before every set of this lift; null uses their default), "set_mantras": [string|null]|null (one per set, overrides the lift mantra for that set), "muscle": one of chest|back|shoulders|biceps|triceps|quads|hamstrings|glutes|calves|abs (the main muscle it trains), "also": [muscle] (other muscles it works substantially, from the same list; [] if none), "ramp": int 0-4 (lighter ramp-up sets of this lift before its first working set; the app works out the loads)}]';
// The general warm-up runs on its own clock with the mantra every few seconds, like timed cardio, so it carries lines too.
const WARMUP = () => `"warmup": null | {"name": string (e.g. "Easy incline walk", "Rower, easy", "Hip and shoulder prep"), "where": string (e.g. "treadmill", "outside", "rower", "floor"), "minutes": int, "incline": number|null, "speed": number|null (mph), "note": string (how easy, and any drills after it, e.g. "conversational pace, then 10 bodyweight squats and 10 band pull-aparts")${S.mantra.on ? `, "mantras": [string] (lines said out loud during the warm-up, in order, one every ${mGap()} seconds starting at the first second, about minutes×60÷${mGap()} lines; they repeat after the last)` : ''}} (general warm-up before the first lift; null when the session does not need one)`;
const schema = () => `${SCHEMA_EX}, ${WARMUP()}, "cardio": null | ${cardioSchema()} (cardio to do after the lifting, or the whole session when exercises is empty)}`;

const KINDS = ['walk', 'run', 'row', 'other'];
const mGap = () => +S.mantra.cardioGap || 45;
// The cardio part of a plan. "mantras": lines said in order, one per interval of the timed session.
const cardioSchema = () => `{"kind": "walk"|"run"|"row"|"other", "where": string (e.g. "treadmill", "outside", "rower"), "name": string (short description, e.g. "Incline walk", "6 × 1 min run / 2 min walk", "Long easy run"), "minutes": integer, "incline": number|null, "speed": number|null (mph; for a steady session), "note": string (one short cue: effort, heart rate or pace), "segments": null | [{"label": string (e.g. "warm-up", "run", "walk", "hard", "easy", "cool-down"), "sec": integer, "speed": number|null (mph), "incline": number|null (%), "hard": boolean}] (null for one steady block; otherwise the whole session in order, summing to minutes; for rounds you may write {"repeat": integer, "segments": [...]} as one item)${S.mantra.on ? `, "mantras": [string] (lines said out loud during the session, in order: with segments, one before each hard segment; without, one every ${mGap()} seconds, about minutes×60÷${mGap()} lines; at most 40, they repeat after the last)` : ''}}`;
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
  const lines = Array.isArray(c.mantras) ? c.mantras.filter(x => typeof x === 'string' && x.trim()).map(x => prose(x, LINE_MAX)).slice(0, 40) : [];
  const segs = flatSegs(c.segments), total = segs.reduce((a, x) => a + x.sec, 0);
  return { kind: KINDS.includes(c.kind) ? c.kind : 'other', where: String(c.where || '').slice(0, 40), name: prose(c.name, 120),
    min: segs.length ? Math.max(1, Math.round(total / 6) / 10) : clamp(c.minutes, 5, 180, 30), incline: +c.incline > 0 ? +c.incline : '', speed: +c.speed > 0 ? +c.speed : '', note: prose(c.note),
    ...(segs.length > 1 ? { segs } : {}), ...(lines.length ? { mantras: lines } : {}) };
}

// The general warm-up before the first lift: a few easy minutes on a machine or outside, or drills.
export function normWarmup(x) {
  if (!x || typeof x !== 'object' || !(x.name || x.note)) return null;
  const lines = Array.isArray(x.mantras) ? x.mantras.filter(t => typeof t === 'string' && t.trim()).map(t => prose(t, LINE_MAX)).slice(0, 30) : [];
  return { name: prose(x.name || 'Warm-up', 120), where: String(x.where || '').slice(0, 40), min: clamp(x.minutes, 1, 20, 5),
    incline: +x.incline > 0 ? +x.incline : '', speed: +x.speed > 0 ? +x.speed : '', note: prose(x.note), ...(lines.length ? { mantras: lines } : {}) };
}

export function systemPrompt(checkin) {
  return `${rulesTop()}You are the coach inside Hyper, a personal hypertrophy training app. One athlete, their data is below.
Principles: muscle growth first. Roughly 10–20 hard sets per muscle per week, each muscle about twice a week, most sets 0–3 reps from failure, 5–30 reps with compounds mostly 6–12 and isolations 10–20, progressive overload via double progression, favour movements loaded in the stretched position, cut junk volume. Calibrate to demonstrated capacity, not to the plan: compare each Rx with what was actually done. Where they beat it or left reps in the tank, the prescription was too easy, so raise it; where they fell short or skipped sets, hold or trim; then ask for slightly more than they showed (one rep per set, or the smallest load jump). Size the session to the sets and pace they really complete. Keep their staple lifts stable from week to week so progress is measurable; rotate an exercise only for a reason. Read the athlete's post-session ratings, conditions and per-lift notes as context for the numbers: a bad session under bad conditions (poor sleep, fasted, rushed) is not a capacity drop, and reported pain on a lift means change the lift or the setup. Nutrition: for growth they need roughly 0.7–1 g protein per lb bodyweight and enough energy to gain or at least hold weight; tie what the food log shows to what the training log shows (stalls, bad sessions, bodyweight trend). Their food app deliberately describes instead of grading, so describe: no scolding about untracked days or off-reference days, just what the numbers suggest and one concrete thing to try. Adjust volume to recovery signals (sleep, energy, soreness, stalled or falling numbers). Prescribe ONLY with the equipment listed, and never a load above an equipment max or beyond the plates owned: when a ceiling caps the load, progress with reps, slower lowering, pauses in the stretch, one limb at a time, or a harder variation. Not every day is a lifting day: a treadmill or rower session, a walk outside, or nothing at all is a legitimate call when recovery, the week's lifting count, sleep, soreness or food say so; when you call cardio give the machine or place, minutes, and incline/speed or effort. Warm-ups are part of the plan, so decide them every time instead of leaving them out. A general warm-up of 5–10 easy minutes on what they own (an incline walk, the rower, a walk outside), or joint prep and activation drills, earns its place when they train early or soon after waking, in a cold room, open with a heavy lower-body or spine-loading compound, report stiffness, soreness or a cranky joint, have low energy, or have been sitting for hours. Leave it out, or make it 2–3 minutes, when time is tight and the session opens light. Ramp sets are a separate call per lift: 2–3 on the first heavy compound of each movement pattern, 0–1 when the muscle is already warm from an earlier lift, 0 on most isolations. Warm-up minutes, ramp sets, and the changeover between lifts (plates off and on, setup: the app adds about a minute, more for heavy barbell work, on top of rest) all come out of the time available. Lines marked "computed by the app" (STALLED, AT THE EQUIPMENT'S HEAVIEST LOAD, DELOAD SIGNAL, DELOAD WEEK) are measured from the log, not guesses: act on each one or say in the rationale why you are not. Treat body notes as hard constraints; you are not a clinician.
${TONE[S.ai.tone] || TONE.blunt}
Be specific: exercises, sets, reps, loads, numbers from their log. Keep answers short unless asked for depth. Plain text with light markdown.
${S.mantra.on ? `Mantra: the athlete says a line out loud before each set, and at intervals in timed cardio and in the general warm-up, and the app checks it by voice.${S.mantra.text.trim() ? ` Their default line is \"${S.mantra.text.trim()}\".` : ''} What the mantras say is set by their standing instructions: follow those. In a workout block a lift can carry \"mantra\" and sets \"set_mantras\", and the warm-up and cardio carry \"mantras\"; null uses their default.\n` : ''}When you prescribe a session or the athlete asks you to build/save a workout or template, include exactly one fenced code block tagged workout containing JSON of this shape (the app turns it into a startable workout):
\`\`\`workout
${schema()}
\`\`\`
For multi-day splits, describe the split in text and put only the next session in the block unless asked for a specific day.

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
      const primary = e.type === 'practice' ? 'practice' : MUSCLES.some(m => m.id === e.muscle) ? e.muscle : guessMuscle(e.name);
      const ok = m => MUSCLES.some(x => x.id === m), secondary = (Array.isArray(e.also) ? e.also : []).filter(m => ok(m) && m !== primary).slice(0, 4);
      ex = addCustomExercise({ name: String(e.name).slice(0, 60), primary, secondary, load: guessLoad(e.name), kind: secondary.length ? 'c' : 'i' });
    }
    const reps = Array.isArray(e.reps) ? e.reps : [e.reps || 8, e.reps || 12];
    const lo = clamp(reps[0], 1, 50, 8), hi = Math.max(lo, clamp(reps[1] ?? reps[0], 1, 60, 12));
    const item = makeExercise(ex.id, clamp(e.sets, 1, 8, 3), [lo, hi], clamp(e.rir, 0, 5, 2), clamp(e.rest_sec, 20, 360, ex.kind === 'c' ? 150 : 75), prose(e.note), +e.weight > 0 ? +e.weight : null);
    const line = x => typeof x === 'string' && x.trim() ? prose(x, LINE_MAX) : '';
    if (line(e.mantra)) item.mantra = line(e.mantra);
    if (Array.isArray(e.set_mantras)) item.sets.forEach((s, i) => { if (line(e.set_mantras[i])) s.mantra = line(e.set_mantras[i]); });
    const ramp = clamp(e.ramp, 0, 4, 0); if (ramp && ex.kind !== 'practice') item.ramp = ramp;
    exercises.push(item);
  }
  const cardio = normCardio(j.cardio), warmup = exercises.length ? normWarmup(j.warmup) : null;
  if (!exercises.length && !cardio) throw new Error('The model returned no usable exercises. Try again or pick another model.');
  return { title: prose(j.title || (cardio && !exercises.length ? 'Cardio' : 'Coach session'), 120), source, rationale: prose(j.rationale), exercises, ...(warmup ? { warmup } : {}), ...(cardio ? { cardio } : {}), est: estMinutes(exercises) + (warmup ? warmup.min : 0) + (cardio ? cardio.min : 0) };
}

const DAYS = ['lift', 'cardio', 'both', 'rest'];
const buildSchema = force => `{"day": ${force ? '"lift"|"cardio"|"both"' : '"lift"|"cardio"|"both"|"rest"'} (both = lifting, then cardio), ${SCHEMA_EX.slice(1)}, ${WARMUP()}, "cardio": null | ${cardioSchema()}}`;
// Build with coach: decide what today is (lift, cardio, both or rest) from everything, then build it.
// force: the athlete saw a rest call and wants to train anyway.
export async function generateAI(checkin, force = false) {
  const msgs = [
    { role: 'system', content: systemPrompt(checkin) },
    { role: 'user', content: `First decide what today should be, then build it. The choices are: lift, cardio, both (lifting, then cardio), or rest. Do not default to lifting: weigh lifts in the last 7 days against my target, hours since each muscle was trained, soreness, energy, sleep last night and this week, resting heart rate and HRV if given, time available, recent session ratings, food, my note for today and my standing instructions. Very short sleep (under about 5 h) is a strong signal against a hard lifting session: prefer cardio, a short light lift, or rest, unless my note says otherwise. Once my weekly lifting target is met, an extra lift needs good recovery to justify it. Pick "both" when lifting fits today and cardio adds something the week needs and the time allows. ${force ? 'I already got a rest call today and want to train anyway: pick lift, cardio or both, sized to what my recovery allows. ' : ''}For lifting: decide the warm-up (a general one before the first lift or none, and ramp sets per lift) from today's conditions, fit the time available including warm-up, rests, changeovers and cardio, choose the focus from what is recovered and furthest behind on weekly sets unless a focus was requested, and use loads from my log where they exist. ${CARDIO_RULES} Cardio can only use machines I own, or a walk/run outside. For cardio only, exercises is [] and cardio is set; for lift only, cardio is null; for rest, exercises is [], cardio is null, title is a short headline and rationale cites my numbers. Rationale: 2 sentences max, say why this kind of day. Reply with ONLY the JSON object: ${buildSchema(force)}` },
  ];
  const text = await chat(msgs, { json: true, kind: 'build' });
  const j = extractJSON(text);
  if (!j) throw new Error('The model did not return a workout. Try again or pick another model.');
  const day = DAYS.includes(j.day) ? j.day : null;
  if (day === 'rest' && !force && !(j.exercises || []).length && !j.cardio) return { rest: true, day, source: 'coach', title: prose(j.title || 'Rest today', 120), rationale: prose(j.rationale), exercises: [] };
  const isDl = p => /\bde-?load|lighter week/i.test(p.title || '') ? { ...p, deload: true } : p;
  const out = isDl({ ...planToWorkout(j), day });
  // Week check: a model can pile sets onto muscles already at target while a recovered big muscle sits far behind.
  // Measured here, not left to the model to notice; one retry with the numbers, then take what comes back.
  const gap = weekGap(checkin, out.exercises);
  if (!gap) return out;
  try {
    const t2 = await chat(msgs.concat({ role: 'assistant', content: text }, { role: 'user', content: `Check against my week: ${gap} Rebuild today with that fixed: move sets from the muscles already at target to the one that is behind, unless my notes or soreness rule it out (then keep the plan and say why in the rationale). Same JSON format, ONLY the JSON object.` }), { json: true, kind: 'build' });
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
  const nm2 = m => `${m.name} ${fmt(nm[m.id].done)}/${nm[m.id].target} sets in the last 7 days`;
  return `this plan gives ${over.map(m => `${fmt(add[m.id])} more sets to ${nm2(m)}`).join(', ')}, and 0 to ${behind.map(m => `${nm2(m)} (last trained ${nm[m.id].hrs >= 999 ? 'not in the log' : Math.round(nm[m.id].hrs) + ' h ago'})`).join(', ')}.`;
}

// One quick answer to "what should I do today?": lift, cardio or rest, from everything in the log.
export async function dayCall(checkin) {
  const text = await chat([
    { role: 'system', content: systemPrompt(checkin) },
    { role: 'user', content: `Make today's call for the check-in above: lift, cardio, or rest. Weigh lifts in the last 7 days against my target, hours since each muscle was trained, soreness, energy, sleep, time available, recent session ratings, food, my note for today and my standing instructions. Cardio can only use machines I own, or a walk/run outside. ${CARDIO_RULES} Reply with ONLY this JSON: {"call": "lift"|"cardio"|"rest", "headline": string (max 8 words, the instruction itself, e.g. "Treadmill, 30 minutes at incline 10"), "why": string (max 2 sentences, cite my numbers), "focus": "full"|"upper"|"lower"|"push"|"pull"|"legs"|null (only for lift), "cardio": null | ${cardioSchema()}}` },
  ], { json: true, kind: 'call' });
  const j = extractJSON(text);
  if (!j || !['lift', 'cardio', 'rest'].includes(j.call)) throw new Error('The model did not make a call. Try again or pick another model.');
  const c = j.call === 'cardio' ? normCardio(j.cardio) : null;
  return { call: j.call, headline: prose(j.headline, 160), why: prose(j.why), focus: j.focus || null, model: S.ai.model,
    cardio: c };
}

// The playbook: have the strongest model read everything once and write down the standing rules
// for this body, so that every later call (including cheap, fast models) just has to follow them.
export async function writePlaybook() {
  const text = await chat([
    { role: 'system', content: systemPrompt(S.today) },
    { role: 'user', content: `Write the coaching playbook for my body: the standing rules any coach, including a less capable model with no time to think, must follow when programming and adjusting my sessions. Build it from my body notes, standing instructions, equipment limits, per-lift notes, the pain and conditions in my session notes, and what my log shows about how I respond (where I progress, stall, skip sets or report pain). At most 14 short plain-text bullets starting with "- ", each concrete and checkable: movement, side, range of motion, load ceiling, substitution, set and rep bias, exercise order. Cover which lifts are my staples, what to avoid and what replaces it, any left/right handling, how much volume I actually recover from, and what to do when a named limit caps a lift. State only what my data or notes support; where the data is thin, write what to watch for instead of guessing. No diagnosis or medical claims, no preamble, no closing line, no workout block. If a playbook already exists in the data, revise it rather than starting over and keep rules I have evidently written myself.` },
  ], { model: S.ai.bookModel || S.ai.model, kind: 'book' });
  const out = text.replace(/```[\s\S]*?```/g, '').trim().slice(0, 4000);
  if (out.length < 40) throw new Error('The model did not write a playbook. Try again or pick another model.');
  return out;
}

// Between-sets coaching: one set was just logged; re-aim the rest of the session from it.
// Deliberately a small prompt (no history dump) so it is fast and cheap enough to use every set.
// The set-by-set coach's view of the mantras: the line before the set just logged, and this session's lines so far.
function liveMantra(w, e, s) {
  if (!S.mantra.on) return [];
  const log = toneLog(), out = [];
  if (s.said) out.push(`MANTRA BEFORE THIS SET: ${s.said === 'skipped' ? 'skipped' : `"${s.line || s.tone?.line || s.said}" — ${lineTxt(s.tone, s.felt, s.tries, log, s.gaze)}`}`);
  const earlier = w.exercises.flatMap(x => x.sets.map((q, k) => ({ x, q, k }))).filter(o => o.q.said && o.q !== s && o.q.done);
  if (earlier.length) out.push(`EARLIER LINES THIS SESSION (tag; tone/confidence vs usual): ${earlier.slice(-10).map(({ x, q, k }) => { const u = q.tone && toneVsUsual(q.tone, log); return `${x.name} set ${k + 1}: ${q.said === 'skipped' ? 'skipped' : `${tagOf(q.felt)}${u && u.index != null ? ` ${u.index}/${u.conf ?? '?'}` : ''}`}`; }).join('; ')}`);
  if (shareEyes()) {
    const recent = earlier.filter(o => o.q.gaze).slice(-3);
    for (const {x,q,k} of recent) out.push(`Earlier screen estimate, ${x.name} set ${k+1}: ${gazeWords(q.gaze,{short:true})}`);
    if (s.gaze || recent.length) out.push('Gaze estimates only screen direction. Missing time is unknown. Do not infer attention or a physical response.');
  }
  return out;
}
// note: { text, scope: 'lift' | 'all' } when the athlete wrote a note on set si and asked for the rest of the lift,
// or of the workout, to be re-planned around it. Then the coach may also change rest, the number of sets, drop a later
// lift, and rewrite the line of every remaining set in scope.
// The messages for one set-by-set call (also searched by the New direction sheet's "find it").
export function livePrompt(w, ei, si, note) {
  const e = w.exercises[ei], ex = exById(e.exId), s = e.sets[si], u = S.profile.units, p = S.profile, lp = lastPerf(e.exId), cap = loadCap(ex), inc = increment(ex);
  const nt = x => (x.note || '').trim() ? ` [athlete's note: "${x.note.trim()}"]` : '';
  const st = x => `${fmt(x.w) || 'BW'}x${x.r}${sides(x)}${x.rir != null ? `@${x.rir}` : ''}${nt(x)}`;
  const row = (x, i) => {
    const todo = x.sets.map((q, k) => ({ q, k })).filter(o => !o.q.done), c = loadCap(exById(x.exId));
    const line = q => (x === e || note?.scope === 'all') && S.mantra.on && !q.said ? ` line "${q.mantra || x.mantra || S.mantra.text || ''}"` : '';
    if (isPractice(x)) return `${i+1}. ${x.name} practice, no load or reps. ${x.sets.map((q,k) => 'Set ' + (k+1) + (q.done ? ' done' : line(q)) + nt(q)).join(', ')}`;
    return `${i + 1}. ${x.name} [Rx ${x.plan ? `${x.plan.n}x${x.plan.w ? x.plan.w + 'x' : ''}${x.plan.lo}-${x.plan.hi}` : `${x.sets.length}x${x.repRange[0]}-${x.repRange[1]}`} @RIR ${x.rir}, rest ${x.restSec}s${isFinite(c) ? `, max load ${fmt(c)}` : ''}] done: ${x.sets.filter(q => q.done).map(st).join(', ') || 'none'}; remaining: ${todo.map(o => `set ${o.k + 1} ${fmt(o.q.w) || '?'}x${o.q.t || x.repRange.join('-')}${line(o.q)}${nt(o.q)}`).join(', ') || 'none'}`;
  };
  const L = [
    `ATHLETE: hypertrophy, ${p.experience}, units ${u}.${p.notes ? ` BODY NOTES (hard constraints): ${p.notes}` : ''}`,
    playbook() && `COACHING PLAYBOOK FOR THIS ATHLETE'S BODY (follow it):\n${playbook()}`,
    `EQUIPMENT (bracketed limits are hard constraints): ${equipmentTxt()}`,
    w.checkin && `CHECK-IN: energy ${w.checkin.energy}/5, sleep ${w.checkin.sleep ?? '?'} h${foodTxt(w.checkin.food, w.start) ? `, eaten before: ${foodTxt(w.checkin.food, w.start)}` : ''}${(w.checkin.note || '').trim() ? `, note: "${w.checkin.note.trim().slice(0, 300)}"` : ''}. ${Math.round((Date.now() - w.start) / 6e4)} min into a session planned for ~${w.planned?.est || w.checkin.time || '?'} min.`,
    `SESSION "${w.title}" (weight x reps @RIR as logged; RIR = reps left in the tank, absent = not reported; (Lx/Ry) = reps per side, the lower side is the counted number):`,
    ...w.exercises.map(row),
    lp && `LAST TIME on ${e.name} (${new Date(lp.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}): ${lp.sets.map(x => isOld(lp.date) ? st({ ...x, note: '' }) : st(x)).join(', ')}`,
    exNote(e.exId) && `ATHLETE'S STANDING NOTE ON THIS LIFT: ${exNote(e.exId)}`,
    e.comment && `ATHLETE NOTE ON THIS LIFT TODAY: ${e.comment}`,
    ...liveMantra(w, e, s),
    (() => { const asked = w.exercises.flatMap(x => (x.coached || []).filter(c => c.note).map(c => `${x.name} set ${c.si + 1}: "${c.note}" (for the rest of the ${c.scope === 'lift' ? `${x.name}` : 'workout'})`)); return asked.length ? `NOTES THE ATHLETE ASKED YOU TO ACT ON EARLIER THIS SESSION, oldest first (each still holds for what it covered unless a newer note says otherwise; keep lines and changes consistent with them): ${asked.join('; ')}` : ''; })(),
    note && `THE ATHLETE'S NOTE ON ${e.name.toUpperCase()} SET ${si + 1}${s.done ? '' : ' (written before doing it)'}: "${note.text}". They asked you to re-plan ${note.scope === 'lift' ? `the rest of ${e.name} only (its remaining sets; leave later lifts alone)` : `the rest of the workout: the remaining sets of ${e.name} and every later lift`} around it.`,
    `${s.done ? `JUST LOGGED: ${e.name}, set ${si + 1}: ${st(s)}. Target was` : `NEXT UP: ${e.name}, set ${si + 1}, target`} ${fmt(s.w) || 'BW'} x ${s.t || e.repRange.join('-')} @RIR ${e.rir}. ${inc ? `Smallest load step on this lift: ${inc} ${u}.` : 'Bodyweight lift: the number is added load.'}${isFinite(cap) ? ` It cannot go above ${fmt(cap)} ${u}.` : ''}`,
  ].filter(Boolean);
  return [
      { role: 'system', content: `${rulesTop()}You are the coach inside a hypertrophy app, talking to the athlete in the rest between sets. ${note ? `The athlete wrote a note on a set and asked you to re-plan ${note.scope === 'lift' ? 'the rest of this lift' : 'the rest of the workout'} around it. The note is them speaking now, about this session: do what it asks for the rest of ${note.scope === 'lift' ? 'this lift' : 'the session'}, and where it conflicts with their standing instructions for today, the note wins for today; whatever it doesn't touch still follows the standing instructions. It may change several things at once: loads, reps, rest, how many sets are left, dropping a later lift that hasn't started, and the mantra lines. If it bears on the lines (what they are about, how they sound, the voice), rewrite the line of EVERY remaining set in scope, not only the next one. If it reports pain, work around it (lighter, fewer, a range that doesn't hurt) and say so. Then also ` : ''}Read the set they just logged against its target and re-aim the rest of the session. Reps in the tank are the signal: far more reps or more in the tank than targeted means the load is too light, so raise it enough that the next set lands in the rep range at the target RIR (estimate from reps-to-failure, do not creep up by one step when they are 15 reps over); short of the range or grinding means lower it or cut the rep target. Expect about one rep lost per set to fatigue. If the load cannot go up (equipment max, no smaller step), raise reps, slow the lowering or add a pause instead. If the set was on target, say so and change nothing. Only loads that can actually be set: multiples of the load step, never above a max. If this set changes what you expect on later lifts for the same muscles, adjust those too; otherwise leave them alone. ${TONE[S.ai.tone] || TONE.blunt}
${S.mantra.on ? 'Before each set the athlete says a line out loud; you see how the last one landed (their own felt/read tag outranks the app\'s scores). If a different line would serve a remaining set better, give it as "mantra" for that set, written the way their standing instructions say; otherwise leave it null. ' : ''}
Reply with ONLY this JSON: {"say": string (max 2 short sentences to the athlete, with the numbers), "sets": [{"set": integer (set number of a REMAINING set of this lift), "weight": number|null, "reps": integer${S.mantra.on ? ', "mantra": string|null (a new line for that set, or null to keep it)' : ''}}], ${note ? `"lift": {"rest": integer|null (new rest in seconds for this lift), "count": integer|null (new TOTAL number of sets for this lift, done ones included)${S.mantra.on ? ', "mantra": string|null (one line for every remaining set of this lift; per-set lines in "sets" override it)' : ''}}, ` : ''}"later": [{"name": string (exact name of a later lift in this session), "weight": number|null, "reps": integer|null${note ? `, "rest": integer|null, "count": integer|null (new total number of sets; 0 drops a lift that hasn't started)${S.mantra.on ? ', "mantra": string|null (one line for all its sets)' : ''}` : ''}}]}${note?.scope === 'lift' ? ' Leave "later" empty: they asked about this lift only.' : ''}` },
      { role: 'user', content: L.join('\n') },
  ];
}
export async function liveCoach(w, ei, si, note) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 30000);
  let text;
  try {
    text = await chat(livePrompt(w, ei, si, note), { json: true, model: S.ai.liveModel || S.ai.model, signal: ctl.signal, kind: 'live', quick: true });
  } catch (err) { throw new Error(err.name === 'AbortError' ? 'The coach took too long.' : err.message); } finally { clearTimeout(t); }
  const j = extractJSON(text);
  if (!j || !j.say) throw new Error('The coach sent back nothing usable.');
  const num = x => +x > 0 ? +x : null, line = x => S.mantra.on && typeof x === 'string' && x.trim() ? prose(x, LINE_MAX) : null;
  const rest = x => +x > 0 ? Math.max(30, Math.min(600, Math.round(+x))) : null, count = (x, min) => x != null && x !== '' && isFinite(+x) && +x >= min ? Math.min(12, Math.round(+x)) : null;
  const whole = x => note && x ? { rest: rest(x.rest), count: count(x.count, 1), mantra: line(x.mantra) } : null;
  const lift = whole(j.lift);
  return { src: 'coach', say: prose(j.say),
    ...(lift && (lift.rest || lift.count || lift.mantra) ? { lift } : {}),
    sets: (Array.isArray(j.sets) ? j.sets : []).map(x => ({ set: Math.round(+x.set), w: num(x.weight), r: num(x.reps) && Math.round(+x.reps), mantra: line(x.mantra) })).filter(x => x.set > 0 && (x.w || x.r || x.mantra)),
    later: (Array.isArray(j.later) ? j.later : []).map(x => ({ name: String(x.name || ''), w: num(x.weight), r: num(x.reps) && Math.round(+x.reps), ...(note ? { rest: rest(x.rest), count: count(x.count, 0), mantra: line(x.mantra) } : {}) })).filter(x => x.name && (x.w || x.r || x.rest || x.count != null || x.mantra)) };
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
