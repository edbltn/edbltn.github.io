#!/usr/bin/env node
// Checks /learning/ in a real headless browser: with JavaScript off, with the live export
// answering, changing, failing and misbehaving, at phone and desktop widths, light and dark.
//
//   node learning/checks/browser.mjs [--shots DIR] [--engine chromium|webkit] [--only NAME]
//   node learning/checks/browser.mjs --url https://www.ericdidierbolton.com/learning/ [--shots DIR]
//
// Without --url it serves this repo itself and answers the live export from fixtures, so nothing
// leaves the machine. With --url it checks a deployed page against the real export.
// PLAYWRIGHT names the playwright module (default "playwright"); BROWSER_PATH, if set, is the
// browser binary to launch.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import zlib from 'node:zlib';
import {LIVE, PAGE, SAVED} from '../build/build.mjs';
import {read, view, html, UNKNOWN, UNREACHABLE} from '../build/tracker.mjs';
import {starter, recorded, hostile} from './fixtures.mjs';

const option = name => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? undefined : process.argv[at + 1]; };
const engine = option('engine') || 'chromium';
const only = option('only');
const deployed = option('url');
const shots = path.resolve(option('shots') || fs.mkdtempSync(path.join(os.tmpdir(), 'learning-shots-')));
fs.mkdirSync(shots, {recursive: true});
const repo = fileURLToPath(new URL('../../', import.meta.url));
// What the page holds before any live reading: the saved copy, whatever it is today.
const saved = JSON.parse(fs.readFileSync(SAVED, 'utf8'));
const savedModel = read(saved);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const WIDTHS = [390, 1280];

// A static server for the repo, compressing text the way GitHub Pages does.
const TYPES = {'.html': 'text/html; charset=utf-8', '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.png': 'image/png', '.ttf': 'font/ttf',
  '.woff2': 'font/woff2', '.svg': 'image/svg+xml'};
const server = http.createServer((request, response) => {
  let name = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  if (name.endsWith('/')) name += 'index.html';
  const file = path.join(repo, name);
  if (!file.startsWith(repo) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    response.writeHead(404, {'content-type': 'text/plain'}).end('Not found');
    return;
  }
  const type = TYPES[path.extname(file)] || 'application/octet-stream';
  const squeeze = /text|json|svg/.test(type) && /gzip/.test(request.headers['accept-encoding'] || '');
  const body = fs.readFileSync(file);
  response.writeHead(200, {'content-type': type, 'cache-control': 'max-age=600', ...(squeeze ? {'content-encoding': 'gzip'} : {})});
  response.end(squeeze ? zlib.gzipSync(body) : body);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const pageUrl = deployed || `http://127.0.0.1:${server.address().port}/learning/`;

const playwright = await import(process.env.PLAYWRIGHT || 'playwright');
const browser = await playwright[engine].launch({
  headless: true,
  ...(process.env.BROWSER_PATH ? {executablePath: process.env.BROWSER_PATH} : {}),
  ...(engine === 'chromium' ? {args: ['--mute-audio']} : {})
});

// Runs in the page before anything else: records layout shifts, policy violations and, once
// the static page is parsed, every later change to the tracker.
function instrument() {
  window.__cls = 0;
  window.__shifts = [];
  window.__clsSupported = false;
  try {
    if (PerformanceObserver.supportedEntryTypes.includes('layout-shift')) {
      window.__clsSupported = true;
      new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          if (entry.hadRecentInput) continue;
          window.__cls += entry.value;
          window.__shifts.push({value: entry.value, nodes: (entry.sources || []).map(source => source.node ? source.node.nodeName : '?')});
        }
      }).observe({type: 'layout-shift', buffered: true});
    }
  } catch {}
  window.__violations = [];
  document.addEventListener('securitypolicyviolation', event => window.__violations.push(`${event.violatedDirective} ${event.blockedURI}`));
  window.__mutations = null;
  document.addEventListener('DOMContentLoaded', () => {
    const root = document.getElementById('tracker');
    if (!root) return;
    window.__initial = root.innerHTML;
    window.__mutations = [];
    new MutationObserver(records => {
      for (const record of records) {
        window.__mutations.push(record.type === 'attributes' ? `attributes:${record.attributeName}` : `${record.type}:${record.target.nodeName.toLowerCase()}`);
      }
    }).observe(root, {subtree: true, childList: true, characterData: true, attributes: true});
  });
}

// Opens the page. `live` says how the export answers: 'abort', 'hang', or
// {body, status, type, delay, gate}. It can be changed later through the returned `answer`.
async function open({width = 1280, js = true, scheme = 'light', live = 'abort'} = {}) {
  const context = await browser.newContext({viewport: {width, height: 900}, javaScriptEnabled: js, colorScheme: scheme, deviceScaleFactor: 1});
  await context.addInitScript(instrument);
  const answer = {live};
  const requests = [];
  const errors = [];
  if (!deployed) {
    await context.route(LIVE, async route => {
      const reply = answer.live;
      if (reply === 'abort') return route.abort('failed');
      if (reply === 'hang') return undefined;
      if (reply.gate) await reply.gate;
      await sleep(reply.delay ?? 80);
      return route.fulfill({
        status: reply.status ?? 200,
        headers: {'content-type': reply.type ?? 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60',
          'access-control-allow-origin': '*'},
        body: typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)
      });
    });
  }
  const page = await context.newPage();
  page.on('request', request => { if (!request.url().startsWith('data:')) requests.push(request.url()); });
  page.on('pageerror', error => errors.push(`pageerror: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  const started = Date.now();
  await page.goto(pageUrl, {waitUntil: 'load'});
  return {context, page, requests, errors, answer, started};
}

const settled = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve({
  cls: window.__cls, shifts: window.__shifts, supported: window.__clsSupported, violations: window.__violations, mutations: window.__mutations
})))));
const state = (page, value) => page.locator(`#tracker[data-state="${value}"]`).waitFor({timeout: 9000});
const texts = (page, selector) => page.locator(selector).allTextContents();
const shot = (page, name) => page.screenshot({path: path.join(shots, `${name}.png`), fullPage: true});
async function noOverflow(page) {
  const wide = await page.evaluate(() => {
    const out = [];
    if (document.documentElement.scrollWidth > innerWidth) out.push(`page is ${document.documentElement.scrollWidth}px wide`);
    for (const element of document.querySelectorAll('body *')) {
      const box = element.getBoundingClientRect();
      if (box.right > innerWidth + 0.5 || box.left < -0.5) out.push(`${element.nodeName} reaches ${Math.round(box.right)}px`);
    }
    return out;
  });
  assert.deepEqual(wide, [], 'nothing may run past the edge of the screen');
}
// The tracker on the page is exactly this document as the shared code draws it (plus, when the
// export failed, the one added sentence). Both sides go through the browser's own HTML writer.
async function expectDrawn(page, doc, added = '') {
  const expected = html(view(read(doc))).replace(/<\/p>$/, `${added}</p>`);
  const [want, got] = await page.evaluate(markup => {
    const holder = document.createElement('template');
    holder.innerHTML = markup;
    return [holder.innerHTML, document.getElementById('tracker').innerHTML];
  }, expected);
  assert.equal(got, want);
}
// The same, spelled out for the starter fixture, as a check that does not lean on the shared code.
async function expectStarter(page) {
  assert.equal(await page.locator('#tracker section').count(), 4);
  assert.deepEqual(await texts(page, '#tracker h2'), ['Solve coding interviews', 'Explain system design', 'Build ML fluency', 'Remember what I learn']);
  assert.equal(await page.locator('#tracker a').count(), 7);
  assert.equal((await texts(page, '#tracker dd')).filter(text => text === UNKNOWN).length, 8);
  assert.equal(await page.locator('#tracker progress').count(), 0);
  assert.equal(await page.locator('#tracker .u').textContent(), 'Updated November 30th, 2026');
  assert.equal(await page.locator('h1').textContent(), 'Learning in public');
}
async function expectRecorded(page) {
  assert.equal(await page.locator('#tracker .u').textContent(), 'Updated December 1st, 2026');
  const facts = await texts(page, '#tracker section:nth-of-type(2) dd');
  assert.deepEqual(facts.slice(0, 4), ['In progress', '50% · 1 of 2 items done', 'November 30th, 2026', 'Sketch the write path for the chosen prompt.']);
  assert.deepEqual(await texts(page, '#tracker section:nth-of-type(2) li'), ['Design a URL shortener\u00a0·\u00a0done', 'A system design practice round\u00a0·\u00a040%']);
  assert.deepEqual(await texts(page, '#tracker section:nth-of-type(3) li'), ['Matrix times vector', 'Attention Is All You Need\u00a0·\u00a0in\u00a0progress']);
  assert.deepEqual(await texts(page, '#tracker dd:nth-of-type(1)'), ['Not started', 'In progress', 'In progress', 'Paused']);
  assert.deepEqual(await page.locator('#tracker progress').evaluateAll(bars => bars.map(bar => [bar.value, bar.max])), [[50, 100], [0, 100]]);
  assert.equal(await page.locator('#tracker time[datetime="2026-11-30"]').count(), 1);
  assert.equal((await texts(page, '#tracker dd')).filter(text => text === UNKNOWN).length, 4);
}
// Chromium can say which font each piece of text was really drawn with.
async function drawnInPublicSans(context, page) {
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const {root} = await cdp.send('DOM.getDocument');
  for (const selector of ['h1', '.i', 'h2', 'dt', 'dd', '#tracker a', '.n']) {
    const {nodeId} = await cdp.send('DOM.querySelector', {nodeId: root.nodeId, selector});
    const {fonts} = await cdp.send('CSS.getPlatformFontsForNode', {nodeId});
    assert.ok(fonts.length > 0 && fonts.every(font => font.familyName === 'Public Sans' && font.isCustomFont), `${selector} is drawn in ${JSON.stringify(fonts)}`);
  }
  await cdp.detach();
}
const luminance = colour => {
  const [r, g, b] = colour.match(/[\d.]+/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

// Only Chromium reports layout shifts; elsewhere the checks rest on the page not being changed.
const shift = engine === 'chromium' ? 'layout shift 0' : 'layout shift not reported by this engine';
const results = [];
const measures = {};
const scenarios = {
  // The page as a reader without JavaScript gets it: complete, one request, nothing loading.
  async 'javascript off'() {
    for (const width of WIDTHS) {
      const {context, page, requests} = await open({width, js: false});
      await expectDrawn(page, saved);
      assert.equal(await page.locator('#tracker section').count(), savedModel.projects.length);
      assert.deepEqual(requests, [pageUrl]);
      assert.equal(await page.locator('#tracker').getAttribute('data-state'), null);
      await noOverflow(page);
      if (engine === 'chromium') {
        await page.waitForTimeout(150);
        await drawnInPublicSans(context, page);
      }
      await shot(page, `javascript-off-${width}`);
      await context.close();
    }
    return 'the complete saved copy from one request at 390 and 1280, no overflow';
  },

  // The usual case: the export says what the saved copy says. Nothing on the page may move or change.
  async 'live equals saved'() {
    for (const width of WIDTHS) {
      const {context, page, requests, errors} = await open({width, live: {body: saved}});
      await state(page, 'live');
      const after = await settled(page);
      await expectDrawn(page, saved);
      assert.deepEqual(after.mutations, ['attributes:data-state'], 'the same data must not touch the page');
      if (after.supported) assert.equal(after.cls, 0);
      assert.deepEqual(after.violations, []);
      assert.deepEqual(errors, []);
      assert.deepEqual(requests, [pageUrl, LIVE]);
      await noOverflow(page);
      await shot(page, `live-same-${width}`);
      measures[`live-same-${width}`] = await page.evaluate(() => ({
        firstContentfulPaint: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? -1),
        domContentLoaded: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd),
        transferBytes: performance.getEntriesByType('navigation')[0].transferSize,
        pageBytes: performance.getEntriesByType('navigation')[0].decodedBodySize,
        layoutShift: window.__cls
      }));
      await context.close();
    }
    return `live read of identical data: zero changes to the page, ${shift}, two requests, no errors`;
  },

  // The first layout already has the font, so nothing moves while the page loads, whatever the width.
  async 'no shift at any width'() {
    if (engine !== 'chromium') return 'skipped: only Chromium reports layout shifts';
    const {context, page} = await open({width: 320, live: {body: saved, delay: 20}});
    let checked = 0;
    for (let width = 320; width <= 1440; width += 10) {
      await page.setViewportSize({width, height: 900});
      await page.goto(pageUrl, {waitUntil: 'load'});
      await state(page, 'live');
      const after = await settled(page);
      assert.equal(after.cls, 0, `layout shift ${after.cls} at ${width}px: ${JSON.stringify(after.shifts)}`);
      checked++;
    }
    await context.close();
    return `layout shift 0 at each of ${checked} widths from 320 to 1440`;
  },

  // Syllablist waking from sleep: a slow answer still arrives, and the saved copy is on screen meanwhile.
  async 'slow start'() {
    const {context, page, started} = await open({width: 390, live: {body: saved, delay: 3500}});
    await expectDrawn(page, saved);
    assert.equal(await page.locator('#tracker').getAttribute('data-state'), null);
    await state(page, 'live');
    const waited = Date.now() - started;
    assert.ok(waited >= 3400, `went live after ${waited} ms`);
    const after = await settled(page);
    assert.deepEqual(after.mutations, ['attributes:data-state']);
    if (after.supported) assert.equal(after.cls, 0);
    await context.close();
    return 'an answer that takes 3.5 seconds is still used; the saved copy shows meanwhile and nothing moves';
  },

  // The export has moved on: the page is edited in place, element by element. The page first
  // reads the starter fixture, then the recorded one on a return to the tab.
  async 'live reading changes'() {
    for (const scheme of ['light', 'dark']) {
      for (const width of WIDTHS) {
        const {context, page, errors, answer} = await open({width, scheme, live: {body: starter()}});
        await state(page, 'live');
        await expectStarter(page);
        await expectDrawn(page, starter());
        const base = await settled(page);
        const before = await page.evaluate(() => {
          document.querySelectorAll('#tracker h2, #tracker dt, #tracker a').forEach(element => { element.__kept = true; });
          return [...document.querySelectorAll('#tracker section')].map(section => section.getBoundingClientRect().height);
        });
        answer.live = {body: recorded()};
        await page.evaluate(() => {
          const real = Date.now.bind(Date);
          Date.now = () => real() + 61000;
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.locator('#tracker .u', {hasText: 'December 1st, 2026'}).waitFor({timeout: 9000});
        const after = await settled(page);
        after.cls -= base.cls;
        await expectRecorded(page);
        await expectDrawn(page, recorded());
        const kept = await page.evaluate(() => [...document.querySelectorAll('#tracker h2, #tracker dt, #tracker a')].filter(element => !element.__kept).length);
        assert.equal(kept, 0, 'existing elements are edited, not rebuilt');
        assert.deepEqual(after.violations, []);
        assert.deepEqual(errors, []);
        await noOverflow(page);
        // The progress line lies in the gap under its row and adds no height to it.
        const geometry = await page.evaluate(() => [...document.querySelectorAll('#tracker progress')].map(bar => {
          const row = bar.parentElement;
          const status = row.parentElement.querySelector('dd');
          const next = row.nextElementSibling;
          const box = bar.getBoundingClientRect();
          return {height: box.height, width: box.width, rowWidth: row.getBoundingClientRect().width, above: box.top - row.getBoundingClientRect().bottom,
            below: next.getBoundingClientRect().top - box.bottom, rowHeight: row.getBoundingClientRect().height, lineHeight: status.getBoundingClientRect().height,
            lines: Math.round(row.getBoundingClientRect().height / status.getBoundingClientRect().height)};
        }));
        for (const bar of geometry) {
          assert.equal(bar.height, 3);
          assert.ok(Math.abs(bar.width - bar.rowWidth) < 0.5);
          assert.ok(bar.above >= 2 && bar.below >= 2, `the line needs air: ${JSON.stringify(bar)}`);
          assert.ok(Math.abs(bar.rowHeight - bar.lines * bar.lineHeight) < 0.5, 'a measured row is no taller than its text');
        }
        const heights = await page.evaluate(() => [...document.querySelectorAll('#tracker section')].map(section => section.getBoundingClientRect().height));
        measures[`live-changes-${scheme}-${width}`] = {layoutShift: after.cls, sectionHeightsBefore: before, sectionHeightsAfter: heights};
        if (after.supported) assert.ok(after.cls < 0.05, `layout shift ${after.cls}`);
        const colours = await page.evaluate(() => {
          const of = (selector, property) => getComputedStyle(document.querySelector(selector))[property];
          return {paper: of('body', 'backgroundColor'), ink: of('body', 'color'), quiet: of('dt', 'color'), link: of('#tracker a', 'color'),
            track: of('progress', 'backgroundColor')};
        });
        assert.ok(contrast(colours.ink, colours.paper) >= 7, `text contrast ${contrast(colours.ink, colours.paper)}`);
        assert.ok(contrast(colours.quiet, colours.paper) >= 4.5, `label contrast ${contrast(colours.quiet, colours.paper)}`);
        assert.ok(contrast(colours.link, colours.paper) >= 4.5, `link contrast ${contrast(colours.link, colours.paper)}`);
        measures[`colours-${scheme}`] = {...colours, text: +contrast(colours.ink, colours.paper).toFixed(1), label: +contrast(colours.quiet, colours.paper).toFixed(1),
          link: +contrast(colours.link, colours.paper).toFixed(1)};
        await shot(page, `live-changes-${scheme}-${width}`);
        await context.close();
      }
    }
    return 'changed data is edited in place (no element rebuilt), lines sit in the row gap, contrast passes in light and dark';
  },

  // Every way the export can fail leaves the saved copy untouched, with one sentence added.
  // (An answer without the cross-origin header cannot be faked here, because Playwright adds the
  // header to answers it fulfils; a browser turns that case into a failed fetch, like the first one.)
  async 'export unreachable'() {
    const failures = {
      'network error': 'abort',
      'no export for the handle': {status: 404, body: {error: 'not found'}},
      'forbidden, answered as XML': {status: 403, type: 'application/xml', body: '<Error><Code>AccessDenied</Code></Error>'},
      'server error': {status: 500, body: 'oops'},
      'not JSON': {body: '<html>not json</html>'},
      'JSON null': {body: 'null'},
      'unknown version': {body: {...starter(), version: 3}},
      'breaks the contract': {body: (() => { const doc = recorded(); doc.projects[1].progress_percent = 140; return doc; })()}
    };
    for (const [name, live] of Object.entries(failures)) {
      const {context, page, requests, errors} = await open({width: 390, live});
      await state(page, 'saved').catch(async error => {
        throw Error(`${name}: the page never fell back to its saved copy (state ${await page.locator('#tracker').getAttribute('data-state')}; ${errors.join(' | ')}): ${error.message}`);
      });
      const after = await settled(page);
      await expectDrawn(page, saved, UNREACHABLE);
      assert.deepEqual(after.mutations, ['childList:p', 'attributes:data-state'], name);
      const same = await page.evaluate(sentence => document.getElementById('tracker').innerHTML === window.__initial.replace(/<\/p>$/, `${sentence}</p>`), UNREACHABLE);
      assert.ok(same, `${name}: only the closing note may change`);
      if (after.supported) assert.equal(after.cls, 0, name);
      assert.deepEqual(after.violations, [], name);
      assert.deepEqual(requests, [pageUrl, LIVE], name);
      assert.ok((await page.locator('#tracker .n').textContent()).endsWith('”. Syllablist could not be reached just now, so this is the copy saved with the page.'));
      if (name === 'network error') {
        await noOverflow(page);
        await shot(page, 'saved-copy-390');
      }
      await context.close();
    }
    // An export that never answers is given up on after eight seconds (Syllablist may need a few to wake).
    const {context, page, started} = await open({width: 1280, live: 'hang'});
    await sleep(6000);
    assert.equal(await page.locator('#tracker').getAttribute('data-state'), null, 'still waiting at 6 seconds');
    await state(page, 'saved');
    const waited = Date.now() - started;
    assert.ok(waited >= 7500 && waited < 11000, `gave up after ${waited} ms`);
    await expectDrawn(page, saved, UNREACHABLE);
    await shot(page, 'saved-copy-1280');
    await context.close();
    return `${Object.keys(failures).length} kinds of failure and the eight-second timeout: saved copy kept, one sentence added, ${shift}`;
  },

  // Coming back to the tab reads again, at most once a minute; a later failure keeps the live reading.
  async 'reads again on return'() {
    const {context, page, requests, answer} = await open({width: 1280, live: 'abort'});
    await state(page, 'saved');
    answer.live = {body: recorded()};
    await page.evaluate(() => {
      window.__realNow = Date.now.bind(Date);
      Date.now = () => window.__realNow() + 61000;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await state(page, 'live');
    await expectRecorded(page);
    assert.equal(await page.locator('#tracker .n').textContent(), 'Recorded by Syllablist. Anything it has not measured says “not\u00a0tracked\u00a0yet”.');
    assert.equal(requests.filter(url => url === LIVE).length, 2);
    // Within the minute: no new request.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await sleep(300);
    assert.equal(requests.filter(url => url === LIVE).length, 2);
    // After it, with the export down: one more try, and the live reading stays.
    answer.live = 'abort';
    const shown = await page.locator('#tracker').innerHTML();
    await page.evaluate(() => {
      Date.now = () => window.__realNow() + 200000;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    for (let tries = 0; tries < 50 && requests.filter(url => url === LIVE).length < 3; tries++) await sleep(50);
    await sleep(200);
    assert.equal(requests.filter(url => url === LIVE).length, 3);
    assert.equal(await page.locator('#tracker').getAttribute('data-state'), 'live');
    assert.equal(await page.locator('#tracker').innerHTML(), shown);
    await context.close();
    return 'a return to the tab re-reads after a minute, not before; a failed re-read keeps the last live reading';
  },

  // Markup in the export is shown as text, and unbreakable text cannot widen the page.
  async 'hostile export'() {
    for (const width of WIDTHS) {
      const {context, page, errors} = await open({width, live: {body: hostile()}});
      await state(page, 'live');
      const after = await settled(page);
      assert.equal(await page.locator('#tracker img, #tracker script, #tracker svg').count(), 0);
      assert.equal(await page.evaluate(() => window.injected), undefined);
      assert.equal(await page.locator('#tracker h2').first().textContent(), '<img src=x onerror="window.injected=1"> & <script>window.injected=2</script>');
      assert.deepEqual(after.violations, []);
      assert.deepEqual(errors, []);
      await noOverflow(page);
      await shot(page, `hostile-${width}`);
      await context.close();
    }
    return 'markup in the export is printed as text; unbreakable text stays inside the page at 390 and 1280';
  },

  // The type is the site's, drawn at first paint; lines are a readable length; links take focus.
  async 'reading and focus'() {
    const {context, page} = await open({width: 1280, live: {body: saved}});
    await state(page, 'live');
    const type = await page.evaluate(() => {
      const body = getComputedStyle(document.body);
      const main = document.querySelector('main');
      const probe = document.createElement('span');
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap';
      probe.textContent = document.querySelector('.i').textContent + ' ' + document.querySelector('.n').textContent;
      document.body.append(probe);
      const perCharacter = probe.getBoundingClientRect().width / probe.textContent.length;
      probe.remove();
      return {family: body.fontFamily, size: parseFloat(body.fontSize), lineHeight: parseFloat(body.lineHeight) / parseFloat(body.fontSize),
        column: main.clientWidth - parseFloat(getComputedStyle(main).paddingLeft) - parseFloat(getComputedStyle(main).paddingRight),
        perLine: Math.round((main.clientWidth - parseFloat(getComputedStyle(main).paddingLeft) - parseFloat(getComputedStyle(main).paddingRight)) / perCharacter),
        faces: [...document.fonts].map(face => `${face.family.replace(/"/g, '')} ${face.status}`),
        weights: [...new Set([...document.querySelectorAll('body, body *')].map(element => getComputedStyle(element).fontWeight))]};
    });
    assert.ok(type.family.replace(/"/g, '').startsWith('Public Sans,'), type.family);
    assert.equal(type.size, 17);
    assert.ok(type.lineHeight >= 1.5 && type.lineHeight <= 1.6, `line height ${type.lineHeight}`);
    assert.ok(type.perLine >= 65 && type.perLine <= 75, `${type.perLine} characters a line`);
    assert.ok(type.faces.includes('Public Sans loaded'), JSON.stringify(type.faces));
    assert.deepEqual(type.weights, ['400'], 'one weight, so the browser never fakes a bold');
    measures.type = type;
    if (engine === 'chromium') {
      await drawnInPublicSans(context, page);
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement.textContent), 'Eric Bolton');
      const firstItem = savedModel.projects.flatMap(project => project.items)[0];
      if (firstItem) {
        await page.keyboard.press('Tab');
        const focus = await page.evaluate(() => ({text: document.activeElement.textContent, style: getComputedStyle(document.activeElement).outlineStyle, width: getComputedStyle(document.activeElement).outlineWidth}));
        assert.deepEqual(focus, {text: firstItem.title, style: 'solid', width: '2px'});
      }
    }
    await context.close();
    return `Public Sans drawn from inside the page, ${type.perLine} characters a line at line height ${type.lineHeight.toFixed(2)}, visible keyboard focus`;
  }
};

// A deployed page, read over the real network against the real export.
const live = {
  async 'deployed page'() {
    const served = await (await fetch(pageUrl, {cache: 'no-store'})).text();
    assert.equal(served, fs.readFileSync(PAGE, 'utf8'), 'the served page is byte for byte the built page');
    const seen = [];
    for (const width of WIDTHS) {
      const {context, page, requests, errors} = await open({width});
      await page.locator('#tracker[data-state]').waitFor({timeout: 9000});
      const mode = await page.locator('#tracker').getAttribute('data-state');
      const after = await settled(page);
      if (mode === 'live') await expectDrawn(page, await (await fetch(LIVE)).json());
      else await expectDrawn(page, saved, UNREACHABLE);
      assert.deepEqual(after.violations, []);
      if (after.supported) assert.equal(after.cls, 0);
      assert.deepEqual(requests, [pageUrl, LIVE]);
      if (mode === 'live') assert.deepEqual(errors, []);
      await noOverflow(page);
      await shot(page, `deployed-${mode}-${width}`);
      measures[`deployed-${width}`] = await page.evaluate(() => ({
        mode: document.getElementById('tracker').dataset.state,
        firstContentfulPaint: Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? -1),
        domContentLoaded: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd),
        transferBytes: performance.getEntriesByType('navigation')[0].transferSize,
        pageBytes: performance.getEntriesByType('navigation')[0].decodedBodySize,
        protocol: performance.getEntriesByType('navigation')[0].nextHopProtocol,
        layoutShift: window.__cls,
        changes: window.__mutations,
        updated: document.querySelector('#tracker .u').textContent,
        note: document.querySelector('#tracker .n').textContent,
        statuses: [...document.querySelectorAll('#tracker dd:nth-of-type(1)')].map(cell => cell.textContent)
      }));
      seen.push(`${width}px ${mode}`);
      await context.close();
    }
    for (const width of WIDTHS) {
      const {context, page, requests} = await open({width, js: false});
      await expectDrawn(page, saved);
      assert.deepEqual(requests, [pageUrl]);
      await noOverflow(page);
      await shot(page, `deployed-javascript-off-${width}`);
      await context.close();
    }
    return `served page is the built page; ${seen.join(', ')}; ${shift}; complete with JavaScript off`;
  }
};

let failed = false;
const chosen = deployed ? live : scenarios;
if (only && !(only in chosen)) {
  console.error(`No scenario is called "${only}". The scenarios are: ${Object.keys(chosen).join(', ')}`);
  await browser.close();
  server.close();
  process.exit(2);
}
for (const [name, run] of Object.entries(chosen)) {
  if (only && name !== only) continue;
  try {
    results.push(`PASS ${name}: ${await run()}`);
  } catch (error) {
    failed = true;
    results.push(`FAIL ${name}: ${error.stack || error}`);
  }
}
const version = browser.version();
await browser.close();
server.close();
fs.writeFileSync(path.join(shots, deployed ? 'deployed.json' : `checks-${engine}.json`),
  JSON.stringify({engine, version, page: pageUrl, checkedAt: new Date().toISOString(), results, measures}, null, 2) + '\n');
console.log(`${engine} ${version} against ${pageUrl}`);
console.log(results.join('\n'));
console.log(`Screenshots and measurements: ${shots}`);
process.exit(failed ? 1 : 0);
