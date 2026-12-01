// Unit tests for the shared tracker code. Run from the repo root: node --test learning/checks/*.test.mjs
// The documents come from fixtures.mjs, so these tests do not depend on what ../progress.json holds.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {formatDay, read, view, html, patch, UNKNOWN, UNREACHABLE} from '../build/tracker.mjs';
import {starter, recorded, hostile} from './fixtures.mjs';

const page = doc => html(view(read(doc)));
const count = (text, part) => text.split(part).length - 1;

test('dates are American English with ordinal days and never shift', () => {
  const ordinals = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th', '13th', '14th',
    '15th', '16th', '17th', '18th', '19th', '20th', '21st', '22nd', '23rd', '24th', '25th', '26th', '27th', '28th', '29th',
    '30th', '31st'];
  ordinals.forEach((ordinal, index) =>
    assert.equal(formatDay(`2026-01-${String(index + 1).padStart(2, '0')}`), `January ${ordinal}, 2026`));
  assert.equal(formatDay('2026-11-30'), 'November 30th, 2026');
  assert.equal(formatDay('2026-12-01'), 'December 1st, 2026');
  assert.equal(formatDay('2028-02-29'), 'February 29th, 2028');
  assert.equal(formatDay('2026-12-31'), 'December 31st, 2026');
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
    'November', 'December'];
  months.forEach((month, index) =>
    assert.equal(formatDay(`2027-${String(index + 1).padStart(2, '0')}-02`), `${month} 2nd, 2027`));
});

test('the starter export reads as the starter state', () => {
  const model = read(starter());
  assert.equal(model.updated, '2026-11-30');
  assert.equal(model.seed, true);
  assert.deepEqual(model.projects.map(p => p.title),
    ['Solve coding interviews', 'Explain system design', 'Build ML fluency', 'Remember what I learn']);
  assert.equal(model.projects.flatMap(p => p.items).length, 7);
  for (const p of model.projects) {
    assert.equal(p.status, 'not_started');
    assert.equal(p.percent, null);
    assert.equal(p.note, null);
    assert.equal(p.last, null);
    assert.ok(p.next);
  }
});

test('recorded progress is read as given', () => {
  const model = read(recorded());
  assert.equal(model.seed, false);
  const [coding, systems, ml, retention] = model.projects;
  assert.deepEqual([coding.status, coding.percent, coding.last], ['not_started', null, null]);
  assert.deepEqual([systems.status, systems.percent, systems.note, systems.last],
    ['in_progress', 50, '1 of 2 items done', '2026-11-30']);
  assert.deepEqual([ml.status, ml.percent, ml.note, ml.last], ['in_progress', 0, '0 of 2 items done', '2026-11-29']);
  assert.deepEqual([retention.status, retention.percent], ['paused', null]);
  assert.deepEqual(systems.items.map(i => [i.status, i.percent]), [['done', 100], ['in_progress', 40]]);
});

test('only the fields the page shows are copied, so nothing extra can leak', () => {
  const doc = recorded();
  Object.assign(doc, {email: 'someone@example.com', auth0_sub: 'auth0|123456', handle: 'private-handle'});
  Object.assign(doc.projects[0], {priority: 5, resume_point: 'secret resume point', notes: 'secret note'});
  Object.assign(doc.projects[0].items[0], {done: ['secret done note'], session: 'secret session'});
  const model = read(doc);
  const all = JSON.stringify(model) + html(view(model));
  for (const leak of ['someone@example.com', 'auth0|', 'private-handle', 'secret', 'priority', 'time_zone',
    'America/New_York', 'generated_at', '2026-12-01T'])
    assert.equal(all.includes(leak), false, leak);
  assert.deepEqual(Object.keys(model), ['updated', 'seed', 'projects']);
  assert.deepEqual(Object.keys(model.projects[0]), ['title', 'status', 'percent', 'note', 'last', 'next', 'items']);
  assert.deepEqual(Object.keys(model.projects[0].items[0]), ['title', 'url', 'status', 'percent']);
});

test('a document that breaks the contract is refused whole', () => {
  const broken = {
    'not an object': () => 'text',
    'null': () => null,
    'an array': () => [],
    'version 1': d => { d.version = 1; },
    'version 3': d => { d.version = 3; },
    'version as text': d => { d.version = '2'; },
    'no updated day': d => { delete d.updated_at; },
    'updated day as a number': d => { d.updated_at = 20261130; },
    'updated day in an array': d => { d.updated_at = ['2026-11-30']; },
    'impossible updated day': d => { d.updated_at = '2026-02-30'; },
    'updated day with a time': d => { d.updated_at = '2026-11-30T00:00:00Z'; },
    'unknown basis': d => { d.basis = 'estimated'; },
    'projects missing': d => { delete d.projects; },
    'projects not a list': d => { d.projects = {}; },
    'too many projects': d => { d.projects = Array.from({length: 21}, (_, i) => ({...d.projects[0], id: `p${i}`})); },
    'duplicate project id': d => { d.projects[1].id = d.projects[0].id; },
    'project id with spaces': d => { d.projects[0].id = 'two words'; },
    'project id too long': d => { d.projects[0].id = 'a'.repeat(81); },
    'project that is null': d => { d.projects[0] = null; },
    'empty title': d => { d.projects[0].title = ''; },
    'blank title': d => { d.projects[0].title = '   '; },
    'title too long': d => { d.projects[0].title = 'a'.repeat(121); },
    'title not text': d => { d.projects[0].title = {toString: () => 'x'}; },
    'unknown status': d => { d.projects[0].status = 'archived'; },
    'inherited status name': d => { d.projects[0].status = 'toString'; },
    'percent above 100': d => { d.projects[1].progress_percent = 101; },
    'negative percent': d => { d.projects[1].progress_percent = -1; },
    'fractional percent': d => { d.projects[1].progress_percent = 12.5; },
    'percent as text': d => { d.projects[1].progress_percent = '50'; },
    'percent without its note': d => { d.projects[1].progress_note = null; },
    'note without its percent': d => { d.projects[0].progress_note = '1 of 1 items done'; },
    'percent without an activity day': d => { d.projects[1].last_activity = null; },
    'impossible activity day': d => { d.projects[1].last_activity = '2026-11-31'; },
    'done without 100': d => { d.projects[1].status = 'done'; },
    'next step not text': d => { d.projects[0].next_step = 7; },
    'next step too long': d => { d.projects[0].next_step = 'a'.repeat(2001); },
    'items missing': d => { delete d.projects[0].items; },
    'too many items': d => { d.projects[0].items = Array.from({length: 101}, () => d.projects[0].items[0]); },
    'item that is null': d => { d.projects[0].items[0] = null; },
    'item without a title': d => { d.projects[0].items[0].title = ''; },
    'item title too long': d => { d.projects[0].items[0].title = 'a'.repeat(201); },
    'plain http address': d => { d.projects[0].items[0].url = 'http://example.com/'; },
    'script address': d => { d.projects[0].items[0].url = 'javascript:alert(1)'; },
    'address with a password': d => { d.projects[0].items[0].url = 'https://user:secret@example.com/'; },
    'address that is not one': d => { d.projects[0].items[0].url = 'not a url'; },
    'address too long': d => { d.projects[0].items[0].url = 'https://example.com/' + 'a'.repeat(2048); },
    'paused item': d => { d.projects[0].items[0].status = 'paused'; },
    'finished item without 100': d => { d.projects[1].items[0].progress_percent = 90; },
    'finished item without a percent': d => { d.projects[1].items[0].progress_percent = null; },
    'item not started yet partly done': d => { d.projects[0].items[0].progress_percent = 30; },
    'item percent out of range': d => { d.projects[1].items[1].progress_percent = 140; },
    'item percent as text': d => { d.projects[1].items[1].progress_percent = '40'; }
  };
  for (const [name, change] of Object.entries(broken)) {
    const doc = recorded();
    const changed = change(doc);
    assert.throws(() => read(changed === undefined ? doc : changed), Error, name);
  }
  assert.doesNotThrow(() => read(recorded()));
});

test('a starter export cannot claim progress or activity, for a project or for an item', () => {
  const claims = {
    'a project percent': d => Object.assign(d.projects[0], {progress_percent: 0, progress_note: '0 of 1 items done', last_activity: '2026-11-30'}),
    'a project activity day': d => { d.projects[0].last_activity = '2026-11-30'; },
    'a project in progress': d => { d.projects[0].status = 'in_progress'; },
    'a project done': d => { d.projects[0].status = 'done'; },
    'an item in progress': d => { d.projects[0].items[0].status = 'in_progress'; },
    'an item percent': d => Object.assign(d.projects[1].items[0], {status: 'in_progress', progress_percent: 40}),
    'an item at zero': d => { d.projects[0].items[0].progress_percent = 0; },
    'an item done': d => Object.assign(d.projects[0].items[0], {status: 'done', progress_percent: 100})
  };
  for (const [name, change] of Object.entries(claims)) {
    const doc = starter();
    change(doc);
    assert.throws(() => read(doc), Error, name);
  }
  // Switching a goal off is not learning: a starter export may hold a paused project.
  const paused = starter();
  paused.projects[3].status = 'paused';
  assert.equal(read(paused).projects[3].status, 'paused');
  // Outside a starter export, an item that has not started may sit at 0.
  const zero = recorded();
  zero.projects[0].items[0].progress_percent = 0;
  assert.equal(read(zero).projects[0].items[0].percent, 0);
});

test('text is tidied: runs of white space become one space', () => {
  const doc = starter();
  doc.projects[0].title = '  Solve   coding\n interviews ';
  doc.projects[0].next_step = 'Line one\r\nline two';
  const model = read(doc);
  assert.equal(model.projects[0].title, 'Solve coding interviews');
  assert.equal(model.projects[0].next, 'Line one line two');
});

test('the starter state prints "not tracked yet" for every unknown and draws no progress line', () => {
  const out = page(starter());
  assert.equal(UNKNOWN, 'not tracked yet');
  assert.equal(count(out, `<dd class="q">${UNKNOWN}</dd>`), 8);
  assert.equal(count(out, '<dt>Status</dt><dd>Not started</dd>'), 4);
  assert.equal(count(out, '<progress'), 0);
  assert.equal(count(out, '<a href="https://'), 7);
  assert.equal(count(out, '<h2>'), 4);
  assert.ok(out.startsWith('<p class="u">Updated <time datetime="2026-11-30">November 30th, 2026</time></p>'));
  assert.ok(out.includes('<dt>Next step</dt><dd>Solve once, then explain time and space complexity.</dd>'));
  assert.ok(out.includes('<dt>Items</dt><dd><ul><li><a href="https://leetcode.com/problems/two-sum/">Two Sum</a></li></ul></dd>'));
  assert.ok(out.endsWith('<p class="n">From Syllablist’s starter list. Nothing has been recorded yet, so progress and '
    + 'activity say “not\u00a0tracked\u00a0yet”.</p>'));
  assert.equal(/\d%/.test(out), false);
});

test('recorded progress prints the measure, its line, the day and each item\'s state', () => {
  const out = page(recorded());
  assert.ok(out.includes('<p class="u">Updated <time datetime="2026-12-01">December 1st, 2026</time></p>'));
  assert.ok(out.includes('<dt>Status</dt><dd>In progress</dd><dt>Progress</dt><dd>50% · 1 of 2 items done'
    + '<progress max="100" value="50" aria-hidden="true"></progress></dd>'
    + '<dt>Last activity</dt><dd><time datetime="2026-11-30">November 30th, 2026</time></dd>'
    + '<dt>Next step</dt><dd>Sketch the write path for the chosen prompt.</dd>'));
  assert.ok(out.includes('<dd>0% · 0 of 2 items done<progress max="100" value="0" aria-hidden="true"></progress></dd>'));
  assert.ok(out.includes('<dt>Status</dt><dd>Paused</dd><dt>Progress</dt><dd class="q">not tracked yet</dd>'));
  assert.ok(out.includes('Design a URL shortener</a>\u00a0·\u00a0done</li>'));
  assert.ok(out.includes('A system design practice round</a>\u00a0·\u00a040%</li>'));
  assert.ok(out.includes('Attention Is All You Need</a>\u00a0·\u00a0in\u00a0progress</li>'));
  assert.ok(out.includes('Matrix times vector</a></li>'));
  assert.equal(count(out, '<progress'), 2);
  assert.equal(count(out, `<dd class="q">${UNKNOWN}</dd>`), 4);
  assert.ok(out.endsWith('<p class="n">Recorded by Syllablist. Anything it has not measured says “not\u00a0tracked\u00a0yet”.</p>'));
});

test('a finished project has no next step row; an unfinished one without a next step says so', () => {
  const doc = recorded();
  const systems = doc.projects[1];
  Object.assign(systems, {status: 'done', progress_percent: 100, progress_note: '2 of 2 items done', next_step: null});
  systems.items.forEach(item => Object.assign(item, {status: 'done', progress_percent: 100, next_step: null}));
  doc.projects[0].next_step = null;
  const out = page(doc);
  assert.ok(out.includes('<dt>Status</dt><dd>Done</dd><dt>Progress</dt><dd>100% · 2 of 2 items done'));
  assert.equal(count(out, '<dt>Next step</dt>'), 3);
  assert.ok(out.includes(`<dt>Next step</dt><dd class="q">${UNKNOWN}</dd>`));
});

test('project names can be headings of another level, for a tracker under a heading of its own', () => {
  const model = read(recorded());
  const under = html(view(model, 3));
  assert.equal(count(under, '<h3>'), 4);
  assert.equal(count(under, '<h2>'), 0);
  assert.equal(under.replace(/h3>/g, 'h2>'), html(view(model)));
  // The page passes the level as text, read from an attribute.
  assert.equal(html(view(model, '3')), under);
  assert.equal(html(view(model, undefined)), html(view(model, 2)));
});

test('no projects and no items are said plainly', () => {
  const none = starter();
  none.projects = [];
  assert.ok(page(none).includes('<p>No learning projects are public yet.</p>'));
  const bare = starter();
  bare.projects[0].items = [];
  const out = page(bare);
  assert.equal(count(out, '<dt>Items</dt>'), 3);
});

test('text from the export can never become markup', () => {
  const doc = recorded();
  doc.projects[0].title = '<img src=x onerror="alert(1)"> & </h2><script>alert(2)</script>';
  doc.projects[0].next_step = '"quoted" <b>bold</b>';
  doc.projects[1].progress_note = '<i>1</i> of 2';
  doc.projects[0].items[0].title = '<svg onload=alert(3)>';
  doc.projects[0].items[0].url = 'https://example.com/a"onmouseover="alert(4)/<x>';
  const out = page(doc);
  assert.equal(out.includes('<img'), false);
  assert.equal(out.includes('<script'), false);
  assert.equal(out.includes('<svg'), false);
  assert.equal(out.includes('<b>'), false);
  assert.equal(out.includes('<i>'), false);
  assert.equal(out.includes('"onmouseover="'), false);
  assert.ok(out.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &lt;/h2&gt;&lt;script&gt;'));
  // Tags left are only the ones the view itself writes.
  const tags = new Set([...out.matchAll(/<\/?([a-z0-9]+)/g)].map(match => match[1]));
  assert.deepEqual([...tags].sort(), ['a', 'dd', 'dl', 'dt', 'h2', 'li', 'p', 'progress', 'section', 'time', 'ul']);
});

test('the hostile fixture is a valid export that draws as plain text', () => {
  const out = page(hostile());
  assert.equal(/<(img|script|svg)/.test(out), false);
  assert.ok(out.includes('&lt;img src=x onerror='));
});

test('the view tree never holds empty or neighbouring text, so parsed HTML matches it node for node', () => {
  const check = node => {
    if (typeof node === 'string') return assert.notEqual(node, '');
    assert.ok(Array.isArray(node) && typeof node[0] === 'string');
    const kids = node.slice(2);
    kids.forEach((kid, index) => {
      if (index) assert.equal(typeof kid === 'string' && typeof kids[index - 1] === 'string', false);
      check(kid);
    });
  };
  for (const doc of [starter(), recorded()]) view(read(doc)).forEach(check);
});

// A very small stand-in for the DOM: just what patch() uses.
class FakeNode {
  constructor(type, name, data) { this.nodeType = type; this.localName = name; this.data = data; this.kids = []; this.attrs = new Map(); this.parent = null; }
  get firstChild() { return this.kids[0] || null; }
  get nextSibling() { const list = this.parent ? this.parent.kids : []; return list[list.indexOf(this) + 1] || null; }
  get attributes() { return [...this.attrs.keys()].map(name => ({name})); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  setAttribute(name, value) { log.push(`set ${name}`); this.attrs.set(name, String(value)); }
  removeAttribute(name) { log.push(`unset ${name}`); this.attrs.delete(name); }
  appendChild(node) { log.push('append'); node.parent = this; this.kids.push(node); return node; }
  replaceChild(node, old) { log.push('replace'); node.parent = this; this.kids[this.kids.indexOf(old)] = node; old.parent = null; return old; }
  removeChild(node) { log.push('remove'); this.kids.splice(this.kids.indexOf(node), 1); node.parent = null; return node; }
}
let log = [];
const fakeDocument = {
  createElement: name => new FakeNode(1, name),
  createTextNode: data => new FakeNode(3, undefined, data)
};
const serialize = node => node.nodeType === 3 ? esc(node.data)
  : `<${node.localName}${[...node.attrs].map(([name, value]) => ` ${name}="${esc(value)}"`).join('')}>${node.kids.map(serialize).join('')}</${node.localName}>`;
const esc = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inner = node => node.kids.map(serialize).join('');
// Watch direct writes to text nodes too.
const watchText = root => {
  const visit = node => {
    if (node.nodeType === 3 && !Object.getOwnPropertyDescriptor(node, 'data')?.get) {
      let value = node.data;
      Object.defineProperty(node, 'data', {get: () => value, set: next => { log.push('text'); value = next; }});
    }
    node.kids.forEach(visit);
  };
  visit(root);
};

test('patch builds the view, changes nothing when the data is the same, and edits in place when it differs', () => {
  globalThis.document = fakeDocument;
  try {
    const root = new FakeNode(1, 'div');
    const seedView = view(read(starter()));
    patch(root, seedView);
    assert.equal(inner(root), html(seedView));

    watchText(root);
    log = [];
    patch(root, view(read(starter())));
    assert.deepEqual(log, [], 'identical data must not touch the page');

    const firstHeading = root.kids[1].kids[0];
    const recordedView = view(read(recorded()));
    log = [];
    patch(root, recordedView);
    assert.equal(inner(root), html(recordedView));
    assert.equal(root.kids[1].kids[0], firstHeading, 'unchanged elements are kept, not rebuilt');
    assert.ok(log.length > 0);

    watchText(root);
    log = [];
    patch(root, seedView);
    assert.equal(inner(root), html(seedView), 'patching back restores the starter view exactly');

    const none = starter();
    none.projects = [];
    patch(root, view(read(none)));
    assert.equal(inner(root), html(view(read(none))));
    patch(root, recordedView);
    assert.equal(inner(root), html(recordedView));
  } finally {
    delete globalThis.document;
  }
});

test('the unreachable note is one plain sentence', () => {
  assert.equal(UNREACHABLE, ' Syllablist could not be reached just now, so this is the copy saved with the page.');
});
