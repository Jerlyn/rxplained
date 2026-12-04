// Service worker v60: fresh profile offline after one visit, and upgrade from the deployed v59.
const L = require('./lib'); const { serve } = require('./server'); const { chromium } = require('playwright-core');
const data = require(L.ROOT + '/data/puzzles.json'); const answer = Buffer.from(data.puzzles[0].answer, 'base64').toString(); const slug1 = Buffer.from(data.puzzles[0].termId, 'base64').toString();
const quiet = () => { try { localStorage.setItem('rxplained:analytics-consent', 'denied'); localStorage.setItem('rxplained:install-dismissed', '1'); } catch (e) {} };
(async () => {
  const C = L.check; const browser = await chromium.launch({ executablePath: require('./chrome') });
  const NEED = ['/', '/browse/', '/saved/', '/about/', '/404.html', '/play/', '/play/redacted/', '/play/study/', '/play/pitch/', '/css/app.css', '/js/app.js', '/js/play.js', '/js/play-core.js', '/data/terms.json', '/data/puzzles.json', '/data/puzzle-order.json'];
  const wait = async (p) => { let s; for (let i = 0; i < 150; i++) { s = await p.evaluate(async (CACHE) => { const k = await caches.keys(); const n = k.includes(CACHE) ? (await (await caches.open(CACHE)).keys()).map((r) => r.url.replace(location.origin, '')) : []; return { k, n, c: !!navigator.serviceWorker.controller }; }, L.CACHE); if (s.c && s.k.join() === L.CACHE && s.n.length >= 22) break; await p.waitForTimeout(200); } return s; };
  const offline = async (p, B, label) => {
    const go = async (u) => { await p.goto(B + u); await p.waitForFunction(() => window.app && window.app.terms, null, { timeout: 8000 }).catch(() => {}); await p.waitForTimeout(300); };
    await go('/play/redacted/'); await p.waitForSelector('#red-input', { timeout: 8000 }).catch(() => {});
    const ready = await p.evaluate(() => !!document.getElementById('red-input') && document.getElementById('red-h1').textContent === 'Redacted #1' && getComputedStyle(document.querySelector('.site-header')).position === 'sticky');
    await p.fill('#red-input', answer).catch(() => {}); await p.focus('#red-input').catch(() => {}); await p.keyboard.press('Enter'); await p.waitForTimeout(250);
    C(`${label} offline: today's puzzle loads and is playable`, ready && await p.evaluate(() => /Decoded in 1/.test(document.body.textContent) && !!document.querySelector('.result .pane-real p').textContent), ready);
    await go('/play/redacted/?n=1'); C(`${label} offline: ?n= URL served`, await p.evaluate(() => !!document.getElementById('red-result-h')));
    await go('/play/'); C(`${label} offline: hub`, await p.evaluate(() => document.querySelectorAll('.game').length === 4 && /Decoded \d+ of/.test(document.getElementById('hub-decoded').textContent)));
    await go('/play/study/?ids=orphan-drug,boxed-warning'); C(`${label} offline: study with a shared link`, await p.evaluate(() => /2 cards left/.test(document.getElementById('study-position').textContent)));
    await go('/play/pitch/'); C(`${label} offline: Pitch or Reality`, await p.evaluate(() => !!document.getElementById('pr-line')));
    await go('/'); C(`${label} offline: Home daily card`, await p.evaluate(() => document.getElementById('daily-redacted').textContent === 'Puzzle #1 is up today'));
    await go('/term/fair-balance/never/'); C(`${label} offline: unknown page shows the fallback`, /couldn't open that page/i.test(await p.textContent('h1')));
  };
  // ---------- fresh profile: one online visit, to Home only ----------
  let server = await serve(L.ROOT, 8290); let B = 'http://127.0.0.1:8290';
  let ctx = await browser.newContext(); await ctx.addInitScript(quiet); let p = await ctx.newPage(); await p.clock.setFixedTime(new Date(2026, 11, 1, 12)); let errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/'); let s = await wait(p);
  C('fresh profile: v62 installed and controlling after one visit', s.c && s.k.join() === L.CACHE, s.k);
  C('precache holds the new pages, scripts and puzzles', NEED.every((u) => s.n.includes(u)), NEED.filter((u) => !s.n.includes(u)));
  server.closeAllConnections(); await new Promise((r) => server.close(r));
  await offline(p, B, 'fresh'); C('fresh: no script errors', errs.length === 0, errs); await ctx.close();
  // ---------- upgrade from the deployed release ----------
  let root = `${__dirname}/.site/v61`; server = await serve(() => root, 8291); B = 'http://127.0.0.1:8291';
  ctx = await browser.newContext(); await ctx.addInitScript(quiet); p = await ctx.newPage(); await p.clock.setFixedTime(new Date(2026, 11, 1, 12)); errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/'); for (let i = 0; i < 100; i++) { if (await p.evaluate(async () => (await caches.keys()).join() === 'rxplained-v61' && !!navigator.serviceWorker.controller)) break; await p.waitForTimeout(200); }
  await p.reload(); await p.waitForFunction(() => window.app && window.app.terms);
  await p.evaluate(([a, s]) => { localStorage.setItem('rxplained:saved-terms', '["orphan-drug"]'); localStorage.setItem('rxplained:study:v1', '{"boxed-warning":{"status":"known","updatedAt":1}}'); localStorage.setItem('rx_lens', 'reality'); localStorage.setItem('rx_red_1', JSON.stringify([a])); localStorage.setItem('rx_decoded', JSON.stringify([s])); }, [answer, slug1]);
  const note = () => p.evaluate(() => window.app.terms.find((t) => t.term.startsWith('mBC (')).real.includes('Related to the existing'));
  C('v61 installed, old text', (await p.evaluate(async () => (await caches.keys()).join())) === 'rxplained-v61' && await note());
  root = L.ROOT;   // deploy
  await p.reload(); await p.waitForFunction(() => window.app && window.app.terms); const first = await note(); s = await wait(p);
  C('first visit after deploy shows the old copy; v62 installs and v61 is deleted', first === true && s.k.join() === L.CACHE && NEED.every((u) => s.n.includes(u)), [first, s.k]);
  await p.reload(); await p.waitForFunction(() => window.app && window.app.terms);
  C('second visit: new text, saved terms, study progress, lens and game record kept', !(await note()) && await p.evaluate((a) => document.getElementById('saved-count').textContent === '1' && /boxed-warning/.test(localStorage.getItem('rxplained:study:v1')) && document.body.dataset.lens === 'reality' && localStorage.getItem('rx_red_1') === JSON.stringify([a]), answer));
  await p.goto(B + '/play/redacted/'); await p.waitForSelector('#red-result-h'); C('finished #1 still shows as decoded', await p.evaluate(() => /Decoded in 1/.test(document.getElementById('red-result-h').textContent) && /Decoded 1 of 135/.test(document.body.textContent)));
  await p.evaluate(() => localStorage.removeItem('rx_red_1'));
  await p.goto(B + '/'); await p.waitForFunction(() => window.app && window.app.terms);
  await p.click('#open-study'); await p.waitForURL('**/play/study/'); await p.waitForFunction(() => window.app && window.app.terms); await p.waitForTimeout(200);
  C('after upgrade the Study button opens the new page with progress', await p.evaluate(() => /401 cards left/.test(document.getElementById('study-position').textContent)));
  await p.goto(B + '/#term=orphan-drug'); await p.waitForURL('**/term/orphan-drug/'); C('old #term= link still resolves', true);
  server.closeAllConnections(); await new Promise((r) => server.close(r));
  await offline(p, B, 'upgraded'); C('upgrade: no script errors', errs.length === 0, errs); await ctx.close();
  L.summary(); await browser.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
