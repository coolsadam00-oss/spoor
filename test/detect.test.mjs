import { demoPoints } from '../src/demo.js';
import { detect, inferAnchors } from '../src/detect.js';
import { summarize, tips, fmt, DEFAULT_FACTORS } from '../src/co2.js';
const now = new Date('2026-12-12T20:23:00+01:00').getTime();
const pts = demoPoints(8, now);
console.log('points', pts.length);
let eps = detect(pts);
const anchors = inferAnchors(eps.filter(e=>e.kind==='activity'));
eps = detect(pts, {anchors});
const f = t => new Date(t).toLocaleString('en-GB',{weekday:'short',hour:'2-digit',minute:'2-digit'});
if (process.env.V) for (const e of eps) {
  if (e.kind==='activity') console.log('  ●', f(e.start), '-', f(e.end), e.activity, e.conf);
  else console.log('  →', f(e.start), (e.distance/1000).toFixed(1)+'km', e.legs.map(l=>`${l.mode}(${(l.distance/1000).toFixed(1)}, ${Math.round((l.end-l.start)/60e3)}m)`).join(' + '));
}
const s = {factors: DEFAULT_FACTORS, occupancy:1};
const sum = summarize(eps.filter(e=>e.kind==='trip'), s);
console.log(fmt(sum.kg), sum.km.toFixed(0), fmt(sum.avoided));
console.log(tips(eps.filter(e=>e.kind==='trip'), s).map(t=>t.title+': '+fmt(t.kg)));
// assertions on the synthetic week
const trips = eps.filter(e => e.kind === 'trip');
const modes = t => t.legs.map(l => l.mode).join('+');
const expect = (cond, msg) => { if (!cond) { console.error('FAIL', msg); process.exitCode = 1; } else console.log('ok  ', msg); };
expect(trips.filter(t => modes(t) === 'walk+train+walk').length === 4, 'train commutes with walk access/egress');
expect(trips.some(t => modes(t) === 'bike+walk+train+walk'), 'bike + train commute');
expect(trips.filter(t => modes(t) === 'walk+bus+walk').length === 2, 'bus trips');
expect(trips.filter(t => modes(t) === 'car' && t.distance > 60000).length === 4, 'long car trips to Ghent');
expect(eps.filter(e => e.kind === 'activity' && e.activity === 'work').length >= 5, 'work stays recognised');
expect(!eps.some(e => e.kind === 'activity' && e.end - e.start < 8 * 60e3), 'no transfer waits left as activities');
