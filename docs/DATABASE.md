# Login en database

Zonder server blijft alles op de telefoon. Met een server krijg je accounts, synchroniseren en (met `score`) een ranglijst.

1. Maak een PostgreSQL-database (eigen computer of een hostingdienst).
2. Installeer [Bun](https://bun.sh).
3. In `server/`: kopieer `.env.example` naar `.env` en vul `DATABASE_URL` en `JWT_SECRET` (minstens 32 willekeurige tekens) in.
4. Start: `cd server && bun index.ts`. De tabellen worden automatisch gemaakt.
5. Zet de server online met **https** en vul dat adres in bij `apiUrl` in `app.config.json`.
6. Bouw de app opnieuw. Nu staat er "Account" onder **You**.

## Aanpassen
Alles staat in `server/index.ts` (server) en `src/api.js` (app). Extra veld bewaren? Voeg een kolom toe aan de
tabel, een route in `server/index.ts` en een functie in `src/api.js`.

Dit is voorbeeldcode. Laat ze nakijken (beveiliging, CORS, back-ups, wachtwoord-reset ontbreekt) vóór echte gebruikers.
Zet `.env` nooit in git.
