// Copies app.config.json into the native Android files. Runs automatically before every build.
import fs from 'node:fs';
const root = new URL('..', import.meta.url);
const path = p => new URL(p, root);
const c = JSON.parse(fs.readFileSync(path('app.config.json'), 'utf8'));
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/(['"])/g, '\\$1');
const edit = (file, pairs) => {
  let s = fs.readFileSync(path(file), 'utf8');
  for (const [re, value] of pairs) {
    if (!re.test(s)) throw new Error(`${file}: pattern ${re} not found`);
    s = s.replace(re, (_, a, b) => a + value + b);
  }
  fs.writeFileSync(path(file), s);
};
if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(c.appId)) throw new Error('appId must look like com.company.app');
if (!/^#[0-9a-f]{6}$/i.test(c.accentColor)) throw new Error('accentColor must be a colour like #1f8a4c');

const cap = JSON.parse(fs.readFileSync(path('capacitor.config.json'), 'utf8'));
fs.writeFileSync(path('capacitor.config.json'), JSON.stringify({ ...cap, appId: c.appId, appName: c.name }, null, 2) + '\n');
edit('android/app/build.gradle', [
  [/(applicationId ")[^"]*(")/, c.appId],
  [/(versionCode )\d+()/, Number(c.versionCode)],
  [/(versionName ")[^"]*(")/, c.version],
]);
edit('android/app/src/main/res/values/strings.xml', [
  [/(<string name="app_name">)[^<]*(<)/, xml(c.name)],
  [/(<string name="title_activity_main">)[^<]*(<)/, xml(c.name)],
  [/(<string name="package_name">)[^<]*(<)/, c.appId],
  [/(<string name="custom_url_scheme">)[^<]*(<)/, c.appId],
  [/(notification_color">)[^<]*(<)/, c.accentColor],
]);
console.log(`config applied: ${c.name} (${c.appId}) ${c.version}`);
