// The iPhone app build (a Capacitor shell around these same files): Apple Health, real notifications and
// share-sheet export. In a browser or home-screen web app none of this exists and every call is a no-op.
const C = globalThis.Capacitor;
export const isNative = !!(C?.isNativePlatform?.() && C.registerPlugin);
export const BUILD = globalThis.HYPER_BUILD || '';
const P = {}, plug = n => P[n] || (P[n] = C.registerPlugin(n));
const HOUR = 36e5, dk = d => { d = new Date(d); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// ---------- rest-timer alert that fires with the phone locked or the app in the background ----------
const REST_ID = 4201;
let armed = 0;
export async function restAlert(endMs, title, body) {
  if (!isNative || (endMs || 0) === armed) return;
  armed = endMs || 0;
  try {
    const N = plug('LocalNotifications');
    await N.cancel({ notifications: [{ id: REST_ID }] }).catch(() => {});
    if (armed > Date.now() + 1500) await N.schedule({ notifications: [{ id: REST_ID, title, body, schedule: { at: new Date(armed), allowWhileIdle: true } }] });
  } catch (e) { console.warn('rest alert', e); }
}
// ---------- timed cardio: mantra reminders while the app is in the background or the phone is locked ----------
// One alert when the next mantra is due, then one per interval until the app is opened again. Tapping one opens
// the app, which brings up the picture and the line.
const MANTRA_IDS = Array.from({ length: 12 }, (_, i) => 4300 + i);
export async function mantraAlerts(times, body) {
  if (!isNative) return;
  try {
    const N = plug('LocalNotifications');
    await N.cancel({ notifications: MANTRA_IDS.map(id => ({ id })) }).catch(() => {});
    const due = times.filter(t => t > Date.now() + 1500).slice(0, MANTRA_IDS.length);
    if (due.length) await N.schedule({ notifications: due.map((t, i) => ({ id: MANTRA_IDS[i], title: 'Mantra time', body, schedule: { at: new Date(t), allowWhileIdle: true } })) });
  } catch (e) { console.warn('mantra alert', e); }
}
export async function allowAlerts() { if (!isNative) return false; try { return (await plug('LocalNotifications').requestPermissions()).display === 'granted'; } catch { return false; } }

// ---------- backup export: a web view cannot download a file, so hand it to the share sheet ----------
export async function shareFile(name, text) {
  const { uri } = await plug('Filesystem').writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
  await plug('Share').share({ title: name, files: [uri] });
}

// ---------- Apple Health ----------
const READ = ['weight', 'sleep', 'workouts', 'restingHeartRate', 'heartRateVariability'];
export async function healthConnect() {
  const H = plug('Health'), a = await H.isAvailable();
  if (!a.available) throw new Error(a.reason || 'Apple Health is not available on this device.');
  await H.requestAuthorization({ read: READ });
}

const ASLEEP = new Set(['asleep', 'rem', 'deep', 'light']);
const KIND = { walking: 'walk', hiking: 'walk', running: 'run', runningTreadmill: 'run', trackAndField: 'run', rowing: 'row', rowingMachine: 'row' };
const LIFTING = /strength|weightlifting|coreTraining|benchPress|deadlift|dumbbell|barbell|latPullDown|calisthenics/i;
const words = s => String(s).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, c => c.toUpperCase());

// Pure: turn raw Health samples into what the app stores. Exported so it can be tested without a phone.
export function digestHealth({ weight = [], sleep = [], rhr = [], hrv = [], workouts = [] }) {
  const byDay = new Map();
  for (const s of weight) if (+s.value > 0) byDay.set(dk(s.endDate || s.startDate), +s.value); // samples ascend: last of the day wins
  // Sleep: a night belongs to the day you woke up. Watch and phone both record, so union the intervals instead of summing.
  const nights = new Map();
  for (const s of sleep) {
    if (!ASLEEP.has(s.sleepState)) continue;
    const a = +new Date(s.startDate), b = +new Date(s.endDate); if (!(b > a)) continue;
    const k = dk(b + 6 * HOUR); if (!nights.has(k)) nights.set(k, []); nights.get(k).push([a, b]);
  }
  const sleepOut = [];
  for (const [date, iv] of nights) {
    iv.sort((x, y) => x[0] - y[0]); let total = 0, [cs, ce] = iv[0];
    for (const [a, b] of iv.slice(1)) { if (a <= ce) ce = Math.max(ce, b); else { total += ce - cs; cs = a; ce = b; } }
    total += ce - cs;
    const hours = Math.round(total / HOUR * 10) / 10; if (hours >= 1 && hours <= 16) sleepOut.push({ date, hours });
  }
  const daily = xs => { const m = new Map(); for (const s of xs) if (+s.value > 0) { const k = dk(s.startDate), c = m.get(k) || [0, 0]; c[0] += +s.value; c[1]++; m.set(k, c); } return m; };
  const r = daily(rhr), h = daily(hrv), vitals = [...new Set([...r.keys(), ...h.keys()])].sort().map(date => ({ date, rhr: r.has(date) ? Math.round(r.get(date)[0] / r.get(date)[1]) : null, hrv: h.has(date) ? Math.round(h.get(date)[0] / h.get(date)[1]) : null }));
  const cardio = workouts.filter(w => !LIFTING.test(w.workoutType) && +w.duration >= 300).map(w => {
    const start = +new Date(w.startDate), min = Math.round(w.duration / 6) / 10, mi = +w.totalDistance > 0 ? Math.round(w.totalDistance / 1609.344 * 100) / 100 : 0, kind = KIND[w.workoutType] || 'other';
    return { id: 'hk-' + (w.platformId || start), title: kind === 'run' ? 'Run' : kind === 'row' ? 'Row' : kind === 'walk' ? 'Walk' : words(w.workoutType), start, end: +new Date(w.endDate) || start + w.duration * 1000,
      cardio: { kind, min, dist: mi, incline: 0, speed: mi ? Math.round(mi / min * 600) / 10 : 0, hr: 0, cal: Math.round(+w.totalEnergyBurned || 0) } };
  });
  return { weights: [...byDay].map(([date, kg]) => ({ date, kg })), sleep: sleepOut, vitals, cardio };
}

export async function healthPull(days) {
  const H = plug('Health'), startDate = new Date(Date.now() - days * 24 * HOUR).toISOString(), endDate = new Date().toISOString();
  const read = (dataType, limit) => H.readSamples({ dataType, startDate, endDate, limit, ascending: true }).then(r => r.samples || []).catch(() => []); // a type the user declined just comes back empty
  const [weight, sleep, rhr, hrv, wk] = await Promise.all([read('weight', 2000), read('sleep', 40000), read('restingHeartRate', 2000), read('heartRateVariability', 20000),
    H.queryWorkouts({ startDate, endDate, limit: 2000, ascending: true }).then(r => r.workouts || []).catch(() => [])]);
  return digestHealth({ weight, sleep, rhr, hrv, workouts: wk });
}
