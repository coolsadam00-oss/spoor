// Local-first storage on IndexedDB (falls back to memory when unavailable).
// Stores: points (raw GPS), episodes (activities + trips), edits (full audit log of
// user changes), places (user-taught places), kv (settings / sync state).
const STORES = { points: { keyPath: 't' }, episodes: { keyPath: 'id' }, edits: { keyPath: 'id' }, places: { keyPath: 'id' }, kv: { keyPath: 'k' } };
let db = null;
const mem = Object.fromEntries(Object.keys(STORES).map(k => [k, new Map()]));

export async function open() {
  try {
    db = await new Promise((res, rej) => {
      const r = indexedDB.open('co2tracker', 1);
      r.onupgradeneeded = () => {
        for (const [name, o] of Object.entries(STORES)) {
          const s = r.result.createObjectStore(name, o);
          if (name === 'episodes') s.createIndex('start', 'start');
        }
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  } catch { db = null; }
  return !!db;
}

const tx = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name);
const done = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

export async function put(name, items) {
  items = Array.isArray(items) ? items : [items];
  if (!db) { for (const it of items) mem[name].set(it[STORES[name].keyPath], structuredClone(it)); return; }
  const t = db.transaction(name, 'readwrite'), s = t.objectStore(name);
  for (const it of items) s.put(it);
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
}

export async function del(name, keys) {
  keys = Array.isArray(keys) ? keys : [keys];
  if (!db) { for (const k of keys) mem[name].delete(k); return; }
  const t = db.transaction(name, 'readwrite'), s = t.objectStore(name);
  for (const k of keys) s.delete(k);
  await new Promise(res => { t.oncomplete = res; });
}

export async function all(name, lo, hi) {
  if (!db) {
    let v = [...mem[name].values()];
    if (lo != null) v = v.filter(x => x[STORES[name].keyPath] >= lo && x[STORES[name].keyPath] <= hi);
    return v.map(x => structuredClone(x));
  }
  const range = lo != null ? IDBKeyRange.bound(lo, hi) : undefined;
  return done(tx(name).getAll(range));
}

export async function count(name) { return db ? done(tx(name).count()) : mem[name].size; }
export async function clear(name) { if (!db) return mem[name].clear(); await done(tx(name, 'readwrite').clear()); }

export async function get(k, def) {
  if (!db) return mem.kv.has(k) ? structuredClone(mem.kv.get(k).v) : def;
  const r = await done(tx('kv').get(k));
  return r ? r.v : def;
}
export const set = (k, v) => put('kv', { k, v });

export const points = (from, to) => all('points', from, to);
export async function episodes(from = -Infinity, to = Infinity) {
  const list = await all('episodes');
  return list.filter(e => e.end >= from && e.start <= to).sort((a, b) => a.start - b.start);
}
