// CO2e accounting and personalised reduction tips.
// Default factors: kg CO2e per passenger-km, rounded from UK DESNZ greenhouse-gas
// conversion factors (2023–2024 sets). Every value is editable in Settings.
import config from './config.js';

const BASE_FACTORS = {
  walk: 0, bike: 0, ebike: 0.006, escooter: 0.035,
  bus: 0.108, tram: 0.029, metro: 0.028, train: 0.035,
  car: 0.165, carpool: 0.083, ev: 0.047, motorbike: 0.114, plane: 0.273,
};
export const DEFAULT_FACTORS = { ...BASE_FACTORS, ...config.emissionFactors };

export function legCO2(leg, s) {
  const f = (s.factors || DEFAULT_FACTORS)[leg.mode] ?? 0;
  let kg = (leg.distance / 1000) * f;
  if (leg.mode === 'car' || leg.mode === 'ev') kg /= Math.max(1, s.occupancy || 1);
  return kg;
}

export const tripCO2 = (t, s) => t.legs.reduce((a, l) => a + legCO2(l, s), 0);

// What the same trip would have emitted by solo car (baseline for "avoided").
export const carBaseline = (t, s) => (t.distance / 1000) * (s.factors || DEFAULT_FACTORS).car;

export function summarize(trips, s) {
  const byMode = {}, byDay = {};
  let kg = 0, km = 0, base = 0;
  for (const t of trips) {
    for (const l of t.legs) {
      const c = legCO2(l, s);
      byMode[l.mode] = byMode[l.mode] || { kg: 0, km: 0, n: 0 };
      byMode[l.mode].kg += c; byMode[l.mode].km += l.distance / 1000; byMode[l.mode].n++;
      kg += c; km += l.distance / 1000;
    }
    base += carBaseline(t, s);
    const day = dayKey(t.start);
    byDay[day] = byDay[day] || {};
    for (const l of t.legs) byDay[day][l.mode] = (byDay[day][l.mode] || 0) + legCO2(l, s);
  }
  return { kg, km, base, avoided: Math.max(0, base - kg), byMode, byDay, n: trips.length };
}

export function dayKey(t) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Eco score 0–100: share of distance by low-carbon modes, weighted by intensity vs solo car.
export function ecoScore(sum, s) {
  if (!sum.km) return null;
  const perKm = sum.kg / sum.km, car = (s.factors || DEFAULT_FACTORS).car;
  return Math.max(0, Math.min(100, Math.round(100 * (1 - perKm / car))));
}

// Rule-based, data-driven tips with an estimated weekly saving.
export function tips(trips, s) {
  const F = s.factors || DEFAULT_FACTORS, out = [];
  const car = trips.filter(t => t.legs.some(l => ['car', 'ev', 'carpool', 'motorbike'].includes(l.mode)));
  const short = car.filter(t => t.distance < 3000);
  if (short.length) {
    const kg = short.reduce((a, t) => a + tripCO2(t, s), 0);
    out.push({ id: 'short', icon: 'bike', title: `${short.length} car trip${short.length > 1 ? 's' : ''} under 3 km`,
      body: `These are 10–15 minutes by bike. Cycling them would have saved about ${fmt(kg)} this week.`, kg });
  }
  const mid = car.filter(t => t.distance >= 3000 && t.distance < 12000);
  if (mid.length >= 2) {
    const kg = mid.reduce((a, t) => a + tripCO2(t, s) - (t.distance / 1000) * F.ebike, 0);
    out.push({ id: 'ebike', icon: 'bike', title: 'E-bike range trips', body: `${mid.length} car trips were 3–12 km, the sweet spot for an e-bike. Potential saving: ${fmt(kg)}.`, kg });
  }
  // repeated long car trip between the same two places = commute
  const pairs = {};
  for (const t of car.filter(t => t.distance > 12000)) {
    const k = [t.from, t.to].map(p => `${p.lat.toFixed(2)},${p.lon.toFixed(2)}`).sort().join('|');
    (pairs[k] = pairs[k] || []).push(t);
  }
  for (const list of Object.values(pairs)) {
    if (list.length < 2) continue;
    const km = list.reduce((a, t) => a + t.distance / 1000, 0);
    const kg = list.reduce((a, t) => a + tripCO2(t, s), 0) - km * F.train;
    out.push({ id: 'commute', icon: 'train', title: 'A regular car route', body: `You drove the same ${Math.round(km / list.length)} km route ${list.length}× this week. By train it would emit about ${Math.round((1 - F.train / F.car) * 100)}% less: roughly ${fmt(kg)} saved.`, kg });
  }
  const solo = car.filter(t => t.legs.some(l => l.mode === 'car') && t.distance > 8000);
  if (solo.length && (s.occupancy || 1) < 2) {
    const kg = solo.reduce((a, t) => a + tripCO2(t, s), 0) / 2;
    out.push({ id: 'pool', icon: 'car', title: 'Share the ride', body: `Carpooling halves each person's emissions. With one passenger on your longer drives you'd save ${fmt(kg)}.`, kg });
  }
  if (car.length) {
    const kg = car.reduce((a, t) => a + tripCO2(t, s), 0) * 0.08;
    out.push({ id: 'eco', icon: 'leaf', title: 'Drive smoother', body: `Gentle acceleration, early gear changes and correct tyre pressure typically cut fuel use 5–10%. That's ~${fmt(kg)} on this week's driving.`, kg });
  }
  const fly = trips.filter(t => t.legs.some(l => l.mode === 'plane'));
  if (fly.length) {
    const kg = fly.reduce((a, t) => a + tripCO2(t, s), 0) * (1 - F.train / F.plane);
    out.push({ id: 'fly', icon: 'plane', title: 'Rail instead of flying', body: `For trips under ~700 km, high-speed rail is often as fast door-to-door and emits a fraction of the CO₂ (about ${fmt(kg)} here).`, kg });
  }
  // chained errands: >= 3 car trips on one day with short stops
  const perDay = {};
  for (const t of car) (perDay[dayKey(t.start)] = perDay[dayKey(t.start)] || []).push(t);
  if (Object.values(perDay).some(l => l.length >= 3))
    out.push({ id: 'chain', icon: 'route', title: 'Chain your errands', body: 'On some days you made 3+ separate car trips. Combining stops into one loop cuts cold starts and distance.', kg: 0.5 });
  if (!out.length) out.push({ id: 'great', icon: 'leaf', title: 'Low-carbon week', body: 'Most of your distance was by foot, bike or public transport. Keep it up, and invite a colleague to join.', kg: 0 });
  return out.sort((a, b) => b.kg - a.kg);
}

export const fmt = kg => kg >= 10 ? `${Math.round(kg)} kg` : kg >= 1 ? `${kg.toFixed(1)} kg` : `${Math.round(kg * 1000)} g`;
