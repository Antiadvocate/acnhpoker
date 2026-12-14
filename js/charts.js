// Small SVG/HTML charts in one hue (the accent): a line chart with a tap/hover readout, a sparkline, and the
// rep ladder (each session's sets shaded by where the reps landed in the range, so double progression shows).
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dfmt = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const num = v => Math.round(v * 10) / 10;

// Clean axis ticks: steps of 1, 2, 2.5 or 5 × 10^k covering lo..hi in about n steps.
function ticks(lo, hi, n = 3) {
  const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw || 1)), step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || 10 * mag;
  const a = Math.floor(lo / step) * step, b = Math.ceil(hi / step) * step, out = [];
  for (let v = a; v <= b + step / 2; v += step) out.push(+v.toFixed(6));
  return out;
}

// points: [{ t, v, label?, best? }]. best marks a new all-time high at that session: drawn as a filled dot, every
// other session hollow, so progress reads without colour (and the key says so). label shows in the readout.
export function lineChart(points, { unit = '', label = '', key = '' } = {}) {
  if (points.length < 2) return `<div class="empty small">Two or more data points and a trend shows up here.</div>`;
  const W = 340, H = 168, L = 38, R = 44, T = 14, B = 24;
  const xs = points.map(p => p.t), ys = points.map(p => p.v);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (hi - lo < 2) { hi += 1; lo -= 1; }
  const tk = ticks(lo - (hi - lo) * 0.08, hi + (hi - lo) * 0.08); lo = tk[0]; hi = tk[tk.length - 1];
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const X = t => L + (x1 === x0 ? 0.5 : (t - x0) / (x1 - x0)) * (W - L - R);
  const Y = v => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const pts = points.map(p => ({ x: +X(p.t).toFixed(1), y: +Y(p.v).toFixed(1), v: num(p.v), d: dfmt(p.t), l: p.label || '', b: !!p.best }));
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');
  const last = pts[pts.length - 1], dots = pts.length <= 30, mid = pts.length >= 5 ? pts[Math.floor(pts.length / 2)] : null;
  return `<div class="chart" data-pts="${esc(JSON.stringify(pts))}" data-unit="${esc(unit)}">
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}: ${points.length} points from ${pts[0].d} to ${last.d}, latest ${last.v} ${esc(unit)}">
    ${tk.map(v => `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="ax" x="${L - 7}" y="${(Y(v) + 3.5).toFixed(1)}" text-anchor="end">${v.toLocaleString('en-US')}</text>`).join('')}
    <text class="ax" x="${pts[0].x}" y="${H - 6}">${pts[0].d}</text>${mid && mid.x - pts[0].x > 70 && last.x - mid.x > 70 ? `<text class="ax" x="${mid.x}" y="${H - 6}" text-anchor="middle">${mid.d}</text>` : ''}<text class="ax" x="${last.x}" y="${H - 6}" text-anchor="end">${last.d}</text>
    <path class="area" d="${path} L${last.x} ${H - B} L${pts[0].x} ${H - B} Z"/>
    <path class="line" d="${path}"/>
    ${dots ? pts.map(p => `<circle class="pt${p.b ? ' best' : ''}" cx="${p.x}" cy="${p.y}" r="4"/>`).join('') : `<circle class="pt${last.b ? ' best' : ''}" cx="${last.x}" cy="${last.y}" r="4"/>`}
    <text class="end" x="${last.x + 7}" y="${(last.y + 4).toFixed(1)}">${last.v}</text>
    <line class="cross" y1="${T}" y2="${H - B}" x1="-9" x2="-9"/><circle class="hot" r="6" cx="-9" cy="-9"/>
  </svg>${key ? `<div class="ckey">${key}</div>` : ''}<div class="tip" hidden></div></div>`;
}
// The key for the filled/hollow dots of a progression chart.
export const bestKey = '<span><i class="kd best"></i>new best</span><span><i class="kd"></i>other sessions</span>';

// A trend at a glance, no axes: the line and its latest point.
export function sparkline(values, { w = 84, h = 30 } = {}) {
  if (values.length < 2) return '';
  let lo = Math.min(...values), hi = Math.max(...values); if (hi - lo < 1e-6) { hi += 1; lo -= 1; }
  const X = i => 3 + i / (values.length - 1) * (w - 9), Y = v => 4 + (1 - (v - lo) / (hi - lo)) * (h - 8);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" aria-hidden="true"><path d="${d}"/><circle cx="${X(values.length - 1).toFixed(1)}" cy="${Y(values.at(-1)).toFixed(1)}" r="3.5"/></svg>`;
}

// The rep ladder. sessions: [{ t, sets: [{ w, r }], lo, hi }] oldest first. One column per session (newest at the right,
// scrolled into view), one cell per set: the reps, shaded by where they landed in that session's rep range (below it,
// low, high, at the top). The load sits on top of each column, marked when it stepped up or down from the time
// before: reps climbing to the top of the range and then a heavier load is double progression working.
export function ladder(sessions, { unit = '', bw = false } = {}) {
  if (!sessions.length) return '';
  const rows = Math.max(...sessions.map(s => s.sets.length));
  const load = s => { const w = Math.max(0, ...s.sets.map(x => +x.w || 0)); return w; };
  const lw = w => w ? `${num(w)}` : bw ? 'BW' : '–';
  const cols = sessions.map((s, i) => {
    const w = load(s), pw = i ? load(sessions[i - 1]) : w, dir = w > pw ? 'up' : w < pw ? 'down' : '';
    const cells = Array.from({ length: rows }, (_, k) => {
      const x = s.sets[k]; if (!x) return '<i class="lc none"></i>';
      const r = +x.r, f = r < s.lo ? 'below' : r >= s.hi ? 'top' : (r - s.lo) / Math.max(1, s.hi - s.lo) >= 0.5 ? 'l2' : 'l1';
      const other = (+x.w || 0) !== w ? ` title="${num(+x.w || 0)} ${esc(unit)}"` : '';
      return `<i class="lc ${f}"${other}>${r}${other ? '<sup>*</sup>' : ''}</i>`;
    }).join('');
    return `<div class="lcol ${dir}"><b class="lw">${dir === 'up' ? '▲' : dir === 'down' ? '▼' : ''}${lw(w)}</b>${cells}<span class="ld">${dfmt(s.t)}</span><span class="lr">${s.lo}–${s.hi}</span></div>`;
  }).reverse().join('');
  return `<div class="ladder" role="table" aria-label="Reps per set by session, newest on the right">${cols}</div>
  <div class="ckey"><span><i class="kc below"></i>under the range</span><span><i class="kc l1"></i>in range</span><span><i class="kc l2"></i>upper half</span><span><i class="kc top"></i>top: load goes up</span>${sessions.some(s => s.sets.some(x => (+x.w || 0) !== load(s))) ? '<span>* lighter than the top load</span>' : ''}</div>`;
}

export function initCharts() {
  const move = e => {
    const c = e.target.closest?.('.chart'); if (!c) return;
    const svg = c.querySelector('svg'), r = svg.getBoundingClientRect();
    const pts = c._pts || (c._pts = JSON.parse(c.dataset.pts));
    const x = (e.clientX - r.left) / r.width * 340;
    let best = pts[0]; for (const p of pts) if (Math.abs(p.x - x) < Math.abs(best.x - x)) best = p;
    const cross = c.querySelector('.cross'), hot = c.querySelector('.hot'), tip = c.querySelector('.tip');
    cross.setAttribute('x1', best.x); cross.setAttribute('x2', best.x);
    hot.setAttribute('cx', best.x); hot.setAttribute('cy', best.y);
    tip.hidden = false; tip.innerHTML = `<b>${best.v} ${esc(c.dataset.unit)}</b> ${best.d}${best.l ? ` · ${esc(best.l)}` : ''}${best.b ? ' · new best' : ''}`;
    tip.style.left = Math.max(4, Math.min(r.width - tip.offsetWidth - 4, best.x / 340 * r.width - tip.offsetWidth / 2)) + 'px';
  };
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerdown', move);
}
