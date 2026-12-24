#!/usr/bin/env node
/**
 * Builds dist/ for clasp:
 *   Code.gs, appsscript.json      ← gas/
 *   state.js, sheet.js            ← src/ (server copies of the pure helpers)
 *   Index, Display, Recap .html   ← src/ pages with CSS and JS inlined;
 *                                   <script data-dev> tags (the local mock) dropped
 */
const fs = require('node:fs');
const path = require('node:path');

const PAGES = ['Index.html', 'Display.html', 'Recap.html'];
const root = path.join(__dirname, '..');
const src = (f) => path.join(root, 'src', f);
const dist = path.join(root, 'dist');
const read = (f) => fs.readFileSync(src(f), 'utf8');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist);

for (const f of ['Code.gs', 'appsscript.json']) fs.copyFileSync(path.join(root, 'gas', f), path.join(dist, f));
for (const f of ['state.js', 'sheet.js']) fs.copyFileSync(src(f), path.join(dist, f));

function inline(page) {
  const html = read(page)
    .replace(/<link rel="stylesheet" href="([\w.-]+\.css)">/g, (_, f) => `<style>\n${read(f)}</style>`)
    .replace(/<script src="([\w.-]+\.js)"( data-dev)?><\/script>\n?/g, (_, f, dev) => {
      if (dev) return '';
      const js = read(f);
      if (/<\/script/i.test(js)) throw new Error(`${f} contains "</script"`);
      return `<script>\n${js}</script>\n`;
    });
  if (/<script src=|<link rel="stylesheet"/.test(html)) throw new Error(`${page} still has an external reference`);
  return html;
}

for (const page of PAGES) fs.writeFileSync(path.join(dist, page), inline(page));
console.log('Built dist/:', fs.readdirSync(dist).join(', '));
