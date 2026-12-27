// Optional backend (see server/). With an empty apiUrl the app is fully local.
import * as S from './store.js';
import config from './config.js';

export const API = config.apiUrl.replace(/\/$/, '');
export const enabled = () => !!API;
let token = null, user = null;

export async function init() { token = await S.get('token', null); user = await S.get('user', null); return user; }
export const me = () => user;
export const loggedIn = () => !!API && !!token;

async function call(path, method = 'GET', body) {
  let r;
  try {
    r = await fetch(API + path, {
      method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw new Error('No connection to the server'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && token && !path.startsWith('/auth')) { await logout(); }
  if (!r.ok) throw new Error(j.error || `Server error ${r.status}`);
  return j;
}

async function setSession(j) { token = j.token; user = j.user; await S.set('token', token); await S.set('user', user); return user; }
export const register = d => call('/auth/register', 'POST', d).then(setSession);
export const login = (email, password) => call('/auth/login', 'POST', { email, password }).then(setSession);
export async function logout() { token = null; user = null; await S.set('token', null); await S.set('user', null); }
export async function updateProfile(p) { if (!token) return null; const j = await call('/me', 'PUT', p); user = j.user; await S.set('user', user); return user; }
export const deleteAccount = () => call('/me', 'DELETE').then(logout);

export const leaderboard = week => call('/leaderboard?week=' + encodeURIComponent(week));
export const postScore = s => token ? call('/score', 'POST', s) : Promise.resolve(null);
export const favorites = () => call('/favorites');
export const saveFavorite = f => token ? call('/favorites', 'POST', f) : Promise.resolve(null);
export const deleteFavorite = id => token ? call('/favorites', 'DELETE', { id }) : Promise.resolve(null);
export const saveShift = s => token ? call('/shifts', 'POST', s) : Promise.resolve(null);

// Push everything not yet uploaded: episodes, edit log, deletions, raw points.
export async function sync(co2g) {
  if (!token) throw new Error('Log in to sync');
  const eps = (await S.all('episodes')).filter(e => e.dirty);
  const edits = (await S.all('edits')).filter(e => !e.synced);
  const tombs = (await S.all('kv')).filter(k => k.k.startsWith('tomb:'));
  const pts = (await S.all('points')).filter(p => !p.synced);
  const first = await call('/sync', 'POST', {
    episodes: eps.map(e => ({ id: e.id, kind: e.kind, start_ms: e.start, end_ms: e.end, activity: e.activity ?? null,
      modes: e.legs ? e.legs.map(l => l.mode) : null, distance_m: e.distance ?? null, co2_g: e.kind === 'trip' ? Math.round(co2g(e)) : null,
      edited: !!e.edited, validated: !!e.validated, data: e })),
    edits: edits.map(e => ({ id: e.id, episode_id: e.episodeId, op: e.op, before: e.before, after: e.after, at_ms: e.at })),
    deleted: tombs.map(t => t.k.slice(5)),
  });
  await S.put('episodes', eps.map(e => ({ ...e, dirty: 0 })));
  await S.put('edits', edits.map(e => ({ ...e, synced: 1 })));
  await S.del('kv', tombs.map(t => t.k));
  for (let i = 0; i < pts.length; i += 20000) {
    const c = pts.slice(i, i + 20000);
    await call('/sync', 'POST', { points: c.map(p => ({ t: p.t, lat: p.lat, lon: p.lon, acc: p.acc, spd: p.spd })) });
    await S.put('points', c.map(p => ({ ...p, synced: 1 })));
  }
  const at = Date.now(); await S.set('lastSync', at);
  return { episodes: first.episodes, edits: first.edits, points: pts.length, at };
}
