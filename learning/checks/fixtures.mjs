// Documents for the tests. starter() is the export as it stood before anything was recorded,
// kept here unchanged so the tests do not depend on what ../progress.json holds today.
// Everything recorded() and hostile() add is made up for testing and is never published as data.
import fs from 'node:fs';

export const starter = () => JSON.parse(fs.readFileSync(new URL('./starter.json', import.meta.url), 'utf8'));

// The starter export with invented progress: one project half done, one started with nothing
// finished, one paused, one untouched.
export function recorded() {
  const doc = starter();
  doc.basis = 'recorded';
  doc.updated_at = '2026-12-01';
  const [, systems, ml, retention] = doc.projects;
  Object.assign(systems, {status: 'in_progress', progress_percent: 50, progress_note: '1 of 2 items done',
    progress_basis: {kind: 'items_done', done: 1, total: 2}, last_activity: '2026-11-30',
    next_step: 'Sketch the write path for the chosen prompt.'});
  Object.assign(systems.items[0], {status: 'done', progress_percent: 100, last_activity: '2026-11-28', next_step: null});
  Object.assign(systems.items[1], {status: 'in_progress', progress_percent: 40, last_activity: '2026-11-30'});
  Object.assign(ml, {status: 'in_progress', progress_percent: 0, progress_note: '0 of 2 items done',
    progress_basis: {kind: 'items_done', done: 0, total: 2}, last_activity: '2026-11-29'});
  Object.assign(ml.items[1], {status: 'in_progress', progress_percent: null, last_activity: '2026-11-29'});
  retention.status = 'paused';
  return doc;
}

// Text that tries to become markup, and text with no place to break.
export function hostile() {
  const doc = recorded();
  doc.projects[0].title = '<img src=x onerror="window.injected=1"> & <script>window.injected=2</script>';
  doc.projects[0].next_step = 'W'.repeat(300);
  doc.projects[0].items[0].title = '<svg onload="window.injected=3">' + 'M'.repeat(160);
  doc.projects[1].title = 'Supercalifragilisticexpialidocious'.repeat(3);
  doc.projects[1].progress_note = '1 of 2 ' + 'i'.repeat(150);
  return doc;
}
