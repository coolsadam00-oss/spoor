// Restaurants, take-aways and cafés near you from OpenStreetMap (Overpass API, free).
import opening_hours from 'opening_hours';
import { dist } from './geo.js';

const MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

export async function nearby(c, radius = 1500) {
  const q = `[out:json][timeout:20];(nwr(around:${radius},${c.lat},${c.lon})[amenity~"^(restaurant|fast_food|cafe|ice_cream|food_court)$"][name];);out center tags 300;`;
  let lastErr;
  for (const m of MIRRORS) {
    try {
      const r = await fetch(m, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      return j.elements.map(e => place(e, c)).filter(Boolean).sort((a, b) => a.d - b.d);
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('Places unavailable');
}

function place(e, c) {
  const t = e.tags || {}, lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon;
  if (lat == null) return null;
  const p = {
    id: `${e.type}/${e.id}`, name: t.name, lat, lon, d: dist(c, { lat, lon }), type: t.amenity,
    cuisine: (t.cuisine || '').split(';').map(s => s.trim().replace(/_/g, ' ')).filter(Boolean),
    takeaway: t.takeaway === 'yes' || t.takeaway === 'only' || t.amenity === 'fast_food',
    delivery: t.delivery === 'yes', outdoor: t.outdoor_seating === 'yes', vegan: /yes|only/.test(t['diet:vegan'] || ''), vegetarian: /yes|only/.test(t['diet:vegetarian'] || ''),
    wheelchair: t.wheelchair, phone: t.phone || t['contact:phone'], web: t.website || t['contact:website'],
    addr: [t['addr:street'] && `${t['addr:street']} ${t['addr:housenumber'] || ''}`.trim(), t['addr:city']].filter(Boolean).join(', '),
    hours: t.opening_hours, open: null,
  };
  if (p.hours) {
    try { const oh = new opening_hours(p.hours, null, { tag_key: 'opening_hours' }); p.open = oh.getState(); p.nextChange = oh.getNextChange(); } catch { p.open = null; }
  }
  return p;
}

export const FILTERS = [
  ['all', 'All'], ['open', 'Open now'], ['takeaway', 'Take-away'], ['delivery', 'Delivery'],
  ['fast_food', 'Fast food'], ['restaurant', 'Restaurants'], ['cafe', 'Cafés'], ['veg', 'Vegetarian'],
];
export function applyFilter(list, f, q) {
  q = (q || '').toLowerCase();
  return list.filter(p => {
    if (q && !(p.name.toLowerCase().includes(q) || p.cuisine.some(c => c.includes(q)))) return false;
    switch (f) {
      case 'open': return p.open === true;
      case 'takeaway': return p.takeaway;
      case 'delivery': return p.delivery;
      case 'fast_food': case 'restaurant': case 'cafe': return p.type === f;
      case 'veg': return p.vegan || p.vegetarian;
      default: return true;
    }
  });
}
