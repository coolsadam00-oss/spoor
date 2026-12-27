// Activity & trip identification from raw GPS points.
// Pipeline: clean → stay-point detection → trips between stays →
// walk / non-walk change points → legs → mode classification → activity typing.
import { dist, pathLength, centroid, quantile } from './geo.js';

export const CFG = {
  maxAccuracy: 120,      // m, drop worse fixes
  maxJumpSpeed: 140,     // m/s, drop teleport points (plane is handled by gap logic)
  stayRadius: 180,       // m
  stayMinDur: 5 * 60e3,  // ms
  mergeStayDist: 200,    // m
  minTripDist: 300,      // m
  minTripDur: 90e3,      // ms
  walkSpeed: 2.3,        // m/s threshold walk-like vs vehicle
  minSegDur: 75e3,       // ms
  absorbStopDur: 150e3,  // ms, short slow spells inside a vehicle segment (lights, stops)
  transferMax: 9 * 60e3, // ms, shorter stops between different modes are transfers
};

export const MODES = {
  walk: { label: 'Walk', icon: 'walk' }, bike: { label: 'Bike', icon: 'bike' },
  ebike: { label: 'E-bike', icon: 'bike' }, escooter: { label: 'E-scooter', icon: 'scooter' },
  bus: { label: 'Bus', icon: 'bus' }, tram: { label: 'Tram', icon: 'tram' },
  metro: { label: 'Metro', icon: 'metro' }, train: { label: 'Train', icon: 'train' },
  car: { label: 'Car', icon: 'car' }, carpool: { label: 'Car (shared)', icon: 'car' },
  ev: { label: 'Electric car', icon: 'car' }, motorbike: { label: 'Motorbike', icon: 'moto' },
  plane: { label: 'Plane', icon: 'plane' },
};

export const ACTIVITIES = {
  home: 'Home', work: 'Work', education: 'Education', shopping: 'Shopping',
  eating: 'Eating out', leisure: 'Leisure', sport: 'Sport', visit: 'Visiting',
  errand: 'Errand', dropoff: 'Pick-up / drop-off', health: 'Health', other: 'Other',
};

export function clean(raw) {
  const pts = raw.filter(p => (p.acc ?? 0) <= CFG.maxAccuracy).sort((a, b) => a.t - b.t);
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q) {
      const dt = (p.t - q.t) / 1000;
      if (dt <= 0) continue;
      const v = dist(q, p) / dt;
      if (v > CFG.maxJumpSpeed && dt < 600) continue; // spike
    }
    out.push(p);
  }
  return out;
}

// Li et al. (2008) stay points, with gap awareness.
export function findStays(pts) {
  const stays = [];
  let i = 0;
  const n = pts.length;
  while (i < n) {
    let j = i + 1;
    while (j < n && dist(pts[i], pts[j]) <= CFG.stayRadius) j++;
    const dur = pts[j - 1].t - pts[i].t;
    if (dur >= CFG.stayMinDur) {
      const seg = pts.slice(i, j);
      stays.push({ i0: i, i1: j - 1, start: pts[i].t, end: pts[j - 1].t, ...centroid(seg) });
      i = j;
    } else i++;
  }
  // merge stays that are close in space and time (GPS wander, short hops)
  const merged = [];
  for (const s of stays) {
    const m = merged[merged.length - 1];
    if (m && dist(m, s) < CFG.mergeStayDist && s.start - m.end < 10 * 60e3) {
      m.i1 = s.i1; m.end = s.end; Object.assign(m, centroid(pts.slice(m.i0, m.i1 + 1)));
    } else merged.push({ ...s });
  }
  // trim each stay to its dense core so the departure / arrival walk belongs to the trip
  for (const m of merged) {
    const seg = pts.slice(m.i0, m.i1 + 1), c = centroid(seg);
    const r = Math.max(60, 1.6 * quantile(seg.map(p => dist(p, c)), 0.5));
    let a = m.i0, b = m.i1;
    while (a < b && dist(pts[a], c) > r) a++;
    while (b > a && dist(pts[b], c) > r) b--;
    Object.assign(m, { i0: a, i1: b, start: pts[a].t, end: pts[b].t }, c);
  }
  return merged;
}

function speeds(pts) {
  // centred speed estimate, then 5-point median filter
  const raw = pts.map((p, k) => {
    const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
    const dt = (b.t - a.t) / 1000;
    return dt > 0 ? dist(a, b) / dt : 0;
  });
  return raw.map((_, k) => quantile(raw.slice(Math.max(0, k - 2), k + 3), 0.5));
}

// Split a trip into legs at walk / vehicle change points (Zheng et al. 2008 style).
export function segmentLegs(pts) {
  if (pts.length < 3) return [{ i0: 0, i1: pts.length - 1, walk: true }];
  const v = speeds(pts);
  let segs = [];
  for (let k = 0; k < pts.length; k++) {
    const w = v[k] < CFG.walkSpeed;
    const s = segs[segs.length - 1];
    if (s && s.walk === w) s.i1 = k; else segs.push({ i0: s ? s.i1 : k, i1: k, walk: w });
  }
  const dur = s => pts[s.i1].t - pts[s.i0].t;
  const join = arr => arr.reduce((acc, s) => {
    const p = acc[acc.length - 1];
    if (p && p.walk === s.walk) p.i1 = s.i1; else acc.push({ ...s });
    return acc;
  }, []);
  // absorb short slow spells inside vehicle movement (traffic lights, bus stops, stations)
  segs = segs.map((s, k) => (s.walk && k > 0 && k < segs.length - 1 && dur(s) < CFG.absorbStopDur) ? { ...s, walk: false } : s);
  segs = join(segs);
  // absorb very short fragments into neighbours
  segs = segs.map((s, k) => (dur(s) < CFG.minSegDur && segs.length > 1) ? { ...s, walk: (segs[k - 1] || segs[k + 1]).walk } : s);
  segs = join(segs);
  return segs.map(s => ({ ...s, v: v.slice(s.i0, s.i1 + 1) }));
}

export function classify(pts, v) {
  const kmh = v.map(x => x * 3.6);
  const rawKmh = pts.map((p, k) => k ? dist(pts[k - 1], p) / Math.max(1, (p.t - pts[k - 1].t) / 1000) * 3.6 : 0);
  const d = pathLength(pts), durS = (pts[pts.length - 1].t - pts[0].t) / 1000;
  const avg = durS > 0 ? d / durS * 3.6 : 0;
  const med = quantile(kmh, 0.5), p85 = quantile(kmh, 0.85), p95 = quantile(kmh, 0.95);
  let stops = 0, inStop = false;
  for (const x of rawKmh) { if (x < 5 && !inStop) { stops++; inStop = true; } else if (x > 8) inStop = false; }
  const stopRate = d > 0 ? stops / (d / 1000) : 0;
  const f = { dist: d, dur: durS, avg, med, p85, p95, stopRate };
  let mode, conf;
  if (p95 > 260 || avg > 200) { mode = 'plane'; conf = .95; }
  else if (p85 < 8.5) { mode = 'walk'; conf = .85; }
  else if (p85 < 27 && p95 < 34) { mode = 'bike'; conf = .7; }
  else if (p95 > 125 || (med > 65 && stopRate < .25)) { mode = d > 8000 && stopRate < .3 && p95 > 95 ? 'train' : 'car'; conf = mode === 'train' ? .7 : .6; }
  else if (stopRate > .9 && p95 < 62 && med < 32) { mode = 'bus'; conf = .55; }
  else if (med > 55 && stopRate < .2 && d > 15000) { mode = 'train'; conf = .5; }
  else { mode = 'car'; conf = .65; }
  return { mode, conf, f };
}

let seq = 0;
const newId = (k, t) => `${k}_${t.toString(36)}_${(seq++ % 1296).toString(36)}`;

// Main entry: returns ordered episodes [{kind:'activity'|'trip', ...}]
export function detect(raw, ctx = {}) {
  const pts = clean(raw);
  if (pts.length < 2) return [];
  const stays = findStays(pts);
  const eps = [];
  const pushAct = s => eps.push({
    id: newId('a', s.start), kind: 'activity', start: s.start, end: s.end, lat: s.lat, lon: s.lon,
    activity: null, conf: 0, source: 'auto',
  });
  let cursor = 0;
  const addTrip = (i0, i1, A, B) => {
    const tp = pts.slice(i0, i1 + 1);
    if (tp.length < 2) return false;
    // anchor the trace to the stay centroids so routes connect place to place
    if (A) tp[0] = { ...tp[0], lat: A.lat, lon: A.lon };
    if (B) tp[tp.length - 1] = { ...tp[tp.length - 1], lat: B.lat, lon: B.lon };
    const d = pathLength(tp), du = tp[tp.length - 1].t - tp[0].t;
    const gap = A && B ? dist(A, B) : 0;
    if ((d < CFG.minTripDist && gap < CFG.minTripDist) || du < CFG.minTripDur) return false;
    const legs = segmentLegs(tp).map(s => {
      const lp = tp.slice(s.i0, s.i1 + 1);
      const c = s.walk ? { mode: 'walk', conf: .85, f: { dist: pathLength(lp) } } : classify(lp, s.v);
      return {
        mode: c.mode, conf: Math.round(c.conf * 100) / 100, start: lp[0].t, end: lp[lp.length - 1].t,
        distance: Math.round(pathLength(lp)), geom: lp.map(p => [+p.lat.toFixed(6), +p.lon.toFixed(6), p.t]),
      };
    }).filter(l => l.geom.length > 1);
    // merge consecutive legs that ended up with the same mode
    const legsM = legs.reduce((a, l) => {
      const p = a[a.length - 1];
      if (p && p.mode === l.mode) { p.end = l.end; p.distance += l.distance; p.geom = p.geom.concat(l.geom.slice(1)); p.conf = Math.min(p.conf, l.conf); }
      else a.push(l);
      return a;
    }, []);
    eps.push({
      id: newId('t', tp[0].t), kind: 'trip', start: tp[0].t, end: tp[tp.length - 1].t,
      from: { lat: tp[0].lat, lon: tp[0].lon }, to: { lat: tp[tp.length - 1].lat, lon: tp[tp.length - 1].lon },
      distance: Math.round(d), legs: legsM, source: 'auto',
    });
    return true;
  };
  let prev = null;
  for (const s of stays) {
    if (s.i0 > cursor) addTrip(cursor, s.i0, prev, s);
    pushAct(s);
    cursor = s.i1; prev = s;
  }
  // open-ended movement after the last stay = trip in progress
  if (cursor < pts.length - 1 && addTrip(cursor, pts.length - 1, prev, null)) eps[eps.length - 1].ongoing = true;
  // adjacent activities left without a trip between them: merge
  let out = [];
  for (const e of eps) {
    const p = out[out.length - 1];
    if (p && p.kind === 'activity' && e.kind === 'activity') { p.end = e.end; continue; }
    out.push(e);
  }
  out = mergeTransfers(out, ctx);
  for (const t of out) if (t.kind === 'trip') fixDoorToDoor(t);
  typeActivities(out, ctx);
  return out;
}

const isKnown = (a, ctx) => (ctx.places || []).some(p => dist(p, a) < (p.radius || 120));

// A short stop where the mode changes (platform, bus stop, bike parking) is a transfer,
// not an activity: fold trip–stop–trip into one multimodal trip.
function mergeTransfers(eps, ctx) {
  const out = [];
  for (let k = 0; k < eps.length; k++) {
    const e = eps[k], prevTrip = out[out.length - 2], stop = out[out.length - 1];
    if (e.kind === 'trip' && stop?.kind === 'activity' && prevTrip?.kind === 'trip' && stop.end - stop.start < CFG.transferMax && !isKnown(stop, ctx)) {
      const a = prevTrip.legs[prevTrip.legs.length - 1].mode, b = e.legs[0].mode;
      if (a !== b || a === 'walk') {
        out.pop();
        prevTrip.legs = prevTrip.legs.concat(e.legs).reduce((acc, l) => {
          const p = acc[acc.length - 1];
          if (p && p.mode === l.mode) { p.end = l.end; p.distance += l.distance; p.geom = p.geom.concat(l.geom); } else acc.push(l);
          return acc;
        }, []);
        prevTrip.end = e.end; prevTrip.to = e.to; prevTrip.distance += e.distance;
        prevTrip.ongoing = e.ongoing;
        continue;
      }
    }
    out.push(e);
  }
  return out;
}

// Rail and bus legs almost never run door-to-door; a lone fast leg is a car.
function fixDoorToDoor(t) {
  if (t.legs.length === 1 && (t.legs[0].mode === 'train' || t.legs[0].mode === 'bus')) {
    t.legs[0].mode = 'car'; t.legs[0].conf = .6;
  }
}

// --- Activity typing -------------------------------------------------------
const hourOf = (t, tz) => { const d = new Date(t); return d.getHours() + d.getMinutes() / 60; };

// Infer anchor places (home, work) from all activities seen so far.
export function inferAnchors(acts) {
  const clusters = [];
  for (const a of acts) {
    let c = clusters.find(c => dist(c, a) < 150);
    if (!c) { c = { lat: a.lat, lon: a.lon, night: 0, workday: 0, n: 0, days: new Set() }; clusters.push(c); }
    c.n++;
    c.days.add(new Date(a.start).toDateString());
    for (let t = a.start; t < a.end; t += 15 * 60e3) {
      const d = new Date(t), h = d.getHours(), wd = d.getDay() > 0 && d.getDay() < 6;
      if (h < 6 || h >= 23) c.night += .25;
      if (wd && h >= 9 && h < 17) c.workday += .25;
    }
  }
  const home = clusters.slice().sort((a, b) => b.night - a.night)[0];
  const work = clusters.filter(c => c !== home && (!home || dist(c, home) > 300))
    .sort((a, b) => b.workday - a.workday)[0];
  return {
    home: home && home.night >= 2 ? { lat: home.lat, lon: home.lon } : null,
    work: work && work.workday >= 3 ? { lat: work.lat, lon: work.lon } : null,
  };
}

export function typeActivities(eps, ctx = {}) {
  const places = ctx.places || [];          // user-learned places
  const anchors = ctx.anchors || {};
  for (const a of eps) {
    if (a.kind !== 'activity' || a.source === 'user') continue;
    const known = places.map(p => ({ p, d: dist(p, a) })).filter(x => x.d < (x.p.radius || 120)).sort((x, y) => x.d - y.d)[0];
    if (known) { a.activity = known.p.activity; a.place = known.p.name; a.conf = .95; a.source = 'place'; continue; }
    if (anchors.home && dist(anchors.home, a) < 150) { a.activity = 'home'; a.place = 'Home'; a.conf = .9; continue; }
    if (anchors.work && dist(anchors.work, a) < 150) { a.activity = 'work'; a.place = 'Work'; a.conf = .85; continue; }
    const durMin = (a.end - a.start) / 60e3, h0 = hourOf(a.start), h1 = hourOf(a.end);
    const spansNight = new Date(a.start).getDate() !== new Date(a.end).getDate() || h0 < 5;
    if (spansNight && durMin > 240) { a.activity = 'home'; a.conf = .6; }
    else if (durMin < 12) { a.activity = 'dropoff'; a.conf = .4; }
    else if (((h0 >= 11.5 && h0 < 14) || (h0 >= 18 && h0 < 21)) && durMin >= 30 && durMin <= 130) { a.activity = 'eating'; a.conf = .45; }
    else if (durMin < 50 && h0 >= 8 && h1 <= 21) { a.activity = 'shopping'; a.conf = .4; }
    else if (durMin >= 50 && durMin <= 120 && (h0 >= 17 || new Date(a.start).getDay() % 6 === 0)) { a.activity = 'leisure'; a.conf = .4; }
    else if (durMin > 300 && h0 < 11) { a.activity = 'work'; a.conf = .5; }
    else if (durMin > 120) { a.activity = 'visit'; a.conf = .35; }
    else { a.activity = 'other'; a.conf = .3; }
  }
  return eps;
}
