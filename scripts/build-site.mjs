// Maakt de website in dist/site op basis van app.config.json.
import fs from 'node:fs';
const c = JSON.parse(fs.readFileSync('app.config.json', 'utf8'));
const esc = s => String(s).replace(/[&<>"]/g, x => `&#${x.charCodeAt(0)};`);
fs.mkdirSync('dist/site', { recursive: true });
for (const f of fs.readdirSync('site')) {
  const s = fs.readFileSync('site/' + f, 'utf8').replaceAll('%NAME%', () => esc(c.name))
    .replaceAll('%COLOR%', () => esc(c.accentColor)).replaceAll('%DOWNLOAD%', () => esc(c.downloadUrl || 'app.apk'));
  fs.writeFileSync('dist/site/' + f, s);
}
console.log('site klaar in dist/site');
