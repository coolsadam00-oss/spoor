// Lijst van alle extra's. Nieuwe extra: maak een bestand in deze map en zet het hieronder bij.
import config from '../config.js';
import weeklyGoal from './weekly-goal.js';
import csvExport from './csv-export.js';

const ALL = { 'weekly-goal': weeklyGoal, 'csv-export': csvExport };

export async function mount(tab, root, ctx) {
  for (const name of config.extras || []) {
    const x = ALL[name];
    if (!x || x.tab !== tab) continue;
    const el = document.createElement('div');
    try {
      el.innerHTML = await x.render(ctx);
      root.appendChild(el);
      x.bind?.(el, ctx);
    } catch (e) { console.error('extra ' + name, e); }
  }
}
