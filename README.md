# CO2 Tracker

Open-source app (Android, web preview) that records trips with GPS, detects the transport mode and shows the CO2 footprint.
Built to be rebranded: a company changes one file and builds its own version.
No login, no accounts and no server: all data stays on the phone.

## Rebrand in 3 steps

1. Edit `app.config.json`.
2. Replace the icons: put a 1024×1024 `assets/logo.png` in place and run `npx @capacitor/assets generate --android`.
   Also replace the header logo (`logo` in `src/icons.js`).
3. Run `npm ci && npm run build && npx cap sync android`, then build the APK.

## app.config.json

| Key | What it changes |
|---|---|
| `name` | app name in the header, notifications and on the phone |
| `appId` | Android package id, e.g. `com.company.co2` (change before the first release) |
| `version`, `versionCode` | APK version; raise `versionCode` for every store upload |
| `accentColor` | brand colour |
| `theme` | `transit`, `night`, `topo`, `riso`, `lichen` |
| `mapStart` | map position before the first GPS fix |
| `offsetPricePerTonne` | price used for the offset estimate |
| `features` | extra modules: `navigate`, `food`, `courier` (needs `navigate`), `score` |
| `emissionFactors` | kg CO2e per passenger-km |

## Build the APK

**GitHub:** push to `main`; the workflow `.github/workflows/android.yml` builds a debug APK and attaches it to a release.

**Local:** Node 24+, JDK 21, Android SDK 37.

    npm ci
    npm run build && npx cap sync android
    cd android && ./gradlew assembleDebug

A debug APK is for testing. For Google Play, sign a release build with your own key (repository secrets
`KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`).

## Develop

    npm test          # trip and mode detection checks
    npm run preview   # dist/preview.html, runs in a browser with a sample week

| File | Contents |
|---|---|
| `src/config.js` | reads `app.config.json` |
| `src/main.js` | screens |
| `src/detect.js` | stop, trip and mode detection |
| `src/co2.js` | CO2 calculation and tips |
| `src/engine.js` | editing and reprocessing |
| `src/store.js` | on-device storage (IndexedDB) |
| `src/tracker.js` | background GPS |
| `src/style.css` | design and themes |

## Before going live

- Add your own privacy policy. The app records precise location, which is personal data under the GDPR.
- Maps, search and routing use free community services (OpenFreeMap, CARTO fallback, Photon, OpenStreetMap routing,
  Overpass). Their terms limit heavy or commercial use; switch to a paid or self-hosted service.
- The UI text is in English. Detection thresholds were tuned on synthetic data: test with real trips.
- Emission factors are rounded from UK DESNZ figures; check them for your country and year.

## Licence

MIT, see `LICENSE`.
