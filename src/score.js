// Green points: reward low-carbon kilometres and keeping the diary accurate.
import { dayKey } from './co2.js';

export const PTS_PER_KM = { walk: 10, bike: 8, ebike: 6, escooter: 4, bus: 5, tram: 5, metro: 5, train: 5, carpool: 2, ev: 1, car: 0, motorbike: 0, plane: 0 };
const GREEN = new Set(['walk', 'bike', 'ebike', 'escooter', 'bus', 'tram', 'metro', 'train']);

export function isoWeek(t = Date.now()) {
  const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const w1 = new Date(d.getFullYear(), 0, 4);
  const n = 1 + Math.round(((d - w1) / 864e5 - 3 + ((w1.getDay() + 6) % 7)) / 7);
  return `${d.getFullYear()}-W${String(n).padStart(2, '0')}`;
}
export function weekStart(t = Date.now()) { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); }

export function tripPoints(t) {
  let p = 0;
  for (const l of t.legs) p += (PTS_PER_KM[l.mode] ?? 0) * l.distance / 1000;
  if (t.validated) p += 5;
  return Math.round(p);
}

export function weekScore(trips, start) {
  const end = start + 7 * 864e5, wk = trips.filter(t => t.start >= start && t.start < end);
  let pts = 0, green = 0, carDays = new Set(), days = new Set();
  for (const t of wk) {
    pts += tripPoints(t);
    days.add(dayKey(t.start));
    for (const l of t.legs) { if (GREEN.has(l.mode)) green += l.distance / 1000; if (['car', 'ev', 'motorbike'].includes(l.mode)) carDays.add(dayKey(t.start)); }
  }
  const carFree = [...days].filter(d => !carDays.has(d)).length;
  pts += carFree * 20;
  return { points: pts, green, carFree, trips: wk.length };
}

export const BADGES = [
  { id: 'first', name: 'First trace', need: s => s.allTrips >= 1, hint: 'Record your first trip' },
  { id: 'walker', name: 'Walker', need: s => s.walkKm >= 10, hint: 'Walk 10 km' },
  { id: 'cyclist', name: 'Pedal power', need: s => s.bikeKm >= 50, hint: 'Cycle 50 km' },
  { id: 'rail', name: 'Rail rider', need: s => s.railKm >= 100, hint: 'Travel 100 km by train' },
  { id: 'nocar', name: 'Car-free week', need: s => s.carFreeWeek, hint: 'A week with no car trips' },
  { id: 'editor', name: 'Fact checker', need: s => s.confirmed >= 10, hint: 'Confirm 10 trips' },
  { id: 'hi', name: 'High scorer', need: s => s.best >= 500, hint: 'Score 500 points in one week' },
  { id: 'courier', name: 'Green courier', need: s => s.greenShifts >= 1, hint: 'Finish a courier shift by bike' },
];
