const { serve } = require('./server'); const { chromium } = require('playwright-core');
// The site under test: a copy of this working tree with invented Redacted answers (see setup.mjs).
exports.ROOT = require('path').join(__dirname, '.site', 'current');
// The service worker cache name of the site under test, so no suite needs editing at a version bump.
exports.CACHE = require('fs').readFileSync(require('path').join(exports.ROOT, 'sw.js'), 'utf8').match(/CACHE_NAME = '([^']+)'/)[1];
exports.OUT = require('path').join(__dirname, '.out');
require('fs').mkdirSync(exports.OUT, { recursive: true });
let n = 0, fail = 0;
exports.check = (name, ok, extra) => { n++; if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra !== undefined ? '  :: ' + (typeof extra === 'string' ? extra : JSON.stringify(extra)) : ''}`); };
exports.summary = () => console.log(`\n${n - fail}/${n} passed, ${fail} failed`);
exports.start = async (port, root = exports.ROOT) => { const server = await serve(root, port); const browser = await chromium.launch({ executablePath: require('./chrome') }); return { server, browser, B: `http://127.0.0.1:${port}` }; };
exports.page = async (browser, { w = 1280, h = 800, scheme = 'light', consent = 'denied', sw = 'block', motion, storage = {} } = {}) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, serviceWorkers: sw, reducedMotion: motion });
  await ctx.addInitScript(([consent, storage]) => { try { if (!sessionStorage.getItem('seeded')) { if (consent) localStorage.setItem('rxplained:analytics-consent', consent); localStorage.setItem('rxplained:install-dismissed', '1'); for (const k in storage) localStorage.setItem(k, storage[k]); sessionStorage.setItem('seeded', '1'); } } catch (e) {} }, [consent, storage]);
  const page = await ctx.newPage(); page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') page.errors.push(m.text()); });
  page.ready = async () => { await page.waitForFunction(() => window.app && window.app.terms); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(250); };
  page.go = async (url) => { await page.goto(url); await page.ready(); };
  return page;
};
