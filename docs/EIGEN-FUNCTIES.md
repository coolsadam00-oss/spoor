# Eigen functies toevoegen

Een extra is één bestand in `src/extras/`. Voorbeeld `src/extras/hallo.js`:

```js
export default {
  tab: 'footprint',            // of 'you'
  render: ({ trips }) => `<div class="card"><b>Hallo</b><p class="note">${trips.length} ritten</p></div>`,
  bind(el, ctx) {},            // knoppen koppelen (mag je weglaten)
};
```

Zet ze daarna in `src/extras/index.js` (import en `ALL`) en in `app.config.json`: `"extras": ["hallo"]`.

`ctx` geeft: `trips`, `co2(rit)` (kg), `store.get/set` (bewaren op de telefoon), `copy(tekst)`, `toast(bericht)`, `refresh()`.
Toon je tekst van gebruikers, maak `<` en `&` dan eerst onschadelijk.

## Grotere wijzigingen
| Bestand | Inhoud |
|---|---|
| `src/main.js` | schermen |
| `src/detect.js` | stops, ritten en vervoersmiddel herkennen |
| `src/co2.js` | CO₂-berekening en tips |
| `src/style.css` | uiterlijk |

Controleer na elke wijziging met `npm test` en `npm run preview`.
