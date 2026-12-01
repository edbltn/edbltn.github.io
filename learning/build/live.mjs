// The page's only script. The page already shows the saved copy; this reads the live export
// and edits the page in place where the two differ. If the export cannot be read, the saved
// copy stays and a sentence says so.
import {read, view, patch, UNREACHABLE} from './tracker.mjs';

const root = document.getElementById('tracker');
let asked = 0;

async function refresh() {
  asked = Date.now();
  // Syllablist sleeps when idle and can take a few seconds to wake, so it is given eight
  // before the page gives up.
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), 8000);
  try {
    // A plain cross-origin GET: no cookies, no custom headers.
    const response = await fetch(root.dataset.live, {signal: limit.signal});
    if (!response.ok) throw Error(response.status);
    patch(root, view(read(await response.json()), root.dataset.level));
    root.dataset.state = 'live';
  } catch {
    // Keep what is on the page: the saved copy, or the last live reading.
    if (!root.dataset.state) {
      root.lastChild.append(UNREACHABLE);
      root.dataset.state = 'saved';
    }
  }
  clearTimeout(timer);
}

// Read once now, and again when the reader comes back to the tab after a minute or more.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Date.now() - asked > 60000) refresh();
});
refresh();
