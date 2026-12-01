// Reads a public progress export and draws it. The build uses read, view and html to write the
// static page; the page itself uses read, view and patch to show live progress. Nothing here
// touches the network, and text from the export is only ever placed as text.
// The export's schema (version 2) is described in ../README.md.

export const UNKNOWN = 'not tracked yet';
export const UNREACHABLE = ' Syllablist could not be reached just now, so this is the copy saved with the page.';

const MONTHS = 'January February March April May June July August September October November December'.split(' ');
const STATUSES = ['not_started', 'in_progress', 'paused', 'done'];
const LABELS = ['Not started', 'In progress', 'Paused', 'Done'];

// '2026-11-30' -> 'November 30th, 2026'. The day is printed as written, never shifted by a time zone.
export function formatDay(day) {
  const [year, month, n] = day.split('-').map(Number);
  return `${MONTHS[month - 1]} ${n}${n > 10 && n < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}, ${year}`;
}

// Checks a document against the contract and returns only what the page shows.
// Throws if anything the page would print is missing, mistyped or out of range.
export function read(doc) {
  const need = ok => { if (!ok) throw Error('The progress export does not match its contract'); };
  const tidy = value => { need(typeof value == 'string'); return value.replace(/\s+/g, ' ').trim(); };
  const text = (value, max) => { value = tidy(value); need(value && value.length <= max); return value; };
  const maybe = (value, check) => value === null ? null : check(value);
  const oneOf = (value, known) => { need(known.includes(value)); return value; };
  const list = (value, max) => { need(Array.isArray(value) && value.length <= max); return value; };
  const percent = value => { need(Number.isInteger(value) && value >= 0 && value <= 100); return value; };
  const day = value => {
    need(typeof value == 'string' && /^\d{4}-\d\d-\d\d$/.test(value));
    const date = new Date(value + 'T00:00:00Z');
    need(!isNaN(date) && date.toISOString().startsWith(value));
    return value;
  };
  const address = value => {
    need(typeof value == 'string' && value.length <= 2048);
    const url = new URL(value);
    need(url.protocol == 'https:' && !url.username && !url.password);
    return url.href;
  };

  need(doc && doc.version === 2);
  const seed = oneOf(doc.basis, ['seed', 'recorded']) == 'seed';
  const ids = new Set();
  return {
    updated: day(doc.updated_at),
    seed,
    projects: list(doc.projects, 20).map(project => {
      need(project && typeof project.id == 'string' && /^[a-z0-9][a-z0-9_-]{0,79}$/.test(project.id) && !ids.has(project.id));
      ids.add(project.id);
      const status = oneOf(project.status, STATUSES);
      const measured = maybe(project.progress_percent, percent);
      const note = maybe(project.progress_note, value => text(value, 200));
      const last = maybe(project.last_activity, day);
      // A measure comes with its words and its day; "done" means 100; a starter export has
      // started and recorded nothing.
      need((measured === null) == (note === null) && (measured === null || last)
        && (status != 'done' || measured == 100)
        && !(seed && (measured !== null || last || status == 'in_progress' || status == 'done')));
      return {
        title: text(project.title, 120),
        status,
        percent: measured,
        note,
        last,
        next: maybe(project.next_step, value => { value = tidy(value); need(value.length <= 2000); return value || null; }),
        items: list(project.items, 100).map(item => {
          need(item);
          const state = oneOf(item.status, ['not_started', 'in_progress', 'done']);
          const reached = maybe(item.progress_percent, percent);
          // The same rules for an item: "done" means 100, "not started" means nothing above 0.
          need((state != 'done' || reached == 100) && (state != 'not_started' || !reached)
            && !(seed && (state != 'not_started' || reached !== null)));
          return {title: text(item.title, 200), url: address(item.url), status: state, percent: reached};
        })
      };
    })
  };
}

// A node is [tag, attributes or null, ...children]; a child is a node or a string.
// Two strings never sit side by side, so the parsed static page matches the tree node for node.
const h = (tag, attributes, ...children) => [tag, attributes, ...children.filter(Boolean)];
const when = day => h('time', {datetime: day}, formatDay(day));
// A label and its value. An unknown value is marked so the page can print it more quietly.
const row = (label, ...value) => [h('dt', null, label), h('dd', value[0] == UNKNOWN ? {class: 'q'} : null, ...value)];

// One learning item: its link, then its state when it has been started. The no-break spaces
// keep the state on the same line as the last word of the title.
function itemLine(item) {
  const state = item.status == 'done' ? 'done'
    : item.status == 'in_progress' && (item.percent === null ? 'in\u00a0progress' : `${item.percent}%`);
  return h('li', null, h('a', {href: item.url}, item.title), state && `\u00a0·\u00a0${state}`);
}

// One project: its name, then a row for each fact. A measured project also gets a thin progress line.
function projectSection(project, level) {
  const measured = project.percent !== null;
  return h('section', null,
    h('h' + level, null, project.title),
    h('dl', null,
      ...row('Status', LABELS[STATUSES.indexOf(project.status)]),
      ...row('Progress',
        measured ? `${project.percent}% · ${project.note}` : UNKNOWN,
        measured && h('progress', {max: 100, value: project.percent, 'aria-hidden': 'true'})),
      ...row('Last activity', project.last ? when(project.last) : UNKNOWN),
      ...(project.status == 'done' ? [] : row('Next step', project.next || UNKNOWN)),
      ...(project.items.length ? row('Items', h('ul', null, ...project.items.map(itemLine))) : [])));
}

// The model as a list of nodes: the update line, one section per project, and a closing note.
// Project names are headings of the given level: 2 on a page of their own, 3 under another heading.
export function view(model, level = 2) {
  return [
    h('p', {class: 'u'}, 'Updated ', when(model.updated)),
    ...(model.projects.length ? model.projects.map(project => projectSection(project, level))
      : [h('p', null, 'No learning projects are public yet.')]),
    h('p', {class: 'n'}, model.seed
      ? 'From Syllablist’s starter list. Nothing has been recorded yet, so progress and activity say “not\u00a0tracked\u00a0yet”.'
      : 'Recorded by Syllablist. Anything it has not measured says “not\u00a0tracked\u00a0yet”.')
  ];
}

const ENTITIES = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'};
const escape = text => String(text).replace(/[&<>"]/g, character => ENTITIES[character]);

// A node, or a list of nodes, as HTML. Used by the build only.
export function html(node) {
  if (typeof node == 'string') return escape(node);
  if (typeof node[0] != 'string') return node.map(html).join('');
  const [tag, attributes, ...children] = node;
  const written = Object.entries(attributes || {}).map(([name, value]) => ` ${name}="${escape(value)}"`).join('');
  return `<${tag}${written}>${children.map(html).join('')}</${tag}>`;
}

// Makes parent's children match the nodes, changing only what differs: the same data touches nothing.
// Used by the page only.
export function patch(parent, nodes) {
  let current = parent.firstChild;
  for (const node of nodes) {
    const following = current && current.nextSibling;
    if (typeof node == 'string') {
      if (current && current.nodeType == 3) {
        if (current.data != node) current.data = node;
      } else put(parent, document.createTextNode(node), current);
    } else {
      const [tag, attributes, ...children] = node;
      let element = current;
      if (!element || element.nodeType != 1 || element.localName != tag) {
        element = put(parent, document.createElement(tag), current);
      }
      for (const {name} of [...element.attributes]) {
        if (!attributes || !(name in attributes)) element.removeAttribute(name);
      }
      for (const name in attributes) {
        if (element.getAttribute(name) != attributes[name]) element.setAttribute(name, attributes[name]);
      }
      patch(element, children);
    }
    current = following;
  }
  while (current) {
    const following = current.nextSibling;
    parent.removeChild(current);
    current = following;
  }
}

function put(parent, fresh, old) {
  if (old) parent.replaceChild(fresh, old);
  else parent.appendChild(fresh);
  return fresh;
}
