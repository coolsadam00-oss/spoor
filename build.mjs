import * as esbuild from 'esbuild';
import fs from 'node:fs';
const preview = process.argv.includes('--preview');
await esbuild.build({
  entryPoints: ['src/main.js'], bundle: true, minify: true, format: 'iife', target: ['chrome90', 'safari15'],
  outdir: 'dist/bundle', loader: { '.woff2': 'dataurl', '.woff': 'empty', '.png': 'dataurl' }, legalComments: 'none', logLevel: 'warning',
});
const js = fs.readFileSync('dist/bundle/main.js', 'utf8'), cssText = fs.readFileSync('dist/bundle/main.css', 'utf8');
const config = JSON.parse(fs.readFileSync('app.config.json', 'utf8'));
const html = fs.readFileSync('src/index.html', 'utf8').replace('%APP_NAME%', () => config.name.replace(/[<&]/g, ''));
fs.mkdirSync('www', { recursive: true });
fs.writeFileSync('www/app.js', js); fs.writeFileSync('www/app.css', cssText);
fs.writeFileSync('www/index.html', html.replace('<!--CSS-->', '<link rel="stylesheet" href="app.css">').replace('<!--JS-->', '<script src="app.js"></script>'));
if (preview) {
  fs.writeFileSync('dist/preview.html', html.replace('<!--CSS-->', () => `<style>${cssText}</style>`).replace('<!--JS-->', () => `<script>${js.replace(/<\/script/g, '<\\/script')}</script>`));
  console.log('preview', (fs.statSync('dist/preview.html').size / 1024).toFixed(0), 'KB');
}
console.log('www built', (js.length / 1024).toFixed(0), 'KB js,', (cssText.length / 1024).toFixed(0), 'KB css');
