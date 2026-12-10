// Mantra pictures, picked from the phone's photos and kept on the device. localStorage holds ~5 MB, too little for
// photos, so they live in IndexedDB, shrunk to fill a phone screen. S.mantra.imgs keeps the ids for quick, synchronous picks.
import { S, save, uid } from './store.js';

const DB = 'hyper-media', STORE = 'img', MAX = 1600; // long edge in px: sharp full-screen on a phone, ~200 KB as JPEG
let dbp;
const db = () => dbp || (dbp = new Promise((res, rej) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
}));
const tx = async (mode, fn) => { const d = await db(); return new Promise((res, rej) => { const t = d.transaction(STORE, mode), out = fn(t.objectStore(STORE)); t.oncomplete = () => res(out?.result); t.onerror = () => rej(t.error); }); };

async function shrink(file) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
  const k = Math.min(1, MAX / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close?.();
  return new Promise(res => c.toBlob(res, 'image/jpeg', 0.84));
}

export async function addPhotos(files) {
  let n = 0;
  for (const f of files) {
    if (!/^image\//.test(f.type) && !/\.(heic|heif|jpe?g|png|webp)$/i.test(f.name)) continue;
    try { const blob = await shrink(f), id = uid(); await tx('readwrite', s => s.put(blob, id)); S.mantra.imgs.push(id); n++; } catch (e) { console.warn('photo', f.name, e); }
  }
  save(); return n;
}

const urls = new Map(); // id → object URL, made once per id
export const photoUrl = id => urls.get(id) || '';
export async function loadPhoto(id) {
  if (urls.has(id)) return urls.get(id);
  const blob = await tx('readonly', s => s.get(id)).catch(() => null);
  if (!blob) return '';
  const u = URL.createObjectURL(blob); urls.set(id, u); return u;
}
export async function removePhoto(id) {
  S.mantra.imgs = S.mantra.imgs.filter(x => x !== id); save();
  if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); }
  await tx('readwrite', s => s.delete(id)).catch(() => {});
}
// A shuffled deck: every picture is shown once, in random order, before any comes round again.
// "seen" is kept with your settings, so the round carries on across sets, sessions and app restarts.
// Pictures added mid-round join the round; removed ones drop out. A new round never opens on the last one shown.
export function randomPhoto() {
  const all = S.mantra.imgs; if (!all.length) return '';
  let seen = (S.mantra.seen || []).filter(x => all.includes(x)), pool = all.filter(x => !seen.includes(x));
  if (!pool.length) { const last = seen.at(-1); seen = []; pool = all.length > 1 ? all.filter(x => x !== last) : all; }
  const pick = pool[Math.floor(Math.random() * pool.length)];
  S.mantra.seen = [...seen, pick]; save();
  return pick;
}
