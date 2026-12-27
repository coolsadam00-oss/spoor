import './style.css';
import L from 'leaflet';
import * as S from './store.js';
import * as E from './engine.js';
import * as T from './tracker.js';
import * as Api from './api.js';
import * as Nav from './nav.js';
import * as Food from './food.js';
import * as Score from './score.js';
import config from './config.js';
import * as Extras from './extras/index.js';
import { creditsCard } from './credits.js';
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MODES, ACTIVITIES } from './detect.js';
import { DEFAULT_FACTORS, legCO2, tripCO2, summarize, ecoScore, tips, fmt, dayKey } from './co2.js';
import { demoPoints, liveTrip } from './demo.js';
import { simplify, dist, pathLength } from './geo.js';
import { icon, logo } from './icons.js';

// ---------------------------------------------------------------- state
const DEF = {
  skin: config.theme, factors: { ...DEFAULT_FACTORS }, carType: 'petrol', occupancy: 1, offsetPrice: config.offsetPricePerTonne,
  autoSync: true, distanceFilter: 15, onboarded: false, demo: false, tracking: false,
};
const F = config.features;
const CAR = { petrol: DEFAULT_FACTORS.car, diesel: 0.170, hybrid: 0.120, phev: 0.093, electric: 0.047 };
const SKINS = [
  ['transit', 'Transit', '#f7f6f2', '#e4312b', '#15171a'], ['night', 'Night line', '#111215', '#ff5b4a', '#f2f1ec'],
  ['topo', 'Topo', '#e9ddc5', '#1f47d6', '#2a2017'], ['riso', 'Riso', '#ffd4dd', '#1d2fb5', '#1d2fb5'], ['lichen', 'Lichen', '#dde4cc', '#ff6436', '#142c26'],
];
const st = { tab: 'diary', day: dayKey(Date.now()), set: { ...DEF }, tracking: false, period: 7, buf: [], lastProc: 0, todayPts: 0, lastFix: null };
let dayMap = null, sheetMap = null;
const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const hm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
const dur = ms => { const m = Math.round(ms / 60e3); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const km = m => m >= 10000 ? `${Math.round(m / 1000)} km` : `${(m / 1000).toFixed(1)} km`;
const dayStart = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
const settings = () => ({ ...st.set, factors: { ...st.set.factors, car: CAR[st.set.carType] ?? st.set.factors.car } });

async function saveSet(patch) { Object.assign(st.set, patch); await S.set('settings', st.set); }
function toast(msg) {
  document.querySelectorAll('.toast').forEach(n => n.remove());
  const n = document.createElement('div'); n.className = 'toast'; n.textContent = msg; n.setAttribute('role', 'status');
  document.body.appendChild(n); setTimeout(() => n.remove(), 2600);
}

// ---------------------------------------------------------------- map helpers
function baseMap(el, opts = {}) {
  const m = L.map(el, { zoomControl: false, attributionControl: true, ...opts });
  const dark = css('--tiles') === 'dark';
  let vector = false;
  try {
    const c = document.createElement('canvas');
    vector = !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch { vector = false; }
  if (vector) {
    // OpenFreeMap: free vector tiles from OpenStreetMap, no key, no limits
    maplibreGL({ style: `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'liberty'}`, attribution: '<a href="https://openfreemap.org">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(m);
  } else {
    L.tileLayer(`https://{s}.basemaps.cartocdn.com/${dark ? 'dark_all' : 'light_all'}/{z}/{x}/{y}{r}.png`, { maxZoom: 19, subdomains: 'abcd', attribution: '© OpenStreetMap © CARTO' }).addTo(m);
  }
  return m;
}
const ll = g => g.map(([a, b]) => [a, b]);
function drawLegs(m, trips, { casing = true, weight = 6 } = {}) {
  const g = L.featureGroup().addTo(m);
  for (const t of trips) for (const l of t.legs) {
    const pts = ll(l.geom);
    if (casing) L.polyline(pts, { color: css('--surface'), weight: weight + 5, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(g);
    L.polyline(pts, { color: css('--' + l.mode) || css('--car'), weight, opacity: 1, lineCap: 'round', lineJoin: 'round', dashArray: l.mode === 'walk' ? '1 10' : null }).addTo(g);
  }
  return g;
}
const pinIcon = n => L.divIcon({ className: '', html: `<div class="stop-pin">${n}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] });
const flagIcon = n => L.divIcon({ className: '', html: `<div class="flag"><span>${n}</span></div>`, iconSize: [34, 34], iconAnchor: [17, 34] });

// ---------------------------------------------------------------- shell
function applyBrand() { document.documentElement.style.setProperty('--accent', config.accentColor); }
function shell() {
  document.documentElement.dataset.skin = st.set.skin;
  applyBrand();
  $('#app').innerHTML = `
    <header class="top">
      <div class="logo">${logo}<span>${esc(config.name)}</span></div>
      ${st.set.demo ? '<span class="sample">Sample week</span>' : ''}
      <button class="pill ${st.tracking ? 'on' : ''}" id="trk" aria-label="Tracking status"><span class="dot"></span><span>${st.tracking ? 'Recording' : 'Paused'}</span></button>
    </header>
    <main id="view"></main>
    <nav class="tabs" aria-label="Sections">
      ${[['diary', 'diary', 'Diary'], ...(F.navigate ? [['go', 'go', 'Go']] : []), ...(F.food ? [['food', 'food', 'Food']] : []), ['footprint', 'leaf', 'CO₂'], ...(F.score ? [['score', 'trophy', 'Score']] : []), ['you', 'user', 'You']].map(([k, i, l]) =>
        `<button data-tab="${k}" ${st.tab === k ? 'aria-current="page"' : ''}>${icon(i)}<span>${l}</span></button>`).join('')}
    </nav>`;
  $('nav.tabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b) { st.tab = b.dataset.tab; render(); } };
  $('#trk').onclick = () => { st.tab = 'you'; render(); };
}

async function render() {
  shell();
  if (goSession && st.tab !== 'go') stopNav();
  if (st.tab === 'diary') await diary();
  else if (st.tab === 'go') await go();
  else if (st.tab === 'food') await food();
  else if (st.tab === 'footprint') await footprint();
  else if (st.tab === 'score') await score();
  else await you();
}

// ---------------------------------------------------------------- diary
async function diary() {
  const v = $('#view');
  const d0 = dayStart(st.day), d1 = d0 + 864e5 - 1;
  const eps = await S.episodes(d0, d1);
  const trips = eps.filter(e => e.kind === 'trip' && e.start >= d0);
  const s = settings(), sum = summarize(trips, s);
  // day strip: last 14 days with CO2 bars
  const all = await S.episodes(dayStart(dayKey(Date.now() - 13 * 864e5)), Infinity);
  const perDay = {};
  for (const t of all.filter(e => e.kind === 'trip')) perDay[dayKey(t.start)] = (perDay[dayKey(t.start)] || 0) + tripCO2(t, s);
  const maxKg = Math.max(1, ...Object.values(perDay));
  const days = [];
  for (let k = 13; k >= 0; k--) { const t = Date.now() - k * 864e5; days.push(dayKey(t)); }
  const modeKm = {};
  for (const t of trips) for (const l of t.legs) modeKm[l.mode] = (modeKm[l.mode] || 0) + l.distance;
  const totalM = Object.values(modeKm).reduce((a, b) => a + b, 0);

  v.innerHTML = `
    <div class="days" id="days">${days.map(k => {
      const dt = new Date(dayStart(k));
      return `<button class="day" data-day="${k}" ${k === st.day ? 'aria-current="true"' : ''}><small>${dt.toLocaleDateString([], { weekday: 'short' })}</small><b>${dt.getDate()}</b><i><span style="width:${Math.round(100 * (perDay[k] || 0) / maxKg)}%"></span></i></button>`;
    }).join('')}</div>
    <div class="mapwrap"><div class="map" id="daymap"></div><span class="maplabel">${new Date(d0).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</span></div>
    <div class="sum"><div><b>${trips.length}</b><small>trips</small></div><div><b>${km(sum.km * 1000)}</b><small>travelled</small></div><div><b>${fmt(sum.kg)}</b><small>CO₂e</small></div></div>
    <div class="share" aria-label="Distance by mode">${Object.entries(modeKm).sort((a, b) => b[1] - a[1]).map(([m, x]) => `<span title="${MODES[m].label}" style="width:${100 * x / totalM}%;background:var(--${m})"></span>`).join('')}</div>
    ${st.set.demo && st.day === dayKey(Date.now()) ? `<div class="row2" style="padding:10px var(--pad) 0"><button class="btn" id="sim">${icon('play')}Simulate a live trip</button></div>` : ''}
    <h2>Timeline <small>${eps.some(e => !e.validated && (e.conf < .5 || e.legs?.some(l => l.conf < .6))) ? 'tap to check or correct' : 'tap any stop or trip to edit'}</small></h2>
    ${eps.length ? `<ol class="line">${timeline(eps, d0, d1, s)}</ol>` : `<div class="empty">No movement recorded for this day yet.<br>${st.tracking ? 'Recording is on. Trips appear after your first stop.' : 'Turn on recording under You.'}</div>`}`;
  $('#days').onclick = e => { const b = e.target.closest('[data-day]'); if (b) { st.day = b.dataset.day; diary(); } };
  $('#days').scrollLeft = 1e5;
  v.querySelectorAll('[data-ep]').forEach(b => b.onclick = () => openEditor(b.dataset.ep));
  if ($('#sim')) $('#sim').onclick = simulate;

  if (dayMap) dayMap.remove();
  dayMap = baseMap($('#daymap'));
  const g = drawLegs(dayMap, trips);
  let n = 0;
  for (const a of eps.filter(e => e.kind === 'activity')) L.marker([a.lat, a.lon], { icon: pinIcon(++n) }).addTo(g).on('click', () => openEditor(a.id));
  if (g.getLayers().length) dayMap.fitBounds(g.getBounds(), { padding: [28, 28], maxZoom: 15 });
  else dayMap.setView([config.mapStart.lat, config.mapStart.lon], 9);
}

function timeline(eps, d0, d1, s) {
  let n = 0;
  return eps.map(e => {
    if (e.kind === 'activity') {
      n++;
      const a = Math.max(e.start, d0), b = Math.min(e.end, d1), open = e.end >= Date.now() - 6e5 && d1 > Date.now();
      const label = ACTIVITIES[e.activity] || 'Stop';
      const badge = e.validated ? '<span class="badge ok">Confirmed</span>' : e.edited ? '<span class="badge ok">Edited</span>' : e.conf < .5 ? '<span class="badge ask">Check</span>' : '';
      return `<li class="act"><button class="row" data-ep="${e.id}"><span class="t">${hm(a)}</span><span class="rail"><span class="station">${icon(e.activity || 'other')}</span></span>
        <span class="body"><span class="h">${n}. ${esc(label)} ${badge}<span class="chev">${icon('right')}</span></span>
        <span class="s">${e.place && e.place !== label ? esc(e.place) + ' · ' : ''}${open ? 'since ' + hm(e.start) : dur(b - a)}${e.start < d0 ? ' (from previous day)' : ''}${e.note ? ' · ' + esc(e.note) : ''}</span></span></button></li>`;
    }
    const legs = e.legs.map((l, i) => {
      const badge = i ? '' : e.validated ? '<span class="badge ok">Confirmed</span>' : e.edited ? '<span class="badge ok">Edited</span>' : e.legs.some(x => x.conf < .6) ? '<span class="badge ask">Check</span>' : '';
      return `<li class="leg" style="--c:var(--${l.mode})"><button class="row" data-ep="${e.id}"><span class="t">${hm(l.start)}</span><span class="rail"></span>
        <span class="body"><span class="h">${icon(MODES[l.mode]?.icon || l.mode)}${MODES[l.mode]?.label || l.mode} ${badge}</span>
        <span class="s">${dur(l.end - l.start)} · ${km(l.distance)} · ${fmt(legCO2(l, s))} CO₂e${l.route ? ' · route edited' : ''}${i === 0 && e.ongoing ? ' · in progress' : ''}</span></span></button></li>`;
    }).join('');
    return legs;
  }).join('');
}

// ---------------------------------------------------------------- editor sheet
async function openEditor(id, mode = null) {
  const ep = await E.getEp(id);
  if (!ep) return;
  document.querySelectorAll('.sheet').forEach(n => n.remove());
  const sh = document.createElement('section');
  sh.className = 'sheet'; sh.setAttribute('role', 'dialog'); sh.setAttribute('aria-modal', 'true');
  document.body.appendChild(sh);
  const s = settings();
  const hist = await E.history(id);
  const list = await S.episodes();
  const next = list[list.findIndex(e => e.id === id) + 1];
  const isTrip = ep.kind === 'trip';
  const title = isTrip ? `Trip ${hm(ep.start)} → ${hm(ep.end)}` : `${ACTIVITIES[ep.activity] || 'Stop'} ${hm(ep.start)}–${hm(ep.end)}`;
  const actChips = (sel, name) => `<div class="chips" data-chips="${name}">${Object.entries(ACTIVITIES).map(([k, l]) => `<button class="chip" data-v="${k}" aria-pressed="${k === sel}">${icon(k)}${l}</button>`).join('')}</div>`;
  const toTime = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

  sh.innerHTML = `<div class="inner">
    <div class="bar"><button class="icon-btn" id="close" aria-label="Close">${icon('x')}</button><h3>${title}</h3>
      ${ep.validated ? '<span class="badge ok">Confirmed</span>' : `<button class="btn pri" id="ok">${icon('check')}Confirm</button>`}</div>
    <div class="mapwrap"><div class="map" id="smap"></div><div class="tools" id="tools"></div></div>
    <p class="hint" id="hint"></p>
    ${isTrip ? `
      <div class="card"><b>Trip purpose</b><p class="note" style="margin:2px 0 8px">Activity at the destination${next?.place ? ' · ' + esc(next.place) : ''}</p>${actChips(next?.activity, 'purpose')}</div>
      <div class="card leginfo"><b>Mode per leg</b>${ep.legs.map((l, i) => `
        <div class="legcard" style="--c:var(--${l.mode})"><div class="h">${icon(MODES[l.mode]?.icon)} Leg ${i + 1}: ${MODES[l.mode]?.label}<small>${hm(l.start)}–${hm(l.end)} · ${km(l.distance)} · ${fmt(legCO2(l, s))}${l.conf < 1 ? ` · ${Math.round(l.conf * 100)}% sure` : ''}</small></div>
        <div class="chips" data-leg="${i}">${Object.entries(MODES).map(([k, m]) => `<button class="chip" style="--c:var(--${k})" data-v="${k}" aria-pressed="${k === l.mode}">${icon(m.icon)}${m.label}</button>`).join('')}</div></div>`).join('')}
        <div class="stat"><span>Total</span><span>${km(ep.distance)} · ${fmt(tripCO2(ep, s))} CO₂e</span></div>
      </div>` : `
      <div class="card"><b>What were you doing?</b>${actChips(ep.activity, 'act')}
        <label class="f">Place name<input type="text" id="pname" value="${esc(ep.place || '')}" placeholder="e.g. Delhaize Kessel-Lo" maxlength="60"></label>
        <label class="toggle">Remember this place for future stops<input type="checkbox" class="switch" id="remember"></label>
        <button class="btn ink" id="saveact" style="width:100%">${icon('check')}Save activity</button>
      </div>`}
    <div class="card"><b>Times</b><div class="times">
      <label class="f">Start<input type="time" id="t0" value="${toTime(ep.start)}"></label>
      <label class="f">End<input type="time" id="t1" value="${toTime(ep.end)}"></label></div>
      <button class="btn" id="savet" style="width:100%">${icon('clock')}Apply times</button>
      <p class="note" style="margin:8px 0 0">Neighbouring stops and trips shift to stay continuous.</p></div>
    <div class="card"><label class="f" style="margin-top:0">Note<textarea id="note" maxlength="500" placeholder="Anything worth remembering about this ${isTrip ? 'trip' : 'stop'}">${esc(ep.note || '')}</textarea></label></div>
    ${isTrip ? `<div class="row2" style="padding:0 var(--pad)"><button class="btn danger" id="del">${icon('trash')}Not a trip: remove</button></div>` : ''}
    <h2>Change history <small>${hist.length ? hist.length + ' change' + (hist.length > 1 ? 's' : '') : 'original detection'}</small></h2>
    <div class="card"><ul class="hist">${hist.length ? hist.map(h => `<li><span>${new Date(h.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span><span>${esc(describe(h))}</span></li>`).join('') : '<li><span>Auto</span><span>Detected from GPS · nothing changed yet</span></li>'}</ul></div>
  </div>`;

  const reopen = () => openEditor(id);
  const close = () => { sh.remove(); if (sheetMap) { sheetMap.remove(); sheetMap = null; } render(); };
  sh._close = close;
  $('#close', sh).onclick = close;
  if ($('#ok', sh)) $('#ok', sh).onclick = async () => { await E.validate(id); toast('Confirmed'); reopen(); };
  sh.querySelectorAll('[data-leg] .chip').forEach(b => b.onclick = async () => { await E.setLegMode(id, +b.parentElement.dataset.leg, b.dataset.v); reopen(); });
  sh.querySelectorAll('[data-chips=purpose] .chip').forEach(b => b.onclick = async () => { await E.setPurpose(id, b.dataset.v); reopen(); });
  sh.querySelectorAll('[data-chips=act] .chip').forEach(b => b.onclick = () => sh.querySelectorAll('[data-chips=act] .chip').forEach(c => c.setAttribute('aria-pressed', c === b)));
  if ($('#saveact', sh)) $('#saveact', sh).onclick = async () => {
    const sel = $('[data-chips=act] [aria-pressed=true]', sh)?.dataset.v || ep.activity;
    await E.setActivity(id, sel, $('#pname', sh).value.trim(), $('#remember', sh).checked);
    toast($('#remember', sh).checked ? 'Saved. Future stops here will be recognised.' : 'Saved'); reopen();
  };
  $('#savet', sh).onclick = async () => {
    const base = new Date(ep.start); base.setHours(0, 0, 0, 0);
    const parse = (v, ref) => { const [h, m] = v.split(':').map(Number); const d = new Date(ref); d.setHours(h, m, 0, 0); return d.getTime(); };
    const a = parse($('#t0', sh).value, ep.start), b = parse($('#t1', sh).value, ep.end);
    if (!(b > a)) return toast('End must be after start');
    await E.setTimes(id, a, b); toast('Times updated'); reopen();
  };
  $('#note', sh).onchange = async e => { await E.setNote(id, e.target.value.trim()); toast('Note saved'); };
  if ($('#del', sh)) $('#del', sh).onclick = async () => {
    const b = $('#del', sh);
    if (b.dataset.armed) { await E.removeTrip(id); toast('Trip removed'); close(); }
    else { b.dataset.armed = 1; b.innerHTML = `${icon('trash')}Tap again to remove`; }
  };

  // map
  sheetMap = baseMap($('#smap', sh));
  if (isTrip) tripMap(ep, sh, mode, reopen); else {
    L.marker([ep.lat, ep.lon], { icon: pinIcon('●') }).addTo(sheetMap);
    L.circle([ep.lat, ep.lon], { radius: 120, color: css('--accent'), weight: 2, fillOpacity: .08 }).addTo(sheetMap);
    sheetMap.setView([ep.lat, ep.lon], 16);
    $('#hint', sh).textContent = `Detected ${Math.round((ep.conf || 0) * 100)}% sure from time of day, duration and your usual places.`;
  }
}

function describe(h) {
  const a = h.after, b = h.before;
  switch (h.op) {
    case 'mode': return `Leg ${a.leg + 1}: ${MODES[b.mode]?.label} → ${MODES[a.mode]?.label}`;
    case 'activity': return `Activity: ${ACTIVITIES[b.activity] || '—'} → ${ACTIVITIES[a.activity]}${a.place ? ' (' + a.place + ')' : ''}`;
    case 'times': return `Times changed${a.start ? ' start ' + hm(a.start) : ''}${a.end ? ' end ' + hm(a.end) : ''}`;
    case 'route': return `Route redrawn (${a.how}) · ${km(b.distance)} → ${km(a.distance)}`;
    case 'endpoint': return `${a.from ? 'Start' : 'End'} point moved`;
    case 'location': return 'Location moved with trip endpoint';
    case 'note': return `Note: “${a}”`;
    case 'confirm': return 'Confirmed as correct';
    case 'merge': return 'Merged with following stop';
    case 'delete': return 'Removed';
    default: return h.op;
  }
}

function tripMap(ep, sh, mode, reopen) {
  const tools = $('#tools', sh), hint = $('#hint', sh);
  const g = drawLegs(sheetMap, [ep]);
  const A = L.marker([ep.from.lat, ep.from.lon], { icon: flagIcon('A') }).addTo(sheetMap);
  const B = L.marker([ep.to.lat, ep.to.lon], { icon: flagIcon('B') }).addTo(sheetMap);
  sheetMap.fitBounds(g.getBounds(), { padding: [40, 40] });
  const idle = () => {
    tools.innerHTML = `<button class="btn" id="er">${icon('route')}Edit route</button><button class="btn" id="ee">${icon('move')}Move start / end</button>`;
    hint.textContent = 'Route reconstructed from GPS. Correct it if you took another way.';
    $('#er', tools).onclick = () => routeEdit(0);
    $('#ee', tools).onclick = endEdit;
  };
  const endEdit = () => {
    A.dragging.enable(); B.dragging.enable();
    hint.textContent = 'Drag flag A (start) or B (end) to the right place. The stop next to it moves too.';
    tools.innerHTML = `<button class="btn" id="cx">Cancel</button><button class="btn pri" id="sv">${icon('check')}Save points</button>`;
    $('#cx', tools).onclick = reopen;
    $('#sv', tools).onclick = async () => {
      const a = A.getLatLng(), b = B.getLatLng();
      if (dist({ lat: a.lat, lon: a.lng }, ep.from) > 3) await E.moveEndpoint(ep.id, 'from', { lat: a.lat, lon: a.lng });
      if (dist({ lat: b.lat, lon: b.lng }, ep.to) > 3) await E.moveEndpoint(ep.id, 'to', { lat: b.lat, lon: b.lng });
      toast('Start / end updated'); reopen();
    };
  };
  const routeEdit = li => {
    g.remove(); A.remove(); B.remove();
    const others = drawLegs(sheetMap, [{ legs: ep.legs.filter((_, i) => i !== li) }], { casing: false, weight: 4 });
    others.setStyle({ opacity: .35 });
    const leg = ep.legs[li], color = css('--' + leg.mode);
    let pts = simplify(leg.geom.map(([lat, lon]) => ({ lat, lon })), 14).map(p => L.latLng(p.lat, p.lon));
    const line = L.polyline(pts, { color, weight: 7, lineCap: 'round', lineJoin: 'round' }).addTo(sheetMap);
    sheetMap.fitBounds(line.getBounds(), { padding: [30, 30], maxZoom: 17 });
    let marks = [];
    const vIcon = L.divIcon({ className: '', html: '<div class="vtx"></div>', iconSize: [18, 18], iconAnchor: [9, 9] });
    const redraw = () => { pts = marks.map(m => m.getLatLng()); line.setLatLngs(pts); };
    const mk = (p, at = marks.length) => {
      const m = L.marker(p, { icon: vIcon, draggable: true }).addTo(sheetMap);
      m.on('drag', redraw);
      const rm = () => { if (marks.length > 2) { m.remove(); marks.splice(marks.indexOf(m), 1); redraw(); } };
      m.on('contextmenu', rm); m.on('dblclick', rm);
      marks.splice(at, 0, m); return m;
    };
    const rebuild = list => { marks.forEach(m => m.remove()); marks = []; list.forEach(p => mk(p)); redraw(); };
    rebuild(pts);
    line.on('click', e => {
      let best = 0, bd = Infinity;
      for (let i = 0; i < pts.length - 1; i++) {
        const d = L.LineUtil.pointToSegmentDistance(sheetMap.latLngToLayerPoint(e.latlng), sheetMap.latLngToLayerPoint(pts[i]), sheetMap.latLngToLayerPoint(pts[i + 1]));
        if (d < bd) { bd = d; best = i; }
      }
      mk(e.latlng, best + 1); redraw();
    });
    hint.textContent = 'Drag the dots to reshape. Tap the line to add a dot; long-press or double-tap a dot to remove it. “Snap to roads” follows the street network.';
    tools.innerHTML = `${ep.legs.length > 1 ? ep.legs.map((l, i) => `<button class="btn ${i === li ? 'ink' : ''}" data-li="${i}">${MODES[l.mode].label}</button>`).join('') : ''}
      <button class="btn" id="snap">${icon('magnet')}Snap to roads</button><button class="btn" id="rst">${icon('undo')}GPS trace</button>
      <button class="btn" id="cx">Cancel</button><button class="btn pri" id="sv">${icon('check')}Save route</button>`;
    let how = 'manual';
    tools.querySelectorAll('[data-li]').forEach(b => b.onclick = () => { if (+b.dataset.li !== li) { marks.forEach(m => m.remove()); line.remove(); others.remove(); drawLegs(sheetMap, [ep]); routeEdit(+b.dataset.li); } });
    $('#rst', tools).onclick = () => { rebuild(simplify(leg.geom.map(([lat, lon]) => ({ lat, lon })), 14).map(p => L.latLng(p.lat, p.lon))); how = 'manual'; };
    $('#cx', tools).onclick = reopen;
    $('#sv', tools).onclick = async () => {
      const latlngs = how === 'snapped' ? line.getLatLngs() : pts;
      await E.setRoute(ep.id, li, latlngs, how); toast('Route saved'); reopen();
    };
    $('#snap', tools).onclick = async () => {
      const prof = { walk: 'foot', bike: 'bike', ebike: 'bike', escooter: 'bike' }[leg.mode] || 'car';
      if (['train', 'plane', 'metro', 'tram'].includes(leg.mode)) return toast('Snapping is for road, bike and foot routes');
      const step = Math.max(1, Math.ceil(pts.length / 24));
      const wp = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map(p => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
      try {
        const r = await fetch(`https://routing.openstreetmap.de/routed-${prof}/route/v1/driving/${wp}?overview=full&geometries=geojson`);
        const j = await r.json();
        const coords = j.routes[0].geometry.coordinates.map(([x, y]) => L.latLng(y, x));
        line.setLatLngs(coords); pts = coords; how = 'snapped';
        marks.forEach(m => m.remove()); marks = [];
        toast(`Snapped: ${km(j.routes[0].distance)}. Save to keep it.`);
      } catch { toast('Routing service unreachable. Check the connection.'); }
    };
  };
  if (mode === 'route') routeEdit(0); else idle();
}

// ---------------------------------------------------------------- footprint
async function footprint() {
  const v = $('#view'), s = settings(), P = st.period;
  const end = dayStart(dayKey(Date.now())) + 864e5, start = end - P * 864e5, prevStart = start - P * 864e5;
  const all = (await S.episodes(prevStart, end)).filter(e => e.kind === 'trip');
  const cur = all.filter(t => t.start >= start), prev = all.filter(t => t.start < start && t.start >= prevStart);
  const sum = summarize(cur, s), psum = summarize(prev, s), score = ecoScore(sum, s);
  const delta = psum.kg ? (sum.kg - psum.kg) / psum.kg : null;
  const days = []; for (let t = start; t < end; t += 864e5) days.push(dayKey(t + 36e5));
  const dayTot = days.map(k => Object.values(sum.byDay[k] || {}).reduce((a, b) => a + b, 0));
  const max = Math.max(0.5, ...dayTot);
  const carFree = days.filter(k => !Object.keys(sum.byDay[k] || {}).some(m => ['car', 'ev', 'carpool', 'motorbike'].includes(m))).length;
  const modes = Object.entries(sum.byMode).sort((a, b) => b[1].kg - a[1].kg || b[1].km - a[1].km);
  const maxM = Math.max(0.001, ...modes.map(([, x]) => x.kg));
  const yearT = sum.kg / P * 365 / 1000;
  const C = 2 * Math.PI * 40;
  v.innerHTML = `
    <div style="display:flex;align-items:center;padding:4px var(--pad) 10px"><b style="font-size:22px;font-weight:800">Your footprint</b>
      <div class="seg" id="per">${[7, 30].map(p => `<button data-p="${p}" aria-pressed="${p === P}">${p} days</button>`).join('')}</div></div>
    <div class="hero">
      <div class="k">Travel emissions, last ${P} days</div>
      <div class="big">${sum.kg >= 100 ? Math.round(sum.kg) : sum.kg.toFixed(1)}<small> kg CO₂e</small></div>
      <div class="delta">${delta == null ? 'First period recorded' : `${delta <= 0 ? '▼' : '▲'} ${Math.abs(Math.round(delta * 100))}% vs previous ${P} days`}</div>
      <div class="ring" aria-label="Eco score ${score ?? 'not available'} out of 100">
        <svg viewBox="0 0 92 92"><circle cx="46" cy="46" r="40" fill="none" stroke="currentColor" stroke-opacity=".18" stroke-width="9"/>
        <circle cx="46" cy="46" r="40" fill="none" stroke="var(--accent)" stroke-width="9" stroke-linecap="round" stroke-dasharray="${C * (score || 0) / 100} ${C}" transform="rotate(-90 46 46)"/></svg>
        <b>${score ?? '–'}</b><small>eco score</small></div>
    </div>
    <div class="kpis">
      <div class="kpi"><b class="acc">${fmt(sum.avoided)}</b><small>avoided vs driving everything solo</small></div>
      <div class="kpi"><b>€${(sum.kg / 1000 * s.offsetPrice).toFixed(2)}</b><small>to offset at €${s.offsetPrice}/t</small></div>
      <div class="kpi"><b>${carFree}/${P}</b><small>car-free days</small></div>
      <div class="kpi"><b>${yearT.toFixed(2)} t</b><small>per year at this pace</small></div>
    </div>
    <div class="card"><b>Daily emissions by mode</b>
      <div class="bars">${days.map((k, i) => `<div class="col">${Object.entries(sum.byDay[k] || {}).filter(([, x]) => x > 0).map(([m, x]) => `<span style="height:${100 * x / max}%;background:var(--${m})" title="${MODES[m].label} ${fmt(x)}"></span>`).join('')}
        ${P === 7 && dayTot[i] > 0 ? `<em class="v" style="bottom:${100 * dayTot[i] / max}%">${dayTot[i] >= 10 ? Math.round(dayTot[i]) : dayTot[i].toFixed(1)}</em>` : ''}</div>`).join('')}</div>
      <div class="axis">${days.map((k, i) => `<span>${P === 7 ? new Date(dayStart(k)).toLocaleDateString([], { weekday: 'narrow' }) : (i % 5 === 0 ? new Date(dayStart(k)).getDate() : '')}</span>`).join('')}</div>
    </div>
    <div class="card"><b>By mode</b>${modes.length ? modes.map(([m, x]) => `<div class="modebar" style="--c:var(--${m})"><span class="lab">${icon(MODES[m].icon)}${MODES[m].label}</span><span class="trk"><span style="width:${Math.max(2, 100 * x.kg / maxM)}%"></span></span><span class="v">${fmt(x.kg)}<br><small style="color:var(--muted)">${Math.round(x.km)} km</small></span></div>`).join('') : '<p class="note">No trips in this period.</p>'}</div>
    <h2>Ways to cut it <small>estimated savings</small></h2>
    <div class="card">${tips(cur, s).map(t => `<div class="tip"><span class="ic">${icon(t.icon === 'leaf' ? 'leaf' : t.icon === 'route' ? 'route' : MODES[t.icon]?.icon || 'tip')}</span><div><b>${esc(t.title)}</b><p>${esc(t.body)}</p>${t.kg >= 0.05 ? `<span class="save">Save up to ${fmt(t.kg)} per ${P === 7 ? 'week' : 'month'}</span>` : ''}</div></div>`).join('')}</div>
    <p class="note">Factors in kg CO₂e per passenger-km, based on UK DESNZ conversion factors; adjust them under You. Car figures use your car type and usual occupancy.</p>`;
  $('#per').onclick = e => { const b = e.target.closest('[data-p]'); if (b) { st.period = +b.dataset.p; footprint(); } };
  await Extras.mount('footprint', v, await extraCtx(footprint));
}

async function extraCtx(refresh) {
  const trips = (await S.all('episodes')).filter(e => e.kind === 'trip');
  return { store: S, trips, co2: t => tripCO2(t, settings()), copy: T.copyText, toast, refresh };
}

// ---------------------------------------------------------------- you / settings
async function you() {
  const v = $('#view'), s = st.set;
  const [pend, nPts, nEps, places, lastSync] = await Promise.all([pendingCounts(), S.count('points'), S.count('episodes'), S.all('places'), S.get('lastSync')]);
  v.innerHTML = `
    <div class="card"><div class="toggle"><span>Record my trips automatically</span><input type="checkbox" class="switch" id="tr" ${st.tracking ? 'checked' : ''} aria-label="Record trips"></div>
      <div class="stat"><span>Source</span><span>${T.isNative() ? 'Phone GPS (background service)' : 'Browser location'}</span></div>
      <div class="stat"><span>Points stored</span><span>${nPts.toLocaleString()}</span></div>
      <div class="stat"><span>Last fix</span><span>${st.lastFix ? hm(st.lastFix) : '—'}</span></div>
      <label class="f">Battery vs detail<select id="df">${[[10, 'Most detail (10 m)'], [15, 'Balanced (15 m)'], [30, 'Battery saver (30 m)']].map(([x, l]) => `<option value="${x}" ${s.distanceFilter == x ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      ${T.isNative() ? `<button class="btn" id="perm" style="width:100%">${icon('shield')}Location permission settings</button>` : ''}
    </div>
    ${Api.enabled() ? `<h2>Account</h2>${accountCard()}` : ''}
    <h2>About you</h2>
    <div class="card">${profileFields(st.profile)}<button class="btn ink" id="saveprof" style="width:100%;margin-top:8px">${icon('check')}Save profile</button><div class="msg" id="pmsg" role="status"></div></div>
    ${Api.enabled() ? `<h2>Cloud sync</h2>
    <div class="card">
      <div class="toggle"><span>Sync automatically</span><input type="checkbox" class="switch" id="as" ${s.autoSync ? 'checked' : ''}></div>
      <div class="stat"><span>Waiting to upload</span><span>${pend.episodes} episodes · ${pend.edits} edits · ${pend.points.toLocaleString()} points</span></div>
      <div class="stat"><span>Last sync</span><span>${lastSync ? new Date(lastSync).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never'}</span></div>
      <button class="btn pri" id="sync" style="width:100%;margin-top:10px" ${Api.loggedIn() ? '' : 'disabled'}>${icon('sync')}${Api.loggedIn() ? 'Sync now' : 'Log in to sync'}</button>
      <div class="msg" id="smsg" role="status"></div>
    </div>` : ''}
    <h2>Theme</h2>
    <div class="card"><div class="skins">${SKINS.map(([k, l, bg, ac, ink]) => `<button class="skin" data-skin="${k}" aria-pressed="${s.skin === k}"><span class="sw" style="background:${bg}"><i style="top:18px;background:${ac}"></i><i style="top:34px;right:46px;background:${ink}"></i><i style="top:46px;right:60px;background:var(--train)"></i></span><b>${l}</b></button>`).join('')}</div></div>
    <h2>Your car</h2>
    <div class="card">
      <label class="f" style="margin-top:0">Car type<select id="ct">${[['petrol', 'Petrol'], ['diesel', 'Diesel'], ['hybrid', 'Hybrid'], ['phev', 'Plug-in hybrid'], ['electric', 'Electric']].map(([k, l]) => `<option value="${k}" ${s.carType === k ? 'selected' : ''}>${l} · ${CAR[k]} kg/km</option>`).join('')}</select></label>
      <label class="f">Usual people in the car<input type="number" id="occ" min="1" max="8" value="${s.occupancy}"></label>
      <label class="f">Offset price (€ per tonne CO₂)<input type="number" id="op" min="0" max="500" value="${s.offsetPrice}"></label>
    </div>
    <h2>Saved places <small>${places.length}</small></h2>
    <div class="card">${places.length ? places.map(p => `<div class="stat"><span>${icon(p.activity)} ${esc(p.name || ACTIVITIES[p.activity])}</span><span><button class="btn ghost" data-delplace="${p.id}" aria-label="Forget place">${icon('trash')}</button></span></div>`).join('') : '<p class="note" style="margin:0">Open a stop, pick its activity and switch on “Remember this place”. Future visits are labelled automatically.</p>'}</div>
    <h2>Emission factors <small>kg CO₂e / passenger-km</small></h2>
    <div class="card"><table class="ftable">${Object.entries(MODES).filter(([k]) => k !== 'car').map(([k, m]) => `<tr><td>${m.label}</td><td style="text-align:right"><input type="number" step="0.001" min="0" data-f="${k}" value="${s.factors[k]}" aria-label="${m.label} factor"></td></tr>`).join('')}</table>
      <button class="btn ghost" id="fr" style="margin-top:8px">${icon('undo')}Restore defaults</button></div>
    <h2>Your data</h2>
    <div class="card">
      <div class="stat"><span>Stops and trips</span><span>${nEps}</span></div>
      <div class="row2" style="margin-top:10px"><button class="btn" id="exp">${icon('copy')}Copy as JSON</button><button class="btn" id="rep">${icon('sync')}Re-detect all</button></div>
      <div class="row2" style="margin-top:8px"><button class="btn" id="demo">${icon('spark')}Load sample week</button><button class="btn danger" id="wipe">${icon('trash')}Delete all data</button></div>
      ${Api.loggedIn() ? `<button class="btn danger" id="wipesrv" style="width:100%;margin-top:8px">${icon('trash')}Delete my account and server data</button>` : ''}
      <div class="msg" id="dmsg" role="status"></div>
    </div>
    <p class="note">${esc(config.name)} stores your location history on this phone${Api.enabled() ? ' and, when you are logged in, on the server' : ' only'}. Map data © OpenStreetMap contributors.</p>`;

  v.insertAdjacentHTML('beforeend', creditsCard());
  await Extras.mount('you', v, await extraCtx(you));
  $('#tr').onchange = async e => { e.target.checked ? await startTracking() : await stopTracking(); you(); shellPill(); };
  $('#df').onchange = async e => { await saveSet({ distanceFilter: +e.target.value }); if (st.tracking) { await stopTracking(); await startTracking(); } };
  if ($('#perm')) $('#perm').onclick = () => T.openSettings();
  bindAccount(v, you);
  bindProfile(v);
    $('#saveprof').onclick = async () => {
    st.profile = readProfile(v); await S.set('profile', st.profile); applyProfile();
    try { await Api.updateProfile(st.profile); $('#pmsg').textContent = 'Saved'; } catch (e) { $('#pmsg').textContent = 'Saved on this phone (' + e.message + ')'; }
  };
  if ($('#as')) $('#as').onchange = e => saveSet({ autoSync: e.target.checked });
  if ($('#sync')) $('#sync').onclick = async () => {
    const m = $('#smsg'); m.className = 'msg'; m.textContent = 'Syncing…';
    if (st.set.demo) { m.className = 'msg err'; m.textContent = 'The sample week is not uploaded. Start recording to sync your own trips.'; return; }
    try { const r = await Api.sync(t => tripCO2(t, settings()) * 1000); m.textContent = `Uploaded ${r.episodes} trips and stops, ${r.edits} edits, ${r.points} GPS points.`; setTimeout(you, 1500); }
    catch (err) { m.className = 'msg err'; m.textContent = err.message; }
  };
  v.querySelectorAll('[data-skin]').forEach(b => b.onclick = async () => { await saveSet({ skin: b.dataset.skin }); render(); });
  $('#ct').onchange = e => saveSet({ carType: e.target.value });
  $('#occ').onchange = e => saveSet({ occupancy: Math.max(1, +e.target.value || 1) });
  $('#op').onchange = e => saveSet({ offsetPrice: Math.max(0, +e.target.value || 0) });
  v.querySelectorAll('[data-f]').forEach(i => i.onchange = () => saveSet({ factors: { ...st.set.factors, [i.dataset.f]: Math.max(0, +i.value || 0) } }));
  $('#fr').onclick = async () => { await saveSet({ factors: { ...DEFAULT_FACTORS } }); you(); };
  v.querySelectorAll('[data-delplace]').forEach(b => b.onclick = async () => { await S.del('places', b.dataset.delplace); you(); });
  $('#exp').onclick = async () => {
    const data = { exportedAt: new Date().toISOString(), episodes: await S.all('episodes'), edits: await S.all('edits'), places: await S.all('places') };
    try { await T.copyText(JSON.stringify(data)); $('#dmsg').textContent = `Copied ${data.episodes.length} episodes and ${data.edits.length} edits to the clipboard.`; }
    catch { $('#dmsg').textContent = 'Clipboard not available here.'; }
  };
  $('#rep').onclick = async () => { $('#dmsg').textContent = 'Re-detecting…'; await E.reprocess(-Infinity); $('#dmsg').textContent = 'Done. Your edits were kept.'; };
  if ($('#wipesrv')) $('#wipesrv').onclick = async e => {
    const b = e.currentTarget;
    if (!b.dataset.armed) { b.dataset.armed = 1; b.lastChild.textContent = 'Tap again to delete your account'; return; }
    try { await Api.deleteAccount(); toast('Account deleted'); you(); } catch (x) { toast(x.message); }
  };
  $('#demo').onclick = async () => { await loadDemo(); st.tab = 'diary'; render(); };
  $('#wipe').onclick = async e => {
    const b = e.currentTarget;
    if (!b.dataset.armed) { b.dataset.armed = 1; b.innerHTML = `${icon('trash')}Tap again to delete`; return; }
    for (const n of ['points', 'episodes', 'edits', 'places']) await S.clear(n);
    await S.set('anchors', {}); await saveSet({ demo: false }); toast('All local data deleted'); render();
  };
}
function shellPill() { const p = $('#trk'); if (p) { p.classList.toggle('on', st.tracking); p.lastElementChild.textContent = st.tracking ? 'Recording' : 'Paused'; } }

// ---------------------------------------------------------------- tracking loop
async function onPoint(p) {
  st.buf.push(p); st.lastFix = p.t;
  if (st.buf.length >= 10 || Date.now() - (st.lastFlush || 0) > 30e3) await flush();
}
async function flush(force = false) {
  if (st.buf.length) { const b = st.buf.splice(0); await E.addPoints(b); st.lastFlush = Date.now(); }
  if (force || Date.now() - st.lastProc > 90e3) {
    st.lastProc = Date.now();
    await E.reprocess(dayStart(dayKey(Date.now() - 864e5)));
    if (st.tab === 'diary' && !document.querySelector('.sheet') && st.day === dayKey(Date.now())) diary();
    autoSync();
  }
}
async function autoSync() {
  if (!st.set.autoSync || !Api.loggedIn() || st.set.demo) return;   // the sample week never leaves the phone
  const last = await S.get('lastSync', 0);
  if (Date.now() - last < 10 * 60e3) return;
  try { await Api.sync(t => tripCO2(t, settings()) * 1000); if (F.score) await pushScore(); } catch { /* retry later */ }
}
async function startTracking() {
  const r = await T.start(onPoint, err => toast(err === 'permission' ? 'Location permission is needed to record trips' : err === 'unsupported' ? 'Location is not available here' : 'Location error: ' + err), { distanceFilter: st.set.distanceFilter });
  st.tracking = !!r; await saveSet({ tracking: st.tracking });
  if (r) { if (st.set.demo) { for (const n of ['points', 'episodes', 'edits']) await S.clear(n); await S.set('anchors', {}); await saveSet({ demo: false }); } toast('Recording started'); }
  return r;
}
async function stopTracking() { await T.stop(); await flush(true); st.tracking = false; await saveSet({ tracking: false }); toast('Recording paused'); }

async function loadDemo() {
  for (const n of ['points', 'episodes', 'edits', 'places']) await S.clear(n);
  await S.set('anchors', {});
  const pts = demoPoints(8);
  await E.addPoints(pts);
  await E.reprocess(pts[0].t);
  await E.reprocess(pts[0].t); // second pass uses the learned home / work anchors
  await saveSet({ demo: true, onboarded: true });
}

// Replay a short bike trip on the map, then let detection pick it up.
async function simulate() {
  const btn = $('#sim'); btn.disabled = true;
  const last = (await S.points(Date.now() - 864e5, Infinity)).pop();
  const t0 = Math.max(Date.now(), (last?.t || 0) + 60e3);
  const trip = liveTrip(t0);
  const end = trip[trip.length - 1];
  const stay = Array.from({ length: 6 }, (_, i) => ({ t: end.t + (i + 1) * 70e3, lat: end.lat + (Math.random() - .5) * 2e-4, lon: end.lon + (Math.random() - .5) * 3e-4, acc: 15 }));
  const line = L.polyline([], { color: css('--bike'), weight: 6 }).addTo(dayMap);
  const dot = L.circleMarker([trip[0].lat, trip[0].lon], { radius: 9, color: css('--surface'), weight: 3, fillColor: css('--accent'), fillOpacity: 1 }).addTo(dayMap);
  dayMap.fitBounds(L.latLngBounds(trip.map(p => [p.lat, p.lon])), { padding: [40, 40] });
  for (const p of trip) { line.addLatLng([p.lat, p.lon]); dot.setLatLng([p.lat, p.lon]); await new Promise(r => setTimeout(r, 140)); }
  await E.addPoints(trip.concat(stay));
  await E.reprocess(dayStart(dayKey(Date.now() - 864e5)));
  toast('New trip detected: bike to the shop');
  diary();
}

// ---------------------------------------------------------------- onboarding
function onboarding() {
  const o = document.createElement('section'); o.className = 'onb'; o.setAttribute('role', 'dialog');
  document.body.appendChild(o);
  let step = 0;
  const draw = () => {
    const dots = `<div class="steps">${[0, 1, 2, 3].filter(i => i !== 2 || Api.enabled()).map(i => `<i class="${i <= step ? 'on' : ''}"></i>`).join('')}</div>`;
    if (step === 0) o.innerHTML = `<div class="inner">${dots}
      <svg class="art" viewBox="0 0 320 150" aria-hidden="true"><path d="M10 120 C60 120 70 40 120 40 S170 110 210 90 S260 20 310 30" fill="none" stroke="var(--train)" stroke-width="10" stroke-linecap="round"/><path d="M10 135 C80 135 120 80 170 80 S250 130 310 110" fill="none" stroke="var(--bike)" stroke-width="10" stroke-linecap="round"/><path d="M20 60 C70 70 90 110 150 120" fill="none" stroke="var(--walk)" stroke-width="10" stroke-linecap="round" stroke-dasharray="1 18"/>${[[120, 40], [210, 90], [170, 80], [310, 30]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="11" fill="var(--bg)" stroke="var(--accent)" stroke-width="6"/>`).join('')}</svg>
      <h1>Every trip leaves a trace.</h1>
      <p>${esc(config.name)} records your trips and shows the CO₂ they cause.</p>
      <ul>${[['route', 'Detects stops, trips, transport mode and route automatically'], ['leaf', 'CO₂ per trip, per day and per transport mode'], ['tip', 'Tips to cut your emissions, based on your own trips'], ['pencil', 'Correct anything that was detected wrong']].map(([i, t]) => `<li>${icon(i)}<span>${t}</span></li>`).join('')}</ul>
      <button class="btn pri" id="nx">Get started</button></div>`;
    if (step === 1) o.innerHTML = `<div class="inner">${dots}<h1>About you</h1><p>This tailors shortcuts, CO₂ figures and tips. You can change it later.</p>
      <div class="onbcard">${profileFields(st.profile)}</div>
      <button class="btn pri" id="nx">Continue</button></div>`;
    if (step === 2) o.innerHTML = `<div class="inner">${dots}<h1>Your account</h1><p>Log in to back up your diary, sync between phones and join the leaderboard.</p>
      <div class="onbcard">${accountCard(true)}</div>
      <button class="btn ghost" id="nx">Skip for now</button></div>`;
    if (step === 3) o.innerHTML = `<div class="inner">${dots}<h1>Ready to go</h1>
      <div class="disclosure"><b>Location in the background.</b> ${esc(config.name)} collects location data to detect your trips automatically, even when the app is closed or not in use. A notification shows whenever recording is on, and you can pause it at any time.</div>
      <button class="btn pri" id="go">${icon('play')}Allow location and start</button>
      <button class="btn ghost" id="dm">${icon('spark')}Explore a sample week first</button></div>`;
    if (step === 1) bindProfile(o);
    if (step === 2) bindAccount(o, () => { step = 3; draw(); });
    const nx = $('#nx', o);
    if (nx) nx.onclick = async () => {
      if (step === 1) { st.profile = readProfile(o); await S.set('profile', st.profile); applyProfile(); }
      step += step === 1 && !Api.enabled() ? 2 : 1; draw();
    };
    if (step === 3) {
      $('#go', o).onclick = async () => { const r = await startTracking(); await saveSet({ onboarded: true }); o.remove(); if (!r) { await loadDemo(); toast('Location unavailable here. Showing a sample week.'); } render(); };
      $('#dm', o).onclick = async () => { await loadDemo(); o.remove(); render(); };
    }
  };
  draw();
}

// ---------------------------------------------------------------- profile & account
const VEHICLES = [['car', 'Car'], ['ev', 'Electric car'], ['bike', 'Bike'], ['ebike', 'E-bike'], ['escooter', 'E-scooter'], ['motorbike', 'Motorbike'], ['transit', 'Transit pass']];
function profileFields(p = {}) {
  const chips = (name, opts, sel, multi) => `<div class="chips" data-pf="${name}" data-multi="${multi ? 1 : ''}">${opts.map(([k, l, i]) => `<button type="button" class="chip" data-v="${k}" aria-pressed="${multi ? (sel || []).includes(k) : sel === k}">${i ? icon(i) : ''}${l}</button>`).join('')}</div>`;
  return `<b class="lbl">Mostly I'm a</b>${chips('role', [['student', 'Student', 'education'], ['worker', 'Worker', 'work'], ...(F.courier ? [['courier', 'Courier', 'bike']] : []), ['other', 'Other', 'other']], p.role)}
    <b class="lbl">Vehicles I own or use</b>${chips('vehicles', VEHICLES.map(([k, l]) => [k, l, k === 'transit' ? 'train' : MODES[k]?.icon || k]), p.vehicles, true)}`;
}
function bindProfile(root) {
  root.querySelectorAll('[data-pf] .chip').forEach(b => b.onclick = () => {
    const g = b.parentElement;
    if (g.dataset.multi) b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true');
    else g.querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', c === b));
  });
}
function readProfile(root) {
  const one = n => $(`[data-pf=${n}] [aria-pressed=true]`, root)?.dataset.v || null;
  return { ...st.profile, role: one('role'), vehicles: [...root.querySelectorAll('[data-pf=vehicles] [aria-pressed=true]')].map(b => b.dataset.v) };
}
function applyProfile() {
  const v = st.profile.vehicles || [];
  if (v.includes('ev') && !v.includes('car')) saveSet({ carType: 'electric' });
}
const anchorLabel = () => st.profile.role === 'student' ? 'School' : 'Work';
const anchorKey = () => st.profile.role === 'student' ? 'school' : 'work';

function accountCard(compact) {
  const u = Api.me();
  if (u) return `<div class="card acct"><div class="avatar">${esc((u.name || '?')[0].toUpperCase())}</div>
    <div><b>${esc(u.name)}</b><div class="note" style="margin:0">${esc(u.email)}</div></div>
    ${compact ? '' : `<div class="row2" style="flex-basis:100%;margin-top:8px"><button class="btn" id="logout">Log out</button></div>`}</div>`;
  return `<div class="card">
    <div class="seg" id="am" style="margin:0 0 6px"><button data-m="login" aria-pressed="true">Log in</button><button data-m="register" aria-pressed="false">New account</button></div>
    <form id="acform" novalidate>
      <label class="f" data-show="register">Name<input type="text" id="acname" maxlength="40" autocomplete="name"></label>
      <label class="f">Email<input type="email" id="acmail" autocomplete="email" inputmode="email"></label>
      <label class="f">Password (8+ characters)<input type="password" id="acpass" autocomplete="current-password"></label>
      <button class="btn pri" id="acgo" style="width:100%">${icon('check')}<span>Log in</span></button>
      <div class="msg" id="acmsg" role="status"></div></form></div>`;
}
function bindAccount(root, after) {
  let mode = 'login';
  const form = $('#acform', root); if (!form) {
    const lo = $('#logout', root); if (lo) lo.onclick = async () => { await Api.logout(); toast('Logged out'); after?.(); };
    return;
  }
  const show = m => {
    mode = m; form.querySelectorAll('[data-show]').forEach(el => { el.style.display = el.dataset.show === m ? '' : 'none'; });
    $('#acgo', root).lastChild.textContent = m === 'login' ? 'Log in' : 'Create account';
    $('#acpass', root).autocomplete = m === 'register' ? 'new-password' : 'current-password';
  };
  show('login');
  $('#am', root).onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; $('#am', root).querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); show(b.dataset.m); $('#acmsg', root).textContent = ''; };
  form.onsubmit = async e => {
    e.preventDefault();
    const m = $('#acmsg', root); m.className = 'msg'; m.textContent = 'One moment…';
    const email = $('#acmail', root).value.trim().toLowerCase(), password = $('#acpass', root).value;
    try {
      if (mode === 'register') await Api.register({ email, password, name: $('#acname', root).value.trim(), role: st.profile.role, vehicles: st.profile.vehicles });
      else await Api.login(email, password);
      toast(`Welcome, ${Api.me().name}`); after?.();
    } catch (err) { m.className = 'msg err'; m.textContent = err.message; }
  };
}
function openExternal(url) { const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); }
async function pendingCounts() {
  const [eps, edits, pts] = await Promise.all([S.all('episodes'), S.all('edits'), S.all('points')]);
  return { episodes: eps.filter(e => e.dirty).length, edits: edits.filter(e => !e.synced).length, points: pts.filter(p => !p.synced).length };
}

// ---------------------------------------------------------------- location helper
async function getPos() {
  const p = await new Promise(res => {
    if (!('geolocation' in navigator)) return res(null);
    navigator.geolocation.getCurrentPosition(x => res({ lat: x.coords.latitude, lon: x.coords.longitude, acc: x.coords.accuracy }), () => res(null), { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 });
  });
  if (p) return { ...p, live: true };
  const last = (await S.points(Date.now() - 7 * 864e5, Infinity)).pop();
  if (last) return { lat: last.lat, lon: last.lon, live: false };
  return { ...config.mapStart, live: false, guess: true };
}
const meIcon = () => L.divIcon({ className: '', html: '<div class="me"></div>', iconSize: [22, 22], iconAnchor: [11, 11] });

// ---------------------------------------------------------------- GO: navigation, favourites, courier
let goMap = null, goSession = null, goWatch = null;
st.go = { to: null, routes: {}, mode: null, from: null };
const favs = () => S.get('favorites', []);
const shortcuts = () => S.get('shortcuts', {});

async function go() {
  const v = $('#view'), sc = await shortcuts(), fl = await favs(), shift = await S.get('shift', null);
  const ak = anchorKey();
  v.innerHTML = `
    <div class="search"><span class="sic">${icon('pin')}</span><input type="search" id="q" placeholder="Where to? Search places, streets, cities" autocomplete="off" enterkeyhint="search" value="${esc(st.go.to?.name || '')}"><button class="icon-btn" id="qx" aria-label="Clear">${icon('x')}</button></div>
    <ul class="results" id="res"></ul>
    <div class="chips sc" style="padding:0 var(--pad)">
      ${[['home', 'Home', 'home'], [ak, anchorLabel(), ak === 'school' ? 'education' : 'work']].map(([k, l, i]) => `<button class="chip" data-sc="${k}">${icon(i)}${l}${sc[k] ? '' : ' · set'}</button>`).join('')}
      ${fl.slice(0, 6).map(f => `<button class="chip" data-fav="${esc(f.id)}" style="--c:var(--${f.mode})">${icon('star')}${esc(f.name)}</button>`).join('')}
    </div>
    <div class="mapwrap"><div class="map" id="gomap"></div><button class="icon-btn locate" id="loc" aria-label="My location">${icon('locate')}</button></div>
    <div id="plan"></div>
    <h2>Favourite routes <small>${fl.length ? 'tap to navigate' : ''}</small></h2>
    <div class="card">${fl.length ? fl.map(f => `<div class="fav" style="--c:var(--${f.mode})"><span class="ic">${icon(MODES[f.mode]?.icon || f.mode)}</span><div><b>${esc(f.name)}</b><div class="note" style="margin:0">${esc(f.to.name)} · ${km(f.distance || 0)}${f.best_s ? ` · best ${dur(f.best_s * 1000)}` : ''}</div></div><button class="btn" data-favgo="${esc(f.id)}">${icon('go')}Go</button><button class="icon-btn" data-favdel="${esc(f.id)}" aria-label="Delete favourite">${icon('trash')}</button></div>`).join('') : '<p class="note" style="margin:0">Plan a route and tap the star to keep it here. Each run is timed: beat your best to set a new high score.</p>'}</div>
    ${F.courier ? `<h2>Courier mode</h2><div class="card" id="courier">${courierCard(shift)}</div>` : ''}`;
  if (goMap) goMap.remove();
  goMap = baseMap($('#gomap'));
  const here = st.go.from || await getPos();
  st.go.from = here;
  goMap.setView([here.lat, here.lon], 14);
  L.marker([here.lat, here.lon], { icon: meIcon() }).addTo(goMap);
  if (here.guess) toast('Location not available yet. Showing the default area.');
  goMap.on('click', async e => { const to = { lat: e.latlng.lat, lon: e.latlng.lng, name: await Nav.reverse({ lat: e.latlng.lat, lon: e.latlng.lng }) }; setDest(to); });
  $('#loc').onclick = async () => { st.go.from = await getPos(); goMap.setView([st.go.from.lat, st.go.from.lon], 16); };

  let t = null;
  $('#q').oninput = e => { clearTimeout(t); const q = e.target.value.trim(); if (q.length < 3) { $('#res').innerHTML = ''; return; } t = setTimeout(() => search(q), 350); };
  $('#q').onkeydown = e => { if (e.key === 'Enter') search(e.target.value.trim()); };
  $('#qx').onclick = () => { st.go = { ...st.go, to: null, routes: {}, mode: null }; go(); };
  v.querySelectorAll('[data-sc]').forEach(b => b.onclick = async () => {
    const k = b.dataset.sc, s2 = await shortcuts();
    if (s2[k]) return setDest({ ...s2[k], name: b.textContent.replace(' · set', '') });
    if (st.go.to) { s2[k] = { lat: st.go.to.lat, lon: st.go.to.lon, addr: st.go.to.name }; await S.set('shortcuts', s2); toast(`${b.textContent.replace(' · set', '')} saved`); go(); }
    else toast('Search or tap the map to pick the place first, then tap this button to save it.');
  });
  v.querySelectorAll('[data-fav],[data-favgo]').forEach(b => b.onclick = async () => {
    const f = (await favs()).find(x => x.id === (b.dataset.fav || b.dataset.favgo)); if (!f) return;
    st.go.mode = f.mode; await setDest(f.to, f.mode);
  });
  v.querySelectorAll('[data-favdel]').forEach(b => b.onclick = async () => {
    const l = (await favs()).filter(x => x.id !== b.dataset.favdel); await S.set('favorites', l); Api.deleteFavorite(b.dataset.favdel).catch(() => {}); go();
  });
  bindCourier();
  if (st.go.to) setDest(st.go.to, st.go.mode, true);
}

async function search(q) {
  const res = $('#res'); if (!res) return;
  res.innerHTML = '<li class="note">Searching…</li>';
  try {
    const list = await Nav.geocode(q, st.go.from);
    res.innerHTML = list.length ? list.map((r, i) => `<li><button data-r="${i}">${icon('pin')}<span><b>${esc(r.name)}</b><small>${esc(r.sub)}${st.go.from ? ' · ' + km(dist(st.go.from, r)) : ''}</small></span></button></li>`).join('') : '<li class="note">No places found</li>';
    res.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { res.innerHTML = ''; setDest(list[+b.dataset.r]); });
  } catch (e) { res.innerHTML = `<li class="note">${esc(e.message)}. Check your connection.</li>`; }
}

let destLayer = null;
async function setDest(to, mode, keep) {
  st.go.to = to; if (!keep) st.go.routes = {};
  const q = $('#q'); if (q) q.value = to.name || '';
  if (!goMap) return;
  if (destLayer) destLayer.remove();
  destLayer = L.featureGroup().addTo(goMap);
  L.marker([to.lat, to.lon], { icon: flagIcon('B') }).addTo(destLayer);
  const plan = $('#plan');
  plan.innerHTML = `<div class="card"><b>${esc(to.name || 'Destination')}</b><p class="note" style="margin:4px 0 0">Finding routes…</p></div>`;
  const own = st.profile.vehicles || [];
  const modes = ['walk', own.includes('ebike') ? 'ebike' : 'bike', own.includes('ev') && !own.includes('car') ? 'ev' : 'car'];
  const s = settings();
  await Promise.all(modes.map(async m => { if (!st.go.routes[m]) { try { st.go.routes[m] = await Nav.route(st.go.from, to, m); } catch { st.go.routes[m] = null; } } }));
  const ok = modes.filter(m => st.go.routes[m]);
  if (!ok.length) { plan.innerHTML = `<div class="card"><b>${esc(to.name)}</b><p class="msg err">No route found. Check your connection.</p></div>`; return; }
  const sel = mode && st.go.routes[mode] ? mode : st.go.mode && st.go.routes[st.go.mode] ? st.go.mode : (st.go.routes[modes[1]]?.distance < 6000 ? modes[1] : ok[ok.length - 1]);
  st.go.mode = sel;
  const fake = m => ({ legs: [{ mode: m, distance: st.go.routes[m].distance }], validated: false });
  plan.innerHTML = `<div class="card plan"><div class="ph"><b>${esc(to.name)}</b><button class="icon-btn" id="star" aria-label="Save as favourite route">${icon('star')}</button></div>
    <div class="modes">${ok.map(m => { const r = st.go.routes[m], kg = legCO2({ mode: m, distance: r.distance }, s); return `<button class="mode" data-m="${m}" aria-pressed="${m === sel}" style="--c:var(--${m})">${icon(MODES[m].icon)}<b>${dur(r.duration * 1000)}</b><small>${km(r.distance)}</small><small>${kg > 0 ? fmt(kg) + ' CO₂' : 'zero CO₂'}</small><em>+${Score.tripPoints(fake(m))} pts</em></button>`; }).join('')}</div>
    ${(() => { const c = st.go.routes[modes[2]], g = st.go.routes[sel]; if (!c || sel === modes[2]) return ''; const save = legCO2({ mode: modes[2], distance: c.distance }, s); return save > 0.05 ? `<p class="note" style="margin:8px 0 0">Going by ${MODES[sel].label.toLowerCase()} saves ${fmt(save)} CO₂ compared with driving.</p>` : ''; })()}
    <button class="btn pri" id="start" style="width:100%;margin-top:10px">${icon('go')}Start navigation</button></div>`;
  plan.querySelectorAll('[data-m]').forEach(b => b.onclick = () => setDest(to, b.dataset.m, true));
  $('#start').onclick = () => startNav();
  $('#star').onclick = () => saveFav();
  const r = st.go.routes[sel];
  L.polyline(r.coords.map(p => [p.lat, p.lon]), { color: css('--surface'), weight: 11 }).addTo(destLayer);
  L.polyline(r.coords.map(p => [p.lat, p.lon]), { color: css('--' + sel), weight: 6, dashArray: sel === 'walk' ? '1 10' : null, lineCap: 'round' }).addTo(destLayer);
  goMap.fitBounds(destLayer.getBounds(), { padding: [30, 30] });
}

async function saveFav() {
  const to = st.go.to, m = st.go.mode, r = st.go.routes[m];
  const dlg = document.createElement('div'); dlg.className = 'dlg';
  dlg.innerHTML = `<form class="card"><b>Save favourite route</b><label class="f">Name<input type="text" id="fn" maxlength="40" value="${esc((st.go.to.name || 'Route').slice(0, 30))} by ${MODES[m].label.toLowerCase()}"></label><div class="row2"><button type="button" class="btn" id="fc">Cancel</button><button class="btn pri">${icon('star')}Save</button></div></form>`;
  document.body.appendChild(dlg); $('#fn', dlg).focus();
  $('#fc', dlg).onclick = () => dlg.remove();
  $('form', dlg).onsubmit = async e => {
    e.preventDefault();
    const f = { id: 'f' + Date.now().toString(36), name: $('#fn', dlg).value.trim() || 'Favourite', to, mode: m, distance: Math.round(r.distance), best_s: null };
    const l = await favs(); l.unshift(f); await S.set('favorites', l);
    Api.saveFavorite({ id: f.id, name: f.name, data: f, best_s: null }).catch(() => {});
    dlg.remove(); toast('Saved to favourite routes'); go();
  };
}

// ---- turn-by-turn
async function startNav() {
  const to = st.go.to, mode = st.go.mode;
  let rt = st.go.routes[mode];
  const ov = document.createElement('section'); ov.className = 'navov'; document.body.appendChild(ov);
  ov.innerHTML = `<div class="banner" style="--c:var(--${mode})"><span class="turn" id="turn">${turnSvg('straight')}</span><div><b id="ndist">—</b><div id="ninst">Getting your position…</div></div></div>
    <div class="map" id="navmap"></div>
    <div class="navbar"><div><b id="neta">—</b><small id="nrem">${km(rt.distance)}</small></div><button class="btn" id="mute">${icon('volume')}</button><button class="btn pri" id="nstop">${icon('x')}End</button></div>`;
  const m = baseMap($('#navmap', ov), { zoomControl: false });
  let line = L.polyline(rt.coords.map(p => [p.lat, p.lon]), { color: css('--' + mode), weight: 8, lineCap: 'round' }).addTo(m);
  L.marker([to.lat, to.lon], { icon: flagIcon('B') }).addTo(m);
  const me = L.marker([st.go.from.lat, st.go.from.lon], { icon: meIcon() }).addTo(m);
  m.setView([st.go.from.lat, st.go.from.lon], 17);
  let muted = false; const realSpeak = Nav.speak;
  $('#mute', ov).onclick = () => { muted = !muted; $('#mute', ov).style.opacity = muted ? .4 : 1; };
  const onEv = async ev => {
    if (ev.type === 'progress') {
      $('#ndist', ov).textContent = ev.toNext < 1000 ? `${Math.round(ev.toNext / 10) * 10} m` : km(ev.toNext);
      $('#ninst', ov).textContent = Nav.instruction(ev.step);
      $('#turn', ov).innerHTML = turnSvg(Nav.arrow(ev.step));
      const eta = new Date(Date.now() + ev.eta * 1000);
      $('#neta', ov).textContent = `${dur(ev.eta * 1000)} · ${hm(eta)}`;
      $('#nrem', ov).textContent = km(ev.remain);
    } else if (ev.type === 'reroute') {
      $('#ninst', ov).textContent = 'Recalculating…';
      try { rt = await Nav.route(ev.from, to, mode); line.setLatLngs(rt.coords.map(p => [p.lat, p.lon])); goSession.rt = rt; goSession.step = 1; } catch { /* keep old route */ }
    } else if (ev.type === 'arrived') finishNav(ev, ov, mode);
  };
  goSession = new Nav.Session(rt, to, onEv);
  goSession.ov = ov; goSession.map = m;
  const feed = p => { if (!goSession) return; me.setLatLng([p.lat, p.lon]); m.panTo([p.lat, p.lon], { animate: true }); goSession.update(p); };
  if ('geolocation' in navigator) goWatch = navigator.geolocation.watchPosition(x => feed({ lat: x.coords.latitude, lon: x.coords.longitude }), () => $('#ninst', ov).textContent = 'Waiting for GPS…', { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
  $('#nstop', ov).onclick = () => stopNav();
  if (!muted) realSpeak(Nav.instruction(rt.steps[0]));
  if (st.set.demo) { // sample mode: drive the route on a timer so the navigator can be tried indoors
    let i = 0; const pts = rt.coords; goSession.sim = setInterval(() => { if (i >= pts.length) return; feed(pts[i]); i += Math.max(1, Math.round(pts.length / 60)); if (i >= pts.length) feed(pts[pts.length - 1]); }, 700);
  }
}
function stopNav() {
  if (goWatch != null) { navigator.geolocation.clearWatch(goWatch); goWatch = null; }
  if (goSession) { clearInterval(goSession.sim); goSession.map?.remove(); goSession.ov?.remove(); goSession = null; }
  try { speechSynthesis.cancel(); } catch { /* none */ }
}
async function finishNav(ev, ov, mode) {
  const to = st.go.to, secs = Math.round(ev.secs);
  const l = await favs();
  const f = l.find(x => x.mode === mode && dist(x.to, to) < 60);
  let record = '';
  if (f) {
    const prev = f.best_s;
    if (!prev || secs < prev) { f.best_s = secs; await S.set('favorites', l); Api.saveFavorite({ id: f.id, name: f.name, data: f, best_s: secs }).catch(() => {}); record = prev ? `New high score! ${dur((prev - secs) * 1000)} faster than your best.` : 'First time on this favourite: this is your score to beat.'; }
    else record = `Your best on this route is ${dur(prev * 1000)}.`;
  }
  const pts = Score.tripPoints({ legs: [{ mode, distance: ev.metres || st.go.routes[mode]?.distance || 0 }] });
  clearInterval(goSession?.sim);
  if (goWatch != null) { navigator.geolocation.clearWatch(goWatch); goWatch = null; }
  Nav.speak('You have arrived');
  ov.querySelector('.banner').innerHTML = `<span class="turn">${turnSvg('flag')}</span><div><b>You have arrived</b><div>${esc(to.name || '')}</div></div>`;
  ov.querySelector('.navbar').innerHTML = `<div><b>${dur(secs * 1000)}</b><small>${F.score ? `+${pts} green points` : 'Arrived'}${record ? ' · ' + esc(record) : ''}</small></div><button class="btn pri" id="ndone">${icon('check')}Done</button>`;
  $('#ndone', ov).onclick = () => { stopNav(); st.go.to = null; render(); };
}
function turnSvg(k) {
  const p = { straight: 'M12 20V5M6 11l6-6 6 6', left: 'M17 20v-7a4 4 0 0 0-4-4H5M10 4 5 9l5 5', right: 'M7 20v-7a4 4 0 0 1 4-4h8M14 4l5 5-5 5', uturn: 'M8 20V9a5 5 0 0 1 10 0v4M14 9l4 4 4-4', roundabout: 'M12 20v-5M12 15a4 4 0 1 0-4-4M8 11 5 8m3 3H4', flag: 'M5 21V4M5 4h12l-2 4 2 4H5' }[k] || '';
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${p}"/></svg>`;
}

// ---- courier mode
function courierCard(sh) {
  if (!sh) return `<p class="note" style="margin:0 0 10px">Delivering food or parcels? Log each pick-up and drop-off. The app tracks kilometres, time, earnings per hour and the CO₂ of your shift.</p>
    <label class="f" style="margin-top:0">Vehicle for this shift<select id="cveh">${['bike', 'ebike', 'escooter', 'motorbike', 'car', 'ev'].map(k => `<option value="${k}" ${(st.profile.vehicles || []).includes(k) ? 'selected' : ''}>${MODES[k].label}</option>`).join('')}</select></label>
    <button class="btn pri" id="cstart" style="width:100%">${icon('play')}Start shift</button>${shiftHistoryHtml()}`;
  const mins = (Date.now() - sh.start) / 60e3, earn = sh.deliveries.reduce((a, d) => a + (d.earn || 0), 0);
  return `<div class="shift"><div class="kpis" style="margin:0 0 10px">
      <div class="kpi"><b>${dur(Date.now() - sh.start)}</b><small>on shift · ${MODES[sh.vehicle].label}</small></div>
      <div class="kpi"><b>${sh.deliveries.length}</b><small>deliveries</small></div>
      <div class="kpi"><b>€${earn.toFixed(2)}</b><small>earned</small></div>
      <div class="kpi"><b>€${mins > 5 ? (earn / mins * 60).toFixed(2) : '–'}</b><small>per hour</small></div></div>
    <div class="row2"><button class="btn" id="cpick">${icon('food')}Picked up${sh.open ? ' ✓' : ''}</button>
      <label class="f" style="margin:0;flex:1 1 90px">€ for this drop<input type="number" id="cearn" min="0" step="0.5" value="${st.set.lastEarn ?? 5}" inputmode="decimal"></label></div>
    <button class="btn pri" id="cdrop" style="width:100%;margin-top:8px">${icon('flag')}Delivered</button>
    <button class="btn" id="cend" style="width:100%;margin-top:8px">${icon('x')}End shift</button></div>`;
}
let shiftHist = [];
const shiftHistoryHtml = () => shiftHist.length ? `<h3 class="lbl">Recent shifts</h3>${shiftHist.slice(0, 5).map(s => `<div class="stat"><span>${new Date(s.start).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })} · ${MODES[s.vehicle].label}</span><span>${s.deliveries.length} drops · ${s.km.toFixed(1)} km · €${s.earnings.toFixed(0)} · ${fmt(s.co2_kg)}</span></div>`).join('')}` : '';
async function bindCourier() {
  shiftHist = await S.get('shiftHistory', []);
  const box = $('#courier'); if (!box) return;
  const sh = await S.get('shift', null);
  box.innerHTML = courierCard(sh);
  const here = async () => { const p = await getPos(); return { lat: p.lat, lon: p.lon, t: Date.now() }; };
  if (!sh) {
    $('#cstart').onclick = async () => {
      if (!st.tracking) await startTracking();
      await S.set('shift', { id: 's' + Date.now().toString(36), start: Date.now(), vehicle: $('#cveh').value, deliveries: [], pickups: [], open: false });
      toast('Shift started. Drive safe!'); bindCourier();
    };
    return;
  }
  $('#cpick').onclick = async () => { sh.pickups.push(await here()); sh.open = true; await S.set('shift', sh); toast('Pick-up logged'); bindCourier(); };
  $('#cdrop').onclick = async () => { const e = Math.max(0, +$('#cearn').value || 0); await saveSet({ lastEarn: e }); sh.deliveries.push({ ...(await here()), earn: e }); sh.open = false; await S.set('shift', sh); toast(`Delivery ${sh.deliveries.length} logged`); bindCourier(); };
  $('#cend').onclick = async () => {
    await flush(true);
    const pts = await S.points(sh.start, Date.now());
    const m = pathLength(pts.filter(p => (p.acc ?? 0) < 60));
    sh.end = Date.now(); sh.km = m / 1000; sh.earnings = sh.deliveries.reduce((a, d) => a + (d.earn || 0), 0);
    sh.co2_kg = legCO2({ mode: sh.vehicle, distance: m }, settings());
    shiftHist.unshift(sh); await S.set('shiftHistory', shiftHist.slice(0, 100)); await S.set('shift', null);
    Api.saveShift(sh).catch(() => {});
    toast(`Shift done: ${sh.deliveries.length} deliveries, €${sh.earnings.toFixed(2)}`); bindCourier();
  };
}

// ---------------------------------------------------------------- FOOD
let foodMap = null;
st.food = { list: null, filter: 'all', q: '', at: null };
async function food() {
  const v = $('#view');
  v.innerHTML = `<div style="display:flex;align-items:center;padding:4px var(--pad) 8px"><b style="font-size:22px;font-weight:800">Food near you</b><button class="btn ghost" id="frf" style="margin-left:auto">${icon('sync')}Refresh</button></div>
    <div class="search"><span class="sic">${icon('food')}</span><input type="search" id="fq" placeholder="Pizza, sushi, falafel, a name…" value="${esc(st.food.q)}" autocomplete="off"></div>
    <div class="chips" id="ff" style="padding:6px var(--pad)">${Food.FILTERS.map(([k, l]) => `<button class="chip" data-f="${k}" aria-pressed="${k === st.food.filter}">${l}</button>`).join('')}</div>
    <div class="mapwrap"><div class="map" id="fmap" style="height:30vh"></div></div>
    <div id="flist"><p class="note">Looking for places around you…</p></div>
    <p class="note">Places and opening hours from OpenStreetMap. Order by phone or on the restaurant's website.</p>`;
  if (foodMap) foodMap.remove();
  foodMap = baseMap($('#fmap'));
  const layer = L.featureGroup().addTo(foodMap);
  const draw = () => {
    const list = Food.applyFilter(st.food.list || [], st.food.filter, st.food.q);
    layer.clearLayers();
    L.marker([st.food.at.lat, st.food.at.lon], { icon: meIcon() }).addTo(layer);
    list.slice(0, 80).forEach(p => L.marker([p.lat, p.lon], { icon: L.divIcon({ className: '', html: `<div class="fpin ${p.open === false ? 'closed' : ''}">${icon(p.type === 'cafe' ? 'cafe' : 'food')}</div>`, iconSize: [28, 28], iconAnchor: [14, 14] }) }).addTo(layer).on('click', () => foodDetail(p)));
    $('#flist').innerHTML = list.length ? `<ul class="flist">${list.slice(0, 60).map((p, i) => `<li><button data-i="${i}"><span class="ic">${icon(p.type === 'cafe' ? 'cafe' : 'food')}</span><span><b>${esc(p.name)}</b><small>${esc([p.cuisine.slice(0, 2).join(', ') || ({ fast_food: 'Fast food', cafe: 'Café', restaurant: 'Restaurant' }[p.type] || ''), km(p.d)].filter(Boolean).join(' · '))}</small>
      <span class="tags">${p.open === true ? '<i class="ok">Open</i>' : p.open === false ? '<i>Closed</i>' : ''}${p.takeaway ? '<i>Take-away</i>' : ''}${p.delivery ? '<i>Delivery</i>' : ''}${p.vegan ? '<i>Vegan</i>' : p.vegetarian ? '<i>Veggie</i>' : ''}</span></span></button></li>`).join('')}</ul>` : '<p class="empty">Nothing matches. Try another filter.</p>';
    $('#flist').querySelectorAll('[data-i]').forEach(b => b.onclick = () => foodDetail(list[+b.dataset.i]));
  };
  $('#ff').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; st.food.filter = b.dataset.f; $('#ff').querySelectorAll('.chip').forEach(c => c.setAttribute('aria-pressed', c === b)); draw(); };
  $('#fq').oninput = e => { st.food.q = e.target.value; draw(); };
  const load = async () => {
    st.food.at = await getPos();
    foodMap.setView([st.food.at.lat, st.food.at.lon], 15);
    try { st.food.list = await Food.nearby(st.food.at, 1500); draw(); }
    catch (e) { $('#flist').innerHTML = `<p class="empty">Couldn't load places (${esc(e.message)}). Check your connection and tap Refresh.</p>`; }
  };
  $('#frf').onclick = () => { st.food.list = null; load(); };
  if (st.food.list && st.food.at) { foodMap.setView([st.food.at.lat, st.food.at.lon], 15); draw(); } else load();
}
function foodDetail(p) {
  const sh = document.createElement('section'); sh.className = 'sheet'; sh.setAttribute('role', 'dialog'); document.body.appendChild(sh);
  const s = settings();
  const tags = [p.takeaway && 'Take-away', p.delivery && 'Delivers', p.outdoor && 'Terrace', p.vegan && 'Vegan options', p.vegetarian && 'Vegetarian options', p.wheelchair === 'yes' && 'Wheelchair accessible'].filter(Boolean);
  const walkKg = 0, carKg = legCO2({ mode: 'car', distance: p.d * 1.3 }, s);
  sh.innerHTML = `<div class="inner"><div class="bar"><button class="icon-btn" id="close" aria-label="Close">${icon('x')}</button><h3>${esc(p.name)}</h3></div>
    <div class="card"><div class="stat"><span>Type</span><span>${esc(p.cuisine.join(', ') || { fast_food: 'Fast food', cafe: 'Café', restaurant: 'Restaurant' }[p.type] || p.type)}</span></div>
      <div class="stat"><span>Distance</span><span>${km(p.d)} · about ${Math.max(1, Math.round(p.d * 1.3 / 80))} min walk, ${Math.max(1, Math.round(p.d * 1.3 / 270))} min by bike</span></div>
      ${p.hours ? `<div class="stat"><span>Hours</span><span>${p.open === true ? '<b style="color:var(--bike)">Open now</b>' : p.open === false ? '<b>Closed now</b>' : ''}${p.nextChange ? ` · ${p.open ? 'closes' : 'opens'} ${p.nextChange.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}<br><small>${esc(p.hours)}</small></span></div>` : ''}
      ${p.addr ? `<div class="stat"><span>Address</span><span>${esc(p.addr)}</span></div>` : ''}
      ${p.phone ? `<div class="stat"><span>Phone</span><span><a href="tel:${esc(p.phone.replace(/\s/g, ''))}">${esc(p.phone)}</a></span></div>` : ''}
      ${p.web ? `<div class="stat"><span>Website</span><span><a href="${esc(/^https?:/.test(p.web) ? p.web : 'https://' + p.web)}" target="_blank" rel="noopener">${esc(p.web.replace(/^https?:\/\/(www\.)?/, '').slice(0, 40))}</a></span></div>` : ''}
      ${tags.length ? `<div class="chips" style="margin-top:10px">${tags.map(t => `<span class="chip">${t}</span>`).join('')}</div>` : ''}</div>
    ${F.navigate ? `<div class="card"><b>Get there</b><p class="note" style="margin:4px 0 10px">Walking or cycling to pick up your food is zero CO₂${carKg > 0.01 ? `; driving there and back emits about ${fmt(carKg * 2)}` : ''}.</p>
      <div class="row2">${['walk', 'bike', 'car'].map(m => `<button class="btn ${m === 'car' ? '' : 'pri'}" data-go="${m}">${icon(MODES[m].icon)}${MODES[m].label}</button>`).join('')}</div>` : ''}</div></div>`;
  $('#close', sh).onclick = () => sh.remove();
  sh._close = () => sh.remove();
  sh.querySelectorAll('[data-go]').forEach(b => b.onclick = () => { sh.remove(); st.go.to = { lat: p.lat, lon: p.lon, name: p.name }; st.go.mode = b.dataset.go; st.go.routes = {}; st.tab = 'go'; render(); });
}

// ---------------------------------------------------------------- SCORE
async function weekly() {
  const trips = (await S.all('episodes')).filter(e => e.kind === 'trip');
  const now = Score.weekStart();
  const weeks = []; for (let k = 7; k >= 0; k--) { const ws = now - k * 7 * 864e5; weeks.push({ ws, key: Score.isoWeek(ws), ...Score.weekScore(trips, ws) }); }
  return { trips, weeks };
}
async function pushScore() {
  if (st.set.demo) return null;
  const { weeks } = await weekly(); const w = weeks[weeks.length - 1];
  const r = await Api.postScore({ week: w.key, points: w.points, green_km: +w.green.toFixed(1) });
  if (r) await S.set('rank', { week: w.key, ...r });
  return r;
}
async function score() {
  const v = $('#view');
  const { trips, weeks } = await weekly();
  const cur = weeks[weeks.length - 1], best = Math.max(...weeks.map(w => w.points), await S.get('bestWeek', 0));
  if (best > (await S.get('bestWeek', 0))) await S.set('bestWeek', best);
  const sum = m => trips.reduce((a, t) => a + t.legs.filter(l => m.includes(l.mode)).reduce((b, l) => b + l.distance / 1000, 0), 0);
  const shifts = await S.get('shiftHistory', []);
  const stats = { allTrips: trips.length, walkKm: sum(['walk']), bikeKm: sum(['bike', 'ebike']), railKm: sum(['train', 'metro', 'tram']), carFreeWeek: weeks.slice(0, -1).some(w => w.trips > 0 && w.carFree >= 7), confirmed: trips.filter(t => t.validated).length, best, greenShifts: shifts.filter(s => ['bike', 'ebike'].includes(s.vehicle)).length };
  const maxW = Math.max(1, ...weeks.map(w => w.points));
  const rank = await S.get('rank', null);
  v.innerHTML = `
    <div class="hero"><div class="k">Green points this week · ${cur.key}</div>
      <div class="big">${cur.points}<small> pts</small></div>
      <div class="delta">${cur.points >= best && cur.points > 0 ? '★ New personal high score!' : `High score: ${best} pts`}${rank?.week === cur.key && rank.rank ? ` · #${rank.rank} on the leaderboard` : ''}</div>
      <div class="ring"><svg viewBox="0 0 92 92"><circle cx="46" cy="46" r="40" fill="none" stroke="currentColor" stroke-opacity=".18" stroke-width="9"/><circle cx="46" cy="46" r="40" fill="none" stroke="var(--accent)" stroke-width="9" stroke-linecap="round" stroke-dasharray="${2 * Math.PI * 40 * Math.min(1, cur.points / Math.max(1, best))} 999" transform="rotate(-90 46 46)"/></svg><b>${Math.round(100 * Math.min(1, cur.points / Math.max(1, best)))}%</b><small>of best</small></div></div>
    <div class="kpis"><div class="kpi"><b class="acc">${Math.round(cur.green)} km</b><small>green kilometres</small></div><div class="kpi"><b>${cur.carFree}</b><small>car-free days (+20 each)</small></div></div>
    <div class="card"><b>Last 8 weeks</b><div class="bars" style="height:140px">${weeks.map(w => `<div class="col"><span style="height:${100 * w.points / maxW}%;background:${w.points === best && best > 0 ? 'var(--accent)' : 'var(--ink)'}"></span><em class="v" style="bottom:${100 * w.points / maxW}%">${w.points || ''}</em></div>`).join('')}</div>
      <div class="axis">${weeks.map(w => `<span>${w.key.slice(-3)}</span>`).join('')}</div></div>
    ${Api.enabled() ? `<h2>Leaderboard</h2><div class="card" id="lb"><p class="note" style="margin:0">Loading…</p></div>` : ''}
    <h2>Badges <small>${Score.BADGES.filter(b => b.need(stats)).length}/${Score.BADGES.length}</small></h2>
    <div class="badges">${Score.BADGES.map(b => { const got = b.need(stats); return `<div class="badge2 ${got ? 'got' : ''}"><span>${icon(got ? 'trophy' : 'lock')}</span><b>${b.name}</b><small>${b.hint}</small></div>`; }).join('')}</div>
    <h2>How points work</h2>
    <div class="card">${[['walk', 'Walking', '10 pts/km'], ['bike', 'Cycling', '8 pts/km (e-bike 6)'], ['train', 'Bus, tram, metro, train', '5 pts/km'], ['carpool', 'Sharing a car', '2 pts/km'], ['check', 'Confirming a trip in your diary', '+5'], ['leaf', 'Car-free day', '+20']].map(([i, l, p]) => `<div class="stat"><span>${icon(MODES[i]?.icon || i)} ${l}</span><span>${p}</span></div>`).join('')}</div>`;
  try {
    if (Api.loggedIn()) await pushScore();
    if (!Api.enabled()) return;
    if (!Api.loggedIn()) { $('#lb').innerHTML = '<p class="note" style="margin:0">Log in under You to join the leaderboard.</p>'; return; }
    const lb = await Api.leaderboard(cur.key);
    $('#lb').innerHTML = lb.rows.length ? `<ol class="lbl2">${lb.rows.map((r, i) => `<li class="${r.me ? 'mine' : ''}"><span>${i + 1}</span><b>${esc(r.name)}</b><small>${Math.round(r.green_km)} km green</small><em>${r.points}</em></li>`).join('')}</ol>` : `<p class="note" style="margin:0">No scores yet this week. Be the first!</p>`;
  } catch (e) { $('#lb').innerHTML = `<p class="note" style="margin:0">Leaderboard unavailable: ${esc(e.message)}</p>`; }
}

// ---------------------------------------------------------------- boot
async function boot() {
  await S.open();
  st.set = { ...DEF, ...(await S.get('settings', {})) };
  st.set.factors = { ...DEFAULT_FACTORS, ...st.set.factors };
  st.profile = await S.get('profile', { role: null, vehicles: [] });
  await Api.init();
  document.documentElement.dataset.skin = st.set.skin;
  await render();
  if (!st.set.onboarded) onboarding();
  else if (st.set.tracking) { await startTracking(); shellPill(); await flush(true); }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && st.tracking) flush(true); });
  window.__appBack = () => { const sh = document.querySelector('.sheet'); if (sh) { sh._close(); return true; } if (st.tab !== 'diary') { st.tab = 'diary'; render(); return true; } return false; };
  if (T.isNative()) {
    const { App } = await import('@capacitor/app');
    App.addListener('backButton', () => { const sh = document.querySelector('.sheet'); if (sh) sh._close(); else if (st.tab !== 'diary') { st.tab = 'diary'; render(); } else App.minimizeApp(); });
    App.addListener('appStateChange', ({ isActive }) => { if (!isActive) flush(true); });
  }
  setInterval(() => { if (st.tracking) flush(); }, 60e3);
}
boot();
