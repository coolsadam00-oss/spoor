// Extra: weekdoel voor CO2. Aanzetten: "extras": ["weekly-goal"] in app.config.json.
export default {
  tab: 'footprint',
  async render({ store, trips, co2 }) {
    const goal = await store.get('weekGoal', 20);
    const since = Date.now() - 7 * 864e5;
    const kg = trips.filter(t => t.start >= since).reduce((a, t) => a + co2(t), 0);
    return `<div class="card"><b>Weekly goal</b>
      <p class="note">${kg.toFixed(1)} of ${goal} kg CO₂e in the last 7 days</p>
      <progress max="${goal}" value="${Math.min(kg, goal)}" style="width:100%"></progress>
      <label class="f">Goal (kg)<input type="number" min="1" data-goal value="${goal}"></label></div>`;
  },
  bind(el, { store, refresh }) {
    el.querySelector('[data-goal]').onchange = async e => { await store.set('weekGoal', Math.max(1, +e.target.value || 20)); refresh(); };
  },
};
