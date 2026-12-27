// Synthetic but physically plausible GPS traces (Leuven ⇄ Brussels ⇄ Ghent) so the
// real detection pipeline can be exercised without a phone. Sample data only.
import { dist, lerp, offset } from './geo.js';

const P = {
  H: [50.8885, 4.7230], LS: [50.8814, 4.7157], BC: [50.8455, 4.3571], W: [50.8392, 4.3622],
  R: [50.8445, 4.3650], G: [50.8740, 4.6990], S: [50.8830, 4.7350], M: [50.8786, 4.6997],
  F: [50.8640, 4.6950], GH: [51.0400, 3.7300], MK: [50.8774, 4.7044],
};
const pt = a => ({ lat: a[0], lon: a[1] });
const path = (...xs) => xs.map(x => pt(typeof x === 'string' ? P[x] : x));
const rev = p => p.slice().reverse();

const R = {
  walkHLS: path('H', [50.8855, 4.7200], [50.8830, 4.7178], 'LS'),
  trainLB: path('LS', [50.8840, 4.6500], [50.8870, 4.5500], [50.8890, 4.4870], [50.8700, 4.4100], [50.8600, 4.3610], [50.8530, 4.3590], 'BC'),
  walkBW: path('BC', [50.8430, 4.3590], 'W'),
  walkWR: path('W', [50.8420, 4.3640], 'R'),
  carHW: path('H', [50.8820, 4.7050], [50.8790, 4.6700], [50.8840, 4.5600], [50.8800, 4.4700], [50.8650, 4.4100], [50.8530, 4.3800], [50.8440, 4.3700], 'W'),
  carHS: path('H', [50.8870, 4.7300], 'S'),
  bikeHG: path('H', [50.8840, 4.7150], [50.8790, 4.7060], 'G'),
  walkHM: path('H', [50.8855, 4.7200], [50.8810, 4.7100], 'M'),
  walkHB: path('H', [50.8872, 4.7205], [50.8860, 4.7185]),
  busHF: path([50.8860, 4.7185], [50.8830, 4.7130], [50.8760, 4.7050], [50.8690, 4.7000], [50.8655, 4.6965]),
  walkBF: path([50.8655, 4.6965], 'F'),
  carHGh: path('H', [50.8790, 4.6700], [50.8870, 4.5000], [50.8750, 4.3900], [50.9000, 4.2500], [50.9300, 4.0500], [50.9800, 3.8800], [51.0300, 3.7700], 'GH'),
  bikeHMk: path('H', [50.8840, 4.7150], [50.8790, 4.7080], 'MK'),
  bikeHS: path('H', [50.8875, 4.7290], 'S'),
};

const commuteIn = [['walk', R.walkHLS], ['train', R.trainLB, [5]], ['walk', R.walkBW]];
const commuteOut = [['walk', rev(R.walkBW)], ['train', rev(R.trainLB), [2]], ['walk', rev(R.walkHLS)]];
const bikeCommuteIn = [['bike', R.walkHLS], ['train', R.trainLB, [5]], ['walk', R.walkBW]];
const bikeCommuteOut = [['walk', rev(R.walkBW)], ['train', rev(R.trainLB), [2]], ['bike', rev(R.walkHLS)]];

// weekday 0=Sun
const WEEK = {
  1: [['07:40', commuteIn], ['12:15', [['walk', R.walkWR]]], ['13:05', [['walk', rev(R.walkWR)]]], ['17:30', commuteOut], ['19:05', [['bike', R.bikeHG]]], ['20:20', [['bike', rev(R.bikeHG)]]]],
  2: [['07:55', [['car', R.carHW]]], ['18:00', [['car', rev(R.carHW)]]], ['19:30', [['walk', R.walkHM]]], ['21:40', [['walk', rev(R.walkHM)]]]],
  3: [['07:45', bikeCommuteIn], ['17:20', bikeCommuteOut], ['18:40', [['car', R.carHS]]], ['19:05', [['car', rev(R.carHS)]]]],
  4: [['07:40', commuteIn], ['12:20', [['walk', R.walkWR]]], ['13:00', [['walk', rev(R.walkWR)]]], ['17:45', commuteOut], ['19:00', [['walk', R.walkHB], ['bus', R.busHF], ['walk', R.walkBF]]], ['21:30', [['walk', rev(R.walkBF)], ['bus', rev(R.busHF)], ['walk', rev(R.walkHB)]]]],
  5: [['11:00', [['bike', R.bikeHS]]], ['11:40', [['bike', rev(R.bikeHS)]]], ['15:10', [['car', R.carHS]]], ['15:35', [['car', rev(R.carHS)]]], ['19:30', [['walk', R.walkHM]]], ['22:50', [['walk', rev(R.walkHM)]]]],
  6: [['09:30', [['bike', R.bikeHMk]]], ['10:45', [['bike', rev(R.bikeHMk)]]], ['12:00', [['car', R.carHGh]]], ['17:30', [['car', rev(R.carHGh)]]]],
  0: [['10:15', [['walk', R.walkHM]]], ['12:30', [['walk', rev(R.walkHM)]]], ['15:00', [['bike', R.bikeHG]]], ['16:30', [['bike', rev(R.bikeHG)]]]],
};

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

const PROFILE = { // target m/s, accel m/s², fix interval s
  walk: { v: 1.35, a: .6, dt: 20 }, bike: { v: 4.6, a: .8, dt: 12 }, bus: { v: 11, a: 1.1, dt: 10, stopEvery: 420, stopFor: 22 },
  car: { v: 13, hv: 30, a: 1.6, dt: 10, stopEvery: 650, stopFor: 25 }, train: { v: 25, hv: 34, a: .6, dt: 10 },
};

// Move along a polyline with simple kinematics; returns {pts, t}
function moveAlong(poly, mode, t0, rnd, stopIdx = []) {
  const pr = PROFILE[mode], pts = [];
  const cum = [0];
  for (let i = 1; i < poly.length; i++) cum.push(cum[i - 1] + dist(poly[i - 1], poly[i]));
  const L = cum[cum.length - 1];
  const stops = stopIdx.map(i => cum[i]);
  if (pr.stopEvery) for (let x = pr.stopEvery * (0.6 + rnd()); x < L - 150; x += pr.stopEvery * (0.5 + rnd())) {
    const seg = cum.findIndex(c => c > x) - 1;
    if (!(pr.hv && cum[seg + 1] - cum[seg] > 3000)) stops.push(x); // no lights on highways
  }
  stops.sort((a, b) => a - b); stops.push(L);
  let s = 0, v = 0, t = t0, nextFix = 0, wait = 0;
  const noise = () => (rnd() + rnd() + rnd() - 1.5) * 8;
  const at = x => { const i = Math.max(1, cum.findIndex(c => c >= x)); const f = (x - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1); return { p: lerp(poly[i - 1], poly[i], Math.min(1, Math.max(0, f))), seg: i - 1 }; };
  while (s < L - 0.5) {
    const { p, seg } = at(s);
    if (t >= nextFix) { const q = offset(p, noise(), noise()); pts.push({ t, lat: q.lat, lon: q.lon, acc: 8 + rnd() * 10 }); nextFix = t + pr.dt * 1000; }
    if (wait > 0) { wait -= 1; t += 1000; continue; }
    const segLen = cum[seg + 1] - cum[seg];
    let target = pr.hv && segLen > 3000 ? pr.hv : pr.v;
    target *= 0.85 + rnd() * 0.3;
    const nextStop = stops.find(x => x > s + 0.5);
    const brake = (v * v) / (2 * pr.a);
    if (nextStop - s <= brake + 1) target = Math.max(0.3, Math.sqrt(Math.max(0, 2 * pr.a * (nextStop - s))));
    v += Math.max(-pr.a * 1.5, Math.min(pr.a, target - v));
    v = Math.max(0.3, v);
    s = Math.min(nextStop, s + v);
    t += 1000;
    if (Math.abs(s - nextStop) < 0.6 && nextStop < L) { v = 0; wait = mode === 'train' ? 60 + rnd() * 40 : (pr.stopFor || 0) * (0.5 + rnd()); stops.shift(); }
  }
  const end = poly[poly.length - 1], q = offset(end, noise(), noise());
  pts.push({ t, lat: q.lat, lon: q.lon, acc: 10 });
  return { pts, t };
}

function stayPoints(p, t0, t1, rnd, every = 180) {
  const out = [];
  for (let t = t0; t < t1; t += every * 1000 * (0.7 + rnd() * 0.6)) {
    const q = offset(p, (rnd() - .5) * 40, (rnd() - .5) * 40);
    out.push({ t, lat: q.lat, lon: q.lon, acc: 12 + rnd() * 25 });
  }
  return out;
}

export function demoPoints(days = 8, now = Date.now()) {
  const pts = [];
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const rnd = rng(42);
  let loc = pt(P.H), t = today.getTime() - (days - 1) * 864e5;
  for (let d = days - 1; d >= 0; d--) {
    const day = new Date(today.getTime() - d * 864e5);
    for (const [hm, legs] of WEEK[day.getDay()]) {
      const [h, m] = hm.split(':').map(Number);
      const dep = new Date(day); dep.setHours(h, m + Math.round((rnd() - .5) * 10), 0, 0);
      if (dep.getTime() > now) break;
      pts.push(...stayPoints(loc, t, dep.getTime(), rnd));
      let tt = dep.getTime();
      legs.forEach(([mode, poly, stops], k) => {
        if (k > 0) { pts.push(...stayPoints(poly[0], tt, tt + (120 + rnd() * 80) * 1000, rnd, 30)); tt += 200e3; } // short transfer wait
        const r = moveAlong(poly, mode, tt, rnd, stops || []);
        pts.push(...r.pts.filter(p => p.t <= now));
        tt = r.t;
        loc = poly[poly.length - 1];
      });
      t = tt;
    }
  }
  pts.push(...stayPoints(loc, t, now, rnd));
  return pts.filter(p => p.t <= now).sort((a, b) => a.t - b.t);
}

// A short live trip for the "simulate" button: home → supermarket by bike, in real-time-ish steps.
export function liveTrip(t0) {
  const rnd = rng(t0 % 1e6);
  return moveAlong(R.bikeHS, 'bike', t0, rnd).pts;
}
export const DEMO_HOME = pt(P.H);
