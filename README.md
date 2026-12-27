# CO2 Tracker

Android-app die met GPS je verplaatsingen volgt, het vervoersmiddel herkent en de CO₂ berekent.
Gemaakt om aan te passen. **Made by Adam Studio, directed by Adam Cools.**
Sponsored by Adam Studio and the Leaf AI team.

## [⬇ Download de APK](../../releases/latest)

- CO₂ per rit, dag en vervoersmiddel, met een dagboek op de kaart
- Alles blijft op de telefoon; login is optioneel met je eigen database
- Naam, kleuren en functies aanpassen in één bestand: `app.config.json`
- Vrij te gebruiken en verkopen, zolang de credits blijven staan

## Snel starten
Nodig: Node 24+. Voor de APK ook JDK 21 en Android SDK 37.

    npm ci
    npm test
    npm run preview     # dist/preview.html: de app in je browser, met voorbeeldweek

## Aanpassen: `app.config.json`
| Sleutel | Wat het doet |
|---|---|
| `name` | naam van de app en website |
| `appId` | Android-pakketnaam, bv. `com.jouwbedrijf.co2` (vóór de eerste release) |
| `version`, `versionCode` | versie van de APK; `versionCode` omhoog bij elke update |
| `accentColor`, `theme` | kleur en thema (`transit`, `night`, `topo`, `riso`, `lichen`) |
| `apiUrl` | leeg = geen login; adres van je server = login aan ([uitleg](docs/DATABASE.md)) |
| `features` | `navigate`, `food`, `courier` (heeft `navigate` nodig), `score` |
| `extras` | losse toevoegingen: `weekly-goal`, `csv-export` |
| `mapStart`, `offsetPricePerTonne`, `emissionFactors` | kaartstart, compensatieprijs, CO₂-cijfers |
| `downloadUrl` | waar de knop op de website naartoe gaat |

**Iconen:** zet een 1024×1024 `assets/logo.png` klaar en voer `npx @capacitor/assets generate --android` uit.
Het logo bovenaan staat in `src/icons.js`.

## APK
- **GitHub:** elke push naar `main` bouwt een test-APK; je vindt ze bij **Releases**.
- **Zelf:** `npm run build && npx cap sync android`, dan `cd android && ./gradlew assembleDebug`.
- **Google Play:** voeg de repository secrets `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` toe.

## Meer
- [Login en database](docs/DATABASE.md)
- [Eigen functies toevoegen](docs/EIGEN-FUNCTIES.md)
- [Website](docs/WEBSITE.md)
- [Ideeën](docs/IDEEEN.md)

## Vóór je live gaat
Schrijf een eigen privacybeleid (locatie is persoonsgegeven onder de GDPR). De kaart-, zoek- en routediensten zijn
gratis openbare diensten met limieten. Test met echte ritten. De app zelf is in het Engels.

## Licentie
Iedereen mag de code gebruiken, aanpassen en verkopen, **zolang de creditpagina blijft staan**
("Made by Adam Studio, directed by Adam Cools"). Zie [LICENSE](LICENSE) en [CREDITS.md](CREDITS.md).
