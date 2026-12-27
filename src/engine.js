// Glue between raw points, detection, user edits and the audit log.
import * as S from './store.js';
import { detect, inferAnchors, typeActivities } from './detect.js';
import { pathLength, dist } from './geo.js';

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const locked = e => e.edited || e.validated;

export async function addPoints(list) {
  if (!list.length) return;
  await S.put('points', list.map(p => ({ t: Math.round(p.t), lat: p.lat, lon: p.lon, acc: p.acc ?? null, spd: p.spd ?? null, synced: 0 })));
}

// Re-run detection over [from, now], keep everything the user touched.
export async function reprocess(from) {
  const pts = await S.points(from - 12 * 36e5, Infinity);
  const old = await S.episodes(from, Infinity);
  const places = await S.all('places');
  let anchors = await S.get('anchors', {});
  let eps = detect(pts, { places, anchors });
  const fresh = inferAnchors((await S.episodes()).filter(e => e.kind === 'activity').concat(eps.filter(e => e.kind === 'activity')));
  if (fresh.home || fresh.work) { anchors = { ...anchors, ...Object.fromEntries(Object.entries(fresh).filter(([, v]) => v)) }; await S.set('anchors', anchors); typeActivities(eps, { places, anchors }); }
  // only replace auto episodes that start inside the window
  const keep = old.filter(e => locked(e) || e.start < from);
  const lockedRanges = keep.map(e => [e.start, e.end]);
  eps = eps.filter(e => e.end >= from && !lockedRanges.some(([a, b]) => e.start < b - 6e4 && e.end > a + 6e4));
  // stable ids: reuse the id of an old auto episode of the same kind that overlaps most
  const pool = old.filter(e => !keep.includes(e));
  for (const e of eps) {
    const m = pool.filter(o => o.kind === e.kind && o.start < e.end && o.end > e.start)
      .sort((a, b) => overlap(b, e) - overlap(a, e))[0];
    if (m) { e.id = m.id; pool.splice(pool.indexOf(m), 1); }
    e.updatedAt = Date.now(); e.dirty = 1;
  }
  await S.del('episodes', pool.map(e => e.id));
  for (const id of pool.map(e => e.id)) await S.put('kv', { k: 'tomb:' + id, v: Date.now() });
  await S.put('episodes', eps);
  return eps.length;
}
const overlap = (a, b) => Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));

async function log(ep, op, before, after) {
  await S.put('edits', { id: uid(), episodeId: ep.id, op, before, after, at: Date.now(), synced: 0 });
}
async function save(ep, op, before, after) {
  ep.edited = true; ep.source = 'user'; ep.updatedAt = Date.now(); ep.dirty = 1;
  await S.put('episodes', ep);
  await log(ep, op, before, after);
}
export const history = async id => (await S.all('edits')).filter(e => e.episodeId === id).sort((a, b) => b.at - a.at);

export async function getEp(id) { return (await S.all('episodes')).find(e => e.id === id); }
async function neighbours(ep) {
  const list = await S.episodes();
  const i = list.findIndex(e => e.id === ep.id);
  return { prev: list[i - 1], next: list[i + 1], list };
}

export async function setActivity(id, activity, place, remember) {
  const ep = await getEp(id), before = { activity: ep.activity, place: ep.place };
  ep.activity = activity; ep.place = place || ep.place; ep.conf = 1;
  await save(ep, 'activity', before, { activity, place: ep.place });
  if (remember) {
    await S.put('places', { id: uid(), lat: ep.lat, lon: ep.lon, activity, name: place || '', radius: 120, at: Date.now() });
    // re-type other automatic activities near this place
    const others = (await S.all('episodes')).filter(e => e.kind === 'activity' && !locked(e) && dist(e, ep) < 120);
    for (const o of others) { o.activity = activity; o.place = place; o.conf = .95; o.source = 'place'; o.dirty = 1; }
    await S.put('episodes', others);
  }
}

export async function setPurpose(tripId, activity) {
  const trip = await getEp(tripId), { next } = await neighbours(trip);
  if (next && next.kind === 'activity') await setActivity(next.id, activity, next.place, false);
}

export async function setLegMode(id, i, mode) {
  const ep = await getEp(id), before = ep.legs[i].mode;
  ep.legs[i].mode = mode; ep.legs[i].conf = 1;
  await save(ep, 'mode', { leg: i, mode: before }, { leg: i, mode });
}

export async function setTimes(id, start, end) {
  const ep = await getEp(id), before = { start: ep.start, end: ep.end };
  const { prev, next } = await neighbours(ep);
  ep.start = start; ep.end = end;
  if (ep.kind === 'trip') { ep.legs[0].start = start; ep.legs[ep.legs.length - 1].end = end; }
  await save(ep, 'times', before, { start, end });
  if (prev && prev.end > start - 1) { const b = prev.end; prev.end = start; if (prev.kind === 'trip') prev.legs[prev.legs.length - 1].end = start; await save(prev, 'times', { end: b }, { end: start }); }
  if (next && next.start < end + 1) { const b = next.start; next.start = end; if (next.kind === 'trip') next.legs[0].start = end; await save(next, 'times', { start: b }, { start: end }); }
}

// Move trip start or end point; the adjacent activity moves with it.
export async function moveEndpoint(id, which, ll) {
  const ep = await getEp(id), before = { ...ep[which] };
  ep[which] = { lat: ll.lat, lon: ll.lon };
  const leg = which === 'from' ? ep.legs[0] : ep.legs[ep.legs.length - 1];
  const g = leg.geom, k = which === 'from' ? 0 : g.length - 1;
  g[k] = [ll.lat, ll.lon, g[k][2]];
  leg.distance = Math.round(pathLength(g.map(([lat, lon]) => ({ lat, lon }))));
  ep.distance = ep.legs.reduce((a, l) => a + l.distance, 0);
  await save(ep, 'endpoint', { [which]: before }, { [which]: ep[which] });
  const { prev, next } = await neighbours(ep);
  const act = which === 'from' ? prev : next;
  if (act?.kind === 'activity') {
    const b = { lat: act.lat, lon: act.lon };
    act.lat = ll.lat; act.lon = ll.lon;
    await save(act, 'location', b, { lat: ll.lat, lon: ll.lon });
  }
}

export async function setRoute(id, i, latlngs, how = 'manual') {
  latlngs = latlngs.map(p => ({ lat: p.lat, lon: p.lng ?? p.lon }));
  const ep = await getEp(id), leg = ep.legs[i];
  const before = { leg: i, points: leg.geom.length, distance: leg.distance };
  const n = latlngs.length, t0 = leg.start, t1 = leg.end;
  leg.geom = latlngs.map((p, k) => [+p.lat.toFixed(6), +p.lon.toFixed(6), Math.round(t0 + (t1 - t0) * k / Math.max(1, n - 1))]);
  leg.distance = Math.round(pathLength(latlngs));
  leg.route = how;
  ep.distance = ep.legs.reduce((a, l) => a + l.distance, 0);
  if (i === 0) ep.from = { ...latlngs[0] };
  if (i === ep.legs.length - 1) ep.to = { ...latlngs[n - 1] };
  await save(ep, 'route', before, { leg: i, points: n, distance: leg.distance, how });
}

export async function setNote(id, note) {
  const ep = await getEp(id), before = ep.note || '';
  if (before === note) return;
  ep.note = note;
  await save(ep, 'note', before, note);
}

export async function validate(id) {
  const ep = await getEp(id);
  ep.validated = true;
  await save(ep, 'confirm', null, true);
}

export async function removeTrip(id) {
  const ep = await getEp(id), { prev, next } = await neighbours(ep);
  await log(ep, 'delete', { kind: ep.kind, start: ep.start, end: ep.end, distance: ep.distance }, null);
  await S.del('episodes', id);
  await S.put('kv', { k: 'tomb:' + id, v: Date.now() });
  if (prev?.kind === 'activity' && next?.kind === 'activity' && dist(prev, next) < 250) {
    prev.end = next.end; await S.del('episodes', next.id); await S.put('kv', { k: 'tomb:' + next.id, v: Date.now() });
    await save(prev, 'merge', null, { end: prev.end });
  } else if (prev) { prev.end = next ? next.start : ep.end; await save(prev, 'times', null, { end: prev.end }); }
}
