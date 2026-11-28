// Bridge to the Nutrition app. Both apps are served from the same github.io origin,
// so in the same browser this app can read Nutrition's saved state directly.
// Where storage is not shared (separate home-screen installs), a Nutrition backup file does the same job.
import { S, DAY, dayKey, save } from './store.js';

const STATE_KEY = 'nutrition_state_v5', CONFIG_KEY = 'nutrition_openrouter_v1';
export const NUTRITION_URL = '../Nutrition/';
const r0 = x => Math.round(+x || 0);

function summarize(state, source) {
  const days = {}, cutoff = dayKey(Date.now() - 90 * DAY);
  for (const [date, d] of Object.entries(state.days || {})) {
    if (date < cutoff || !d || !Array.isArray(d.entries) || (!d.entries.length && !d.water)) continue;
    const m = d.entries.filter(e => !e.unmeasured);
    const sum = k => r0(m.reduce((a, e) => a + (+e[k] || 0), 0));
    days[date] = { kcal: sum('calories'), p: sum('protein'), c: sum('carbs'), f: sum('fats'), fiber: sum('fiber'), n: d.entries.length, unmeasured: d.entries.length - m.length, water: r0(d.water) };
  }
  const targets = {};
  for (let wd = 0; wd < 7; wd++) {
    const p = (state.profiles || []).find(x => x.id === (state.dayProfiles || {})[wd]);
    if (p?.macros) targets[wd] = { name: p.name, kcal: r0(p.macros.calories), p: r0(p.macros.protein), c: r0(p.macros.carbs), f: r0(p.macros.fats) };
  }
  return { source, at: Date.now(), days, targets };
}

// Refresh from the live Nutrition app if it shares this browser's storage. Returns true if anything changed.
export function syncNutrition() {
  try {
    const raw = localStorage.getItem(STATE_KEY); if (!raw) return false;
    const next = summarize(JSON.parse(raw), 'live');
    const changed = JSON.stringify(next.days) !== JSON.stringify(S.nutrition?.days) || JSON.stringify(next.targets) !== JSON.stringify(S.nutrition?.targets) || S.nutrition?.source !== 'live';
    if (changed) { S.nutrition = next; save(); }
    return changed;
  } catch { return false; }
}
export function importNutritionBackup(text) {
  const j = JSON.parse(text), state = j?.app === 'nutrition' ? j.state : (j?.days && j?.profiles ? j : null);
  if (!state) throw new Error('Not a Nutrition backup file.');
  S.nutrition = summarize(state, 'file');
  return Object.keys(S.nutrition.days).length;
}
export function nutritionKey() { try { return JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}').apiKey || ''; } catch { return ''; } }

export function nutritionView() {
  const n = S.nutrition; if (!n) return null;
  const today = dayKey(), wd = new Date().getDay();
  const last7 = []; for (let i = 0; i < 7; i++) { const k = dayKey(Date.now() - i * DAY); if (n.days[k] && n.days[k].n) last7.push({ date: k, ...n.days[k] }); }
  const measured = last7.filter(d => d.kcal > 0 && d.date !== today) /* today is still in progress */, avg = k => measured.length ? r0(measured.reduce((a, d) => a + d[k], 0) / measured.length) : null;
  return { source: n.source, at: n.at, today: n.days[today] || null, target: n.targets[wd] || null, last7, logged: last7.length, avgKcal: avg('kcal'), avgP: avg('p') };
}
