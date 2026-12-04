# Browser suites (development only)

Real-browser checks for the site: keyboard paths, focus, axe, reflow, the service worker, Redacted. They are not part of the site: `_config.yml` excludes `tests/`, and `.site/` and `.out/` are git-ignored.

They never run against the real puzzle answers. `setup.mjs` copies this working tree, and releases v60 to v64 from git, into `.site/`, and replaces every Redacted answer with an invented word of the same length (the same word for the same term in every copy). Nothing here names a real answer; keep it that way.

```
npm run build
node tests/browser/setup.mjs
npm i --no-save playwright-core axe-core          # lighthouse chrome-launcher, for lh.js only
CHROME_PATH=/path/to/chromium node tests/browser/t27.js
```

Without `CHROME_PATH` the suites use the Chromium that `npx playwright install chromium` downloads. Run `setup.mjs` again after every build. Screenshots and reports go to `.out/`.

| Suite | Checks |
|---|---|
| `t27.js` | Redacted, Study, Pitch or Reality?, the Play hub and Home card, with real key presses |
| `t27_regress.js` | Home, Browse, Saved, term pages, dialogs, deep links |
| `t_search.js` | the search combobox and the Cmd+K palette |
| `t27_lens.js` | the lens toggle and docked bar |
| `t27_focus.js` | every Tab and Shift+Tab stop is clear of the sticky header, docked bar and banners, and shows a ring |
| `t27_a11y.js` | axe, reflow, text spacing, target sizes, computed contrast |
| `c27_offline.js` | offline after one visit, and upgrade from v61 |
| `c28_upgrade.js` | upgrade from v60 to v63, saved games, the update message |
| `c29_verify.js` | the board-first Redacted layout: the field never moves, banners, Tab order, headings, search toggle, reflow, CLS, axe in four states |
| `c29_shots.js` | Redacted screenshots and fold measurements at 1280, 390x844 and 375x667 |
| `lh.js` | Lighthouse medians for one page |

Each suite starts its own local server on a fixed port, so run them one at a time.
