# Learning in public

The page at `/learning/` lists Eric's learning projects: for each one its status, a measured
progress figure, the day of the last activity, the next step and its learning items. Anything
that has not been measured is printed as "not tracked yet".

`index.html` is the whole page: one file, one request. It holds the styles, a cut of the site's
Public Sans, the saved copy of the progress drawn as plain HTML, and a small script. With
JavaScript off the reader gets the saved copy. With it on, the script reads the live export and
edits the page in place where the two differ; if the export cannot be read within eight seconds
the saved copy stays and one sentence says so. Coming back to the tab after a minute reads again.

The live export is a public JSON document that Syllablist rewrites whenever recorded progress
changes: `https://syllablist-app-katze52zaq-uc.a.run.app/public/progress/eric.json`. It is schema
version 2: `updated_at` and `basis` (`seed` until something is recorded) at the top, then
`projects[]` with `id`, `title`, `status`, `progress_percent`, `progress_note`, `last_activity`,
`next_step` and `items[]` (`title`, `url`, `status`, `progress_percent`). Unknown is `null`. Days
are calendar days and are printed as written. The page refuses any document that breaks these
rules, copies only the fields it shows, and places text only as text. `progress.json` is a saved
copy of that export.

To change the page, edit the sources in `build/` and rebuild; `index.html` is never edited by hand.
The tracker's own styles (`build/tracker.css`) are scoped to `#tracker`, so another page can show
the same tracker with the same script.

    node learning/build/build.mjs             # write index.html from progress.json
    node learning/build/build.mjs --refresh   # first save the live export as progress.json
    node --test learning/checks/*.test.mjs    # unit tests and checks on the built page
    node learning/checks/browser.mjs          # the page in a headless browser (needs Playwright)

The build needs Node 20 or later. It needs `bun` only when `live.mjs` or `tracker.mjs` change, to
shrink them into `build/live.min.js`, which is kept in the repo. The font cut is made by
`build/make-font.py` and only needs remaking if its letter set changes. Public Sans is under the
SIL Open Font License 1.1.

The page asks search engines not to index it (`<meta name="robots" content="noindex">` in
`build/build.mjs`) and nothing on the site links to it yet.
