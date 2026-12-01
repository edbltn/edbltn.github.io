// Checks on the built page itself. Run from the repo root: node --test learning/checks/*.test.mjs
// These hold whatever progress.json contains, so they still pass after a --refresh.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {test} from 'node:test';
import zlib from 'node:zlib';
import {buildPage, known, shrinkCss, shrinkScript, shrunkScript, LIVE, PAGE, SAVED} from '../build/build.mjs';
import {read, view, html} from '../build/tracker.mjs';
import {starter, recorded} from './fixtures.mjs';

const page = fs.readFileSync(PAGE, 'utf8');
const saved = JSON.parse(fs.readFileSync(SAVED, 'utf8'));
const between = (start, end) => {
  const from = page.indexOf(start);
  assert.notEqual(from, -1, start);
  const to = page.indexOf(end, from + start.length);
  assert.notEqual(to, -1, end);
  return page.slice(from + start.length, to);
};
const count = (text, part) => text.split(part).length - 1;
const style = between('<style>', '</style>');
// Two scripts: one line in the head that registers the font, and the tracker's at the end.
const [fontScript, script] = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
const tracker = between(`<div id="tracker" data-live="${LIVE}">`, '</div>\n</main>');
const font = style.match(/base64,([A-Za-z0-9+/=]+)/)[1];
const withoutFont = page.replace(font, '');

test('index.html is exactly what the sources build', () => {
  assert.equal(page, buildPage(), 'run: node learning/build/build.mjs');
});

test('the shrunk script was made from the script sources as they are now', t => {
  const kept = shrunkScript();
  assert.ok(kept.current, 'run: node learning/build/build.mjs (needs bun)');
  assert.equal(script, kept.code);
  // With the same bun that made it, shrinking again must give the same file.
  let bun = null;
  try { bun = execFileSync('bun', ['--version'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim(); } catch {}
  if (bun !== kept.bun) return t.skip(`live.min.js was made with bun ${kept.bun}; this machine has ${bun || 'no bun'}`);
  assert.equal(shrinkScript(), `${kept.made}\n${kept.code}\n`);
  return undefined;
});

test('the static page is the saved copy drawn by the same code the live page uses', () => {
  assert.equal(tracker, html(view(read(saved))));
  assert.equal(tracker.includes('Loading'), false);
  assert.equal(count(page, '<h2>'), read(saved).projects.length);
});

test('the saved copy is a valid export holding only the fields the contract names', () => {
  assert.doesNotThrow(() => read(saved));
  assert.deepEqual(known(saved), saved, 'progress.json is what --refresh would save');
});

test('what --refresh saves is checked field by field, and extras are left out', () => {
  const doc = recorded();
  Object.assign(doc, {email: 'someone@example.com'});
  Object.assign(doc.projects[1], {priority: 5});
  Object.assign(doc.projects[1].progress_basis, {note: 'extra'});
  Object.assign(doc.projects[0].items[0], {session: 'extra'});
  const kept = known(doc);
  assert.equal(JSON.stringify(kept).includes('extra'), false);
  assert.equal(JSON.stringify(kept).includes('someone@example.com'), false);
  assert.deepEqual(kept.projects[1].progress_basis, {kind: 'items_done', done: 1, total: 2});
  assert.deepEqual(known(starter()), starter());
  const refused = {
    'generated_at': d => { d.generated_at = 'yesterday'; },
    'time_zone': d => { d.time_zone = {zone: 'America/New_York'}; },
    'progress_basis shape': d => { d.projects[1].progress_basis = {kind: 'items_done', done: '1', total: 2}; },
    'progress_basis without a percent': d => { d.projects[0].progress_basis = {kind: 'items_done', done: 0, total: 1}; },
    'item id': d => { d.projects[0].items[0].id = 'Two Sum'; },
    'item last_activity': d => { d.projects[0].items[0].last_activity = 'never'; },
    'item next_step': d => { d.projects[0].items[0].next_step = ['a list']; },
    'anything read() refuses': d => { d.version = 3; }
  };
  for (const [name, change] of Object.entries(refused)) {
    const broken = recorded();
    change(broken);
    assert.throws(() => known(broken), Error, name);
  }
});

test('the content security policy names the page\'s own style and scripts and one address to read', () => {
  const policy = between('<meta http-equiv="Content-Security-Policy" content="', '">');
  const digest = text => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;
  assert.deepEqual(policy.split('; '), [
    "default-src 'none'",
    `style-src ${digest(style)}`,
    `script-src ${digest(fontScript)} ${digest(script)}`,
    `connect-src ${LIVE}`,
    'font-src data:',
    'img-src data:',
    "base-uri 'none'",
    "form-action 'none'"
  ]);
  assert.ok(page.indexOf('Content-Security-Policy') < page.indexOf('<style>'));
  assert.equal(policy.includes('unsafe'), false);
});

test('one file, no other requests: nothing is loaded from anywhere except the live export', () => {
  assert.equal(/<(script|img|iframe|video|audio|source|object|embed)[^>]*\ssrc=/i.test(page), false);
  assert.equal(/<link[^>]+rel="(stylesheet|preload|modulepreload|preconnect)"/i.test(page), false);
  assert.equal(count(page, '<script'), 2);
  assert.ok(page.indexOf(fontScript) < page.indexOf('</head>') && page.indexOf(script) > page.indexOf('</main>'));
  assert.ok(fontScript.length < 250 && fontScript.startsWith('try{document.fonts.add('));
  assert.equal(count(page, '<style'), 1);
  assert.equal(/url\((?!data:font\/woff2;base64,)/.test(style), false);
  assert.equal(/@import/.test(style), false);
  // Every address in the page is the live export, a learning item from the saved copy, or the
  // name of the SVG format inside the icon (a name, never fetched).
  const allowed = new Set([LIVE, 'http://www.w3.org/2000/svg',
    ...read(saved).projects.flatMap(project => project.items.map(item => item.url))]);
  const found = [...withoutFont.matchAll(/https?:\/\/[^\s"'<>);]+/g)].map(match => match[0].replace(/&amp;/g, '&'));
  assert.ok(found.length >= 3);
  for (const address of found) assert.ok(allowed.has(address), address);
  assert.equal(script.includes('://'), false, 'the script takes its address from the page, not from its own code');
});

test('everything but the progress itself stays small enough to arrive in the first round trip', () => {
  // The progress markup grows with the number of projects; the rest of the page must not.
  const shell = zlib.gzipSync(Buffer.from(page.replace(tracker, '')), {level: 6}).length;
  assert.ok(shell <= 13000, `the page without its progress is ${shell} bytes gzipped`);
  assert.ok(Buffer.byteLength(script) <= 4500, `script is ${Buffer.byteLength(script)} bytes`);
  assert.ok(Buffer.byteLength(style) - font.length <= 2500, 'styles without the font');
  assert.ok(font.length <= 11500, `font is ${font.length} characters of base64`);
});

test('nothing private is in the page or the saved copy', () => {
  // What a reader is shown and the saved data: no account, credential or machine detail of any kind.
  const shown = withoutFont.replace(script, '').replace(fontScript, '') + JSON.stringify(saved);
  for (const pattern of [/[\w.+-]+@[\w-]+\.[\w.]+/, /auth0/i, /\/Users\//, /\bpassword\b/i, /\btoken\b/i, /\bsecret\b/i,
    /\bsession\b/i, /passkey/i, /localhost|127\.0\.0\.1/, /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, /resume_point/, /priority/,
    /herdr|shepherd|ledger|slack/i, /profiles-/])
    assert.equal(pattern.test(shown), false, String(pattern));
  // The script is code (it mentions a password only to refuse addresses that carry one), so it is
  // checked for data rather than words.
  for (const pattern of [/[\w.+-]+@[\w-]+\.[\w.]+/, /auth0/i, /\/Users\//, /localhost|127\.0\.0\.1/,
    /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, /herdr|shepherd|ledger|slack/i])
    assert.equal(pattern.test(script), false, String(pattern));
});

test('the page has the basics a reader and a browser need', () => {
  assert.ok(page.startsWith('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n'));
  assert.ok(page.includes('<meta name="viewport" content="width=device-width, initial-scale=1">'));
  assert.ok(page.includes('<title>Learning in public · Eric Bolton</title>'));
  assert.ok(page.includes('<meta name="description" content="'));
  assert.ok(page.includes('<meta name="robots" content="noindex">'));
  assert.equal(count(page, '<h1>'), 1);
  assert.equal(count(page, '<main>'), 1);
  assert.ok(page.includes('<p class="w"><a href="/">Eric Bolton</a></p>'));
  assert.ok(page.endsWith('</body>\n</html>\n'));
});

test('the tracker\'s own styles are all scoped to it, so another page can use the file as it is', () => {
  const rules = shrinkCss(fs.readFileSync(new URL('../build/tracker.css', import.meta.url), 'utf8'))
    .replace(/@media[^{]+\{/g, '').split('}').map(rule => rule.split('{')[0]).filter(Boolean);
  assert.ok(rules.length >= 12);
  for (const selectors of rules) {
    for (const selector of selectors.split(',')) assert.ok(selector.startsWith('#tracker'), selector);
  }
  assert.ok(style.includes('#tracker dl{display:grid'));
});

test('shrinking the styles removes only comments and spare white space', () => {
  assert.equal(shrinkCss('/* note */\na ,\n b > c {\n  color: red ;\n  margin: 0 auto;\n}\n\n@media (max-width: 30rem) { p + p { top: calc(1px + 2px); } }'),
    'a,b > c{color:red;margin:0 auto}@media (max-width:30rem){p + p{top:calc(1px + 2px)}}');
  // A space before a colon is a descendant selector, and quoted text is not touched.
  assert.equal(shrinkCss('li :first-child { content: "a , b ;} /* kept */" ; }'), 'li :first-child{content:"a , b ;} /* kept */"}');
  assert.equal(shrinkCss("p::after { content: ' : ' }"), "p::after{content:' : '}");
  assert.equal(/\/\*|\n/.test(style), false);
});
