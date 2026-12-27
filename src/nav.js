// Free routing (OSRM on routing.openstreetmap.de), geocoding (Photon / OpenStreetMap)
// and a turn-by-turn navigation session.
import { dist, segDist } from './geo.js';

const PROFILE = { walk: 'foot', bike: 'bike', ebike: 'bike', escooter: 'bike', car: 'car', ev: 'car', carpool: 'car', motorbike: 'car' };
export const NAV_MODES = ['walk', 'bike', 'car'];

export async function geocode(q, near) {
  const u = new URL('https://photon.komoot.io/api/');
  u.searchParams.set('q', q); u.searchParams.set('limit', '7');
  if (near) { u.searchParams.set('lat', near.lat.toFixed(4)); u.searchParams.set('lon', near.lon.toFixed(4)); }
  const r = await fetch(u);
  if (!r.ok) throw new Error('Search unavailable');
  const j = await r.json();
  return j.features.map(f => {
    const p = f.properties, [lon, lat] = f.geometry.coordinates;
    const line2 = [p.street && (p.street + (p.housenumber ? ' ' + p.housenumber : '')), p.postcode, p.city || p.town || p.village, p.country].filter(Boolean).join(', ');
    return { name: p.name || p.street || line2, sub: line2, lat, lon, kind: p.osm_value };
  });
}

export async function reverse(ll) {
  try {
    const r = await fetch(`https://photon.komoot.io/reverse?lat=${ll.lat}&lon=${ll.lon}&limit=1`);
    const p = (await r.json()).features[0]?.properties || {};
    return p.name || [p.street, p.housenumber].filter(Boolean).join(' ') || p.city || 'Dropped pin';
  } catch { return 'Dropped pin'; }
}

export async function route(from, to, mode) {
  const prof = PROFILE[mode] || 'car';
  const url = `https://routing.openstreetmap.de/routed-${prof}/route/v1/driving/${from.lon},${from.lat};${to.lon},${to.lat}?overview=full&geometries=geojson&steps=true&alternatives=false`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('Routing unavailable');
  const j = await r.json();
  if (!j.routes?.length) throw new Error('No route found');
  const rt = j.routes[0];
  const steps = rt.legs.flatMap(l => l.steps).map(s => ({
    type: s.maneuver.type, mod: s.maneuver.modifier || '', name: s.name || s.ref || '', dist: s.distance, dur: s.duration,
    at: { lat: s.maneuver.location[1], lon: s.maneuver.location[0] }, exit: s.maneuver.exit,
  }));
  // OSRM's demo bike/foot speeds are conservative; adjust to typical speeds
  const speed = { walk: 1.35, bike: 4.6, ebike: 6.2, escooter: 5.5 }[mode];
  const duration = speed ? rt.distance / speed : rt.duration;
  return { mode, distance: rt.distance, duration, coords: rt.geometry.coordinates.map(([x, y]) => ({ lat: y, lon: x })), steps };
}

export function instruction(s) {
  const on = s.name ? ` onto ${s.name}` : '';
  const dir = { left: 'left', right: 'right', 'slight left': 'slightly left', 'slight right': 'slightly right', 'sharp left': 'sharp left', 'sharp right': 'sharp right', straight: 'straight', uturn: 'around' }[s.mod] || s.mod;
  switch (s.type) {
    case 'depart': return `Head out${s.name ? ' on ' + s.name : ''}`;
    case 'arrive': return 'You have arrived';
    case 'roundabout': case 'rotary': return `At the roundabout take exit ${s.exit || 1}${on}`;
    case 'merge': return `Merge ${dir}${on}`;
    case 'fork': return `Keep ${dir}${on}`;
    case 'on ramp': return `Take the ramp${on}`;
    case 'off ramp': return `Take the exit${on}`;
    case 'end of road': return `At the end of the road turn ${dir}${on}`;
    case 'continue': case 'new name': return s.mod === 'straight' || !s.mod ? `Continue${on}` : `Bear ${dir}${on}`;
    default: return s.mod === 'uturn' ? 'Make a U-turn' : s.mod === 'straight' ? `Go straight${on}` : `Turn ${dir}${on}`;
  }
}
export const arrow = s => s.type === 'arrive' ? 'flag' : s.type === 'roundabout' || s.type === 'rotary' ? 'roundabout'
  : /left/.test(s.mod) ? 'left' : /right/.test(s.mod) ? 'right' : s.mod === 'uturn' ? 'uturn' : 'straight';

// Distance from a point to the route polyline, plus the index of the nearest segment.
export function snap(p, coords) {
  let best = Infinity, idx = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const d = segDist(p, coords[i], coords[i + 1]);
    if (d < best) { best = d; idx = i; }
  }
  return { off: best, idx };
}

export class Session {
  constructor(rt, to, cb) { this.rt = rt; this.to = to; this.cb = cb; this.step = 1; this.offCount = 0; this.started = Date.now(); this.spoken = new Set(); this.travelled = 0; this.last = null; }
  update(p) {
    const { rt } = this;
    if (this.last) this.travelled += dist(this.last, p);
    this.last = p;
    if (dist(p, this.to) < 30) return this.cb({ type: 'arrived', secs: (Date.now() - this.started) / 1000, metres: this.travelled });
    const { off, idx } = snap(p, rt.coords);
    if (off > 55) { if (++this.offCount >= 2) { this.offCount = 0; return this.cb({ type: 'reroute', from: p }); } }
    else this.offCount = 0;
    // advance to the first step whose maneuver lies ahead of us
    while (this.step < rt.steps.length - 1 && dist(p, rt.steps[this.step].at) < 18) this.step++;
    const s = rt.steps[this.step], toNext = dist(p, s.at);
    let remain = toNext;
    for (let k = this.step; k < rt.steps.length; k++) remain += rt.steps[k].dist;
    const nextText = instruction(s);
    const key = this.step + (toNext < 60 ? 'n' : 'f');
    if (!this.spoken.has(key) && (toNext < 60 || this.step === 1)) { this.spoken.add(key); speak((toNext < 60 ? '' : `In ${Math.round(toNext / 10) * 10} metres, `) + nextText); }
    this.cb({ type: 'progress', step: s, toNext, remain, idx, eta: remain / Math.max(1, rt.distance) * rt.duration });
  }
}

export function speak(text) {
  try {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text); u.lang = 'en-GB'; u.rate = 1.02;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  } catch { /* no voice */ }
}
