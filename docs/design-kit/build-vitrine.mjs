// Gera vitrine.html (arquivo único, abre offline) a partir de vitrine.src.html + tokens.css + base.css + tailwind-preset.js.
// Uso, na raiz do repositório: node docs/design-kit/build-vitrine.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const web = join(here, '../../apps/web');
const require = createRequire(join(web, 'package.json'));
const postcss = require('postcss');
const tailwind = require('tailwindcss');
const preset = (await import(pathToFileURL(join(here, 'tailwind-preset.js')).href)).default;

const font = (pkg, file, family, weight) => {
  const b64 = readFileSync(join(web, 'node_modules/@fontsource', pkg, 'files', file)).toString('base64');
  return `@font-face{font-family:${family};font-style:normal;font-display:swap;font-weight:${weight};src:url(data:font/woff2;base64,${b64}) format('woff2')}`;
};
const fonts = [
  ...[400, 500, 600, 700].map((w) => font('work-sans', `work-sans-latin-${w}-normal.woff2`, "'Work Sans'", w)),
  ...[700, 800].map((w) => font('orbitron', `orbitron-latin-${w}-normal.woff2`, 'Orbitron', w)),
].join('\n');

const src = join(here, 'vitrine.src.html');
const input = `${readFileSync(join(here, 'tokens.css'), 'utf8')}\n${readFileSync(join(here, 'base.css'), 'utf8')}`;
const out = await postcss([tailwind({ presets: [preset], content: [src] })]).process(input, { from: join(here, 'base.css') });
const html = readFileSync(src, 'utf8').replace('<!--CSS-->', `<style>\n${fonts}\n${out.css}\n</style>`);
writeFileSync(join(here, 'vitrine.html'), html);
console.log(`vitrine.html: ${(html.length / 1024).toFixed(0)} KB`);
