// Extra: ritten kopiëren als CSV (plakken in Excel). Aanzetten: "extras": ["csv-export"].
export default {
  tab: 'you',
  render: () => `<div class="card"><b>CSV export</b><p class="note">Copy all trips for Excel or Sheets.</p>
    <button class="btn" data-csv style="width:100%">Copy CSV</button></div>`,
  bind(el, { trips, co2, copy, toast }) {
    el.querySelector('[data-csv]').onclick = async () => {
      const rows = trips.map(t => [new Date(t.start).toISOString(), new Date(t.end).toISOString(),
        t.legs.map(l => l.mode).join('+'), (t.legs.reduce((a, l) => a + l.distance, 0) / 1000).toFixed(2), co2(t).toFixed(3)].join(','));
      try { await copy(['start,end,modes,km,co2_kg', ...rows].join('\n')); toast('CSV copied'); }
      catch { toast('Copy not available'); }
    };
  },
};
