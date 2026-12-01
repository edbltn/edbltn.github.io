#!/usr/bin/env node
// Writes learning/index.html: one self-contained file holding the styles, the font, the saved
// copy of the progress (drawn as plain HTML, so the page works with JavaScript off) and the
// small script that reads live progress.
//
//   node learning/build/build.mjs            write index.html from progress.json
//   node learning/build/build.mjs --check    exit 1 if index.html is not what the sources give
//   node learning/build/build.mjs --refresh  first save the live export as progress.json
//
// Needs Node 20 or later. It needs bun only when live.mjs or tracker.mjs have changed, to shrink
// them into live.min.js; otherwise the saved live.min.js is used as it is.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import zlib from 'node:zlib';
import {read, view, html} from './tracker.mjs';

// The public progress export: one small JSON document, served by Syllablist and rewritten by it
// whenever recorded progress changes.
export const LIVE = 'https://syllablist-app-katze52zaq-uc.a.run.app/public/progress/eric.json';

const here = name => fileURLToPath(new URL(name, import.meta.url));
export const PAGE = here('../index.html');
export const SAVED = here('../progress.json');
const SHRUNK = here('./live.min.js');

const ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E"
  + "%3Cpath d='M1 4h14M1 8h9M1 12h5' stroke='%23777' stroke-width='2'/%3E%3C/svg%3E";

// Hands the browser the font before the first layout, by reading it out of the style sheet just
// above. Otherwise the browser lays the page out in a fallback font, loads this one a frame later
// and moves some lines. Without JavaScript the font still loads, from the style sheet.
const FONT_NOW = 'try{document.fonts.add(new FontFace("Public Sans",Uint8Array.from(atob('
  + `document.querySelector("style").textContent.match(/base64,([^"')]+)/)[1]),c=>c.charCodeAt(0))))}catch{}`;

const hash = text => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

// Comments and spare white space out. Quoted text is left alone, and a space before a colon is
// kept, because "li :first-child" and "li:first-child" are different selectors.
const QUOTED = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')/;
const QUOTED_OR_COMMENT = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\/\*[\s\S]*?\*\/)/;
export const shrinkCss = css => css
  .split(QUOTED_OR_COMMENT).map((part, index) => index % 2 && part.startsWith('/*') ? ' ' : part).join('')
  .split(QUOTED).map((part, index) => index % 2 ? part
    : part.replace(/\s+/g, ' ').replace(/\s*([{};,])\s*/g, '$1').replace(/:\s+/g, ':').replace(/;}/g, '}'))
  .join('')
  .trim();

// A short mark of the script's sources, kept in live.min.js so a stale copy is noticed.
const sourceMark = () => createHash('sha256')
  .update(fs.readFileSync(here('./live.mjs')))
  .update(fs.readFileSync(here('./tracker.mjs')))
  .digest('hex').slice(0, 16);

// Shrinks live.mjs and what it imports into one line, with bun. Returns the file's text.
export function shrinkScript() {
  let version, code;
  try {
    version = execFileSync('bun', ['--version'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
    code = execFileSync('bun', ['build', here('./live.mjs'), '--minify', '--target=browser'],
      {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
  } catch (error) {
    throw Error(`Could not shrink the script with bun: ${error.stderr || error.message}`);
  }
  if (/<\/script|<!--/i.test(code) || code.includes('\n')) throw Error('The shrunk script cannot be inlined as it stands');
  // Compiling it as a plain function body (without running it) fails if any module syntax is left.
  new Function(code);
  return `// Made by build.mjs with bun ${version} from live.mjs and tracker.mjs (${sourceMark()}). Do not edit.\n!function(){${code}}()\n`;
}

// The saved shrunk script: its first line (what it was made from) and the code itself.
export function shrunkScript() {
  const text = fs.existsSync(SHRUNK) ? fs.readFileSync(SHRUNK, 'utf8') : '';
  const [made = '', code = ''] = text.split('\n');
  return {made, code, current: made.includes(`(${sourceMark()})`), bun: (made.match(/with bun (\S+)/) || [])[1]};
}

// The whole page as one string, from a progress document.
export function buildPage(saved = JSON.parse(fs.readFileSync(SAVED, 'utf8'))) {
  const tracker = html(view(read(saved)));
  const font = fs.readFileSync(here('./public-sans-400.woff2')).toString('base64');
  // The page's own rules, then the tracker's (which another page can use on their own).
  const css = shrinkCss(fs.readFileSync(here('./page.css'), 'utf8') + fs.readFileSync(here('./tracker.css'), 'utf8'))
    .replace('FONT_DATA', () => `data:font/woff2;base64,${font}`);
  if (css.includes('</style')) throw Error('The styles cannot be inlined as they stand');
  const {code: js, current} = shrunkScript();
  if (!current) throw Error('live.mjs or tracker.mjs changed after live.min.js was made: run node learning/build/build.mjs (needs bun)');
  const policy = [
    "default-src 'none'",
    `style-src ${hash(css)}`,
    `script-src ${hash(FONT_NOW)} ${hash(js)}`,
    `connect-src ${LIVE}`,
    'font-src data:',
    'img-src data:',
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ');
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
    '<title>Learning in public · Eric Bolton</title>',
    '<meta name="description" content="What Eric Bolton is learning, where each project stands, and what comes next.">',
    '<meta name="robots" content="noindex">',
    `<link rel="icon" href="${ICON}">`,
    `<style>${css}</style>`,
    `<script>${FONT_NOW}</script>`,
    '</head>',
    '<body>',
    '<main>',
    '<p class="w"><a href="/">Eric Bolton</a></p>',
    '<h1>Learning in public</h1>',
    '<p class="i">What I’m learning, where each project stands, and what comes next.</p>',
    `<div id="tracker" data-live="${LIVE}">${tracker}</div>`,
    '</main>',
    `<script>${js}</script>`,
    '</body>',
    '</html>',
    ''
  ].join('\n');
}

export function sizes(page) {
  const bytes = Buffer.from(page);
  return {
    bytes: bytes.length,
    gzip: zlib.gzipSync(bytes, {level: 6}).length,
    brotli: zlib.brotliCompressSync(bytes).length
  };
}

// What --refresh saves: only the fields the contract names, in its order, each one checked.
// read() checks everything the page shows; the rest is checked here, so nothing unexpected is
// ever written into a file this site publishes.
export function known(doc) {
  read(doc);
  const need = (ok, what) => { if (!ok) throw Error(`The export's ${what} is not what the contract says`); };
  const day = value => typeof value == 'string' && /^\d{4}-\d\d-\d\d$/.test(value);
  need(typeof doc.generated_at == 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(doc.generated_at), 'generated_at');
  need(typeof doc.time_zone == 'string' && /^[A-Za-z0-9_+\/-]{1,64}$/.test(doc.time_zone), 'time_zone');
  return {
    version: doc.version,
    generated_at: doc.generated_at,
    updated_at: doc.updated_at,
    time_zone: doc.time_zone,
    basis: doc.basis,
    projects: doc.projects.map(project => {
      const basis = project.progress_basis;
      need(basis === null || (basis && typeof basis.kind == 'string' && /^[a-z_]{1,40}$/.test(basis.kind)
        && Number.isInteger(basis.done) && Number.isInteger(basis.total) && basis.done >= 0 && basis.total >= basis.done), 'progress_basis');
      need((basis === null) == (project.progress_percent === null), 'progress_basis');
      return {
        id: project.id,
        title: project.title,
        status: project.status,
        progress_percent: project.progress_percent,
        progress_note: project.progress_note,
        progress_basis: basis && {kind: basis.kind, done: basis.done, total: basis.total},
        last_activity: project.last_activity,
        next_step: project.next_step,
        items: project.items.map(item => {
          need(typeof item.id == 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(item.id), 'item id');
          need(item.last_activity === null || day(item.last_activity), 'item last_activity');
          need(item.next_step === null || (typeof item.next_step == 'string' && item.next_step.length <= 2000), 'item next_step');
          return {
            id: item.id,
            title: item.title,
            url: item.url,
            status: item.status,
            progress_percent: item.progress_percent,
            last_activity: item.last_activity,
            next_step: item.next_step
          };
        })
      };
    })
  };
}

// Saves the live export as progress.json, but only if it is reachable and passes the contract.
async function refresh() {
  const response = await fetch(LIVE, {signal: AbortSignal.timeout(15000)});
  if (!response.ok) throw Error(`The live export answered ${response.status}`);
  fs.writeFileSync(SAVED, JSON.stringify(known(await response.json()), null, 2) + '\n');
  console.log('Saved the live export as learning/progress.json');
}

// Run as a command (also when reached through a symbolic link), not when imported by the checks.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const flags = process.argv.slice(2);
  if (flags.includes('--check')) {
    let page = null;
    try { page = buildPage(); } catch (error) { console.error(error.message); }
    const current = fs.existsSync(PAGE) ? fs.readFileSync(PAGE, 'utf8') : '';
    if (page === null || current !== page) {
      console.error('learning/index.html is out of date: run node learning/build/build.mjs');
      process.exit(1);
    }
    console.log('learning/index.html matches its sources');
  } else {
    if (flags.includes('--refresh')) await refresh();
    if (!shrunkScript().current) {
      fs.writeFileSync(SHRUNK, shrinkScript());
      console.log(`Shrunk the script again: ${shrunkScript().made.slice(3)}`);
    }
    const page = buildPage();
    fs.writeFileSync(PAGE, page);
    const {bytes, gzip, brotli} = sizes(page);
    console.log(`Wrote learning/index.html: ${bytes.toLocaleString('en-US')} bytes, ${gzip.toLocaleString('en-US')} gzipped, ${brotli.toLocaleString('en-US')} with brotli`);
  }
}
