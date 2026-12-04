// axe, reflow, text spacing, target sizes and a computed contrast sweep across pages, states, themes and widths.
const L = require('./lib'); const AXE = require.resolve('axe-core/axe.min.js');
const day = (n) => new Date(2026, 11, n, 12);
const puzzle = require(L.ROOT + '/data/puzzles.json').puzzles.map((p) => Buffer.from(p.answer, 'base64').toString());
const raw = require(L.ROOT + '/data/puzzles.json').puzzles;
const bars = (x) => x.hint.split('[[r]]').length - 1;
const hidden = raw.reduce((best, x, i) => (bars(x) > bars(raw[best]) ? i : best), 0);
const long = puzzle.findIndex((a, i) => i > 1 && a.length === 8);
const guess = async (p, words) => { for (const g of words) { await p.fill('#red-input', g); await p.focus('#red-input'); await p.keyboard.press('Enter'); await p.waitForTimeout(80); } await p.waitForTimeout(500); };
const mixed = (a) => a.slice(1) + a[0];
const Z = (a, k = 0) => [...'ZQXJVKWY'].filter((c) => !a.includes(c))[k].repeat(a.length);
const pr = async (p, n) => { for (let i = 0; i < n; i++) { await p.click('.choice >> nth=0'); await p.waitForTimeout(100); await p.click('#pr-next'); } };
const STATES = [
  ['play', '/play/', null],
  ['scenario-dialog', '/play/', async (p) => { await p.click('.card-soon a'); await p.waitForTimeout(200); }],
  ['redacted-idle', '/play/redacted/', null, { date: day(1) }],
  ['redacted-error', '/play/redacted/', async (p) => { await p.fill('#red-input', 'A'); await p.keyboard.press('Enter'); await p.focus('#red-input'); await p.keyboard.press('Enter'); await p.waitForTimeout(200); }, { date: day(1) }],
  ['redacted-mid', '/play/redacted/', async (p) => guess(p, [Z(puzzle[0]), mixed(puzzle[0]), Z(puzzle[0], 1), Z(puzzle[0], 2)]), { date: day(1) }],
  ['redacted-win', '/play/redacted/', async (p) => guess(p, [mixed(puzzle[0]), puzzle[0]]), { date: day(1) }],
  ['redacted-loss', '/play/redacted/', async (p) => guess(p, Array.from({ length: 6 }, (_, k) => Z(puzzle[1], k))), { date: day(2) }],
  ['redacted-8', '/play/redacted/', async (p) => guess(p, [mixed(puzzle[2])]), { date: day(3) }],
  ['redacted-hidden-hint', `/play/redacted/?n=${hidden + 1}`, async (p) => guess(p, Array.from({ length: 4 }, (_, k) => Z(puzzle[hidden], k))), { date: new Date(2027, 3, 11) }],
  ['redacted-hidden-hint-lost', `/play/redacted/?n=${hidden + 1}`, async (p) => guess(p, Array.from({ length: 6 }, (_, k) => Z(puzzle[hidden], k))), { date: new Date(2027, 3, 11) }],
  ['redacted-long', `/play/redacted/?n=${long + 1}`, async (p) => guess(p, [mixed(puzzle[long])]), { date: new Date(2027, 3, 11) }],
  ['redacted-hidden-hint', `/play/redacted/?n=${hidden + 1}`, async (p) => guess(p, Array.from({ length: 4 }, (_, k) => Z(puzzle[hidden], k))), { date: new Date(2027, 3, 11) }],
  ['redacted-hidden-hint-lost', `/play/redacted/?n=${hidden + 1}`, async (p) => guess(p, Array.from({ length: 6 }, (_, k) => Z(puzzle[hidden], k))), { date: new Date(2027, 3, 11) }],
  ['redacted-long', `/play/redacted/?n=${long + 1}`, async (p) => guess(p, [mixed(puzzle[long])]), { date: new Date(2027, 3, 11) }],
  ['redacted-locked', '/play/redacted/', null, { date: new Date(2026, 10, 1) }],
  ['redacted-exhausted', '/play/redacted/', null, { date: new Date(2028, 0, 1) }],
  ['study-front', '/play/study/', null],
  ['study-revealed', '/play/study/', async (p) => { await p.click('#study-reveal'); await p.waitForTimeout(300); }],
  ['study-empty', '/play/study/?src=saved', null],
  ['study-note', '/play/study/?ids=orphan-drug,nope', null],
  ['study-summary', '/play/study/?ids=orphan-drug', async (p) => { await p.click('#study-reveal'); await p.click('#study-known-btn'); await p.waitForTimeout(300); }],
  ['pitch', '/play/pitch/', null, { date: day(1) }],
  ['pitch-answered', '/play/pitch/', async (p) => { await p.click('.choice >> nth=0'); await p.waitForTimeout(250); }, { date: day(1) }],
  ['pitch-end', '/play/pitch/', async (p) => pr(p, 5), { date: day(1) }],
  ['home', '/', null],
  ['home+banner', '/', null, { consent: null }],
  ['saved-link', '/saved/', async (p) => { await p.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); }); await p.click('#copy-study-btn'); await p.waitForTimeout(200); }, { saved: true }],
  ['browse', '/browse/', null],
  ['term', '/term/fair-balance/', null],
  ['about', '/about/', null],
  ['404', '/404.html', null],
  ['submit', '/about/', async (p) => { await p.locator('#page-view [data-open-submit]').click(); await p.waitForTimeout(200); }],
];
const contrast = () => {
  const parse = (c) => { const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] === undefined ? 1 : m[3] }; };
  const over = (f, b) => ({ r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a), a: 1 });
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  // worst-case page colours: both orbs overlapping at peak in dark; the hero gradient's tint in light
  const bases = dark ? [parse('rgb(2,12,40)'), parse('rgb(58,28,90)')] : [parse('rgb(255,255,255)'), parse('rgb(241,235,255)')];
  const fails = []; let n = 0, min = 99, minAt = '';
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement; if (!el || seen.has(el) || !walker.currentNode.textContent.trim()) continue; seen.add(el);
    if (el.closest('script, style, noscript, option, .sr-only, kbd[hidden]') || (el.closest('[aria-hidden="true"]') && !el.closest('.tile')) || (el.closest(':disabled') && !el.closest('.choice'))) continue;
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); if (!r.width || !r.height || cs.visibility === 'hidden' || r.width <= 1) continue;
    if (!el.checkVisibility()) continue;
    if (cs.backgroundClip === 'text' || cs.webkitBackgroundClip === 'text') continue;
    const chain = []; for (let e = el; e && e !== document.documentElement; e = e.parentElement) chain.unshift(e);
    let worst = 99;
    for (const base of bases) {
      let bg = base;
      for (const e of chain) { if (e === document.body) continue; const s = getComputedStyle(e); const c = parse(s.backgroundColor); if (c.a > 0) bg = over(c, bg); if (e.matches('.hero-hl') && !dark) bg = parse('rgb(74,222,222)'); }
      const fg = over(parse(cs.color), bg); worst = Math.min(worst, ratio(fg, bg));
    }
    const size = parseFloat(cs.fontSize); const large = size >= 24 || (size >= 18.66 && +cs.fontWeight >= 700); const need = large ? 3 : 4.5; n++;
    if (worst < min) { min = worst; minAt = el.textContent.trim().slice(0, 30); }
    if (worst < need - 0.005) fails.push([el.textContent.trim().slice(0, 30), +worst.toFixed(2), cs.color]);
  }
  return { n, min: +min.toFixed(2), minAt, fails: fails.slice(0, 6) };
};
const targets = () => {
  const small = [], tiny = [];
  document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role="option"]').forEach((el) => {
    if (!el.checkVisibility({ visibilityProperty: true })) return; let r = el.getBoundingClientRect(); if (el.matches('a.stretch')) r = el.closest('.card').getBoundingClientRect();
    if (!r.width || el.matches('.skip-link')) return; const name = `${el.tagName}.${String(el.className).split(' ')[0]} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 20)}" ${Math.round(r.width)}x${Math.round(r.height)}`;
    const inline = el.matches('a') && el.closest('p, noscript') && !el.matches('.text-link, .crumb a, .btn');
    if (!inline && (r.width < 43.5 || r.height < 43.5)) small.push(name);
    if (!inline && (r.width < 24 || r.height < 24)) tiny.push(name);
  });
  return { small, tiny };
};
const overflow = () => { const W = document.documentElement.clientWidth; const wide = [...document.querySelectorAll('body *')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > W + 1 && !e.closest('.orb, .sr-only')).slice(0, 4).map((e) => e.tagName + '.' + String(e.className).slice(0, 30)); return { sw: document.documentElement.scrollWidth - W, wide }; };
const clipped = () => [...document.querySelectorAll('body *')].filter((e) => { if (!e.checkVisibility() || e.closest('.sr-only, .orb') || (e.matches('.lens-label') && getComputedStyle(e).clipPath !== 'none') || (e.matches('.lens-label') && getComputedStyle(e).clipPath !== 'none') || e.matches('input, textarea, select, .cmd-snip, .skip-link, .row, .search-results, .palette-results, .modal, .palette')) return false; const s = getComputedStyle(e); return (['hidden', 'clip'].includes(s.overflowX) && e.scrollWidth > e.clientWidth + 1) || (['hidden', 'clip'].includes(s.overflowY) && e.scrollHeight > e.clientHeight + 1); }).slice(0, 5).map((e) => e.tagName + '.' + String(e.className).slice(0, 30));
(async () => {
  const { server, browser, B } = await L.start(8285); const C = L.check; const which = process.argv[2] || 'all';
  const open = async (o, st) => { const [, path, act, opt = {}] = st; const p = await L.page(browser, { ...o, consent: opt.consent === null ? null : 'denied', storage: opt.saved ? { 'rxplained:saved-terms': '["fair-balance","reminder-ad","orphan-drug"]' } : {} }); if (opt.date) await p.clock.setFixedTime(opt.date); await p.go(B + path); if (act) await act(p); return p; };
  if (which === 'all' || which === 'axe') for (const scheme of ['light', 'dark']) for (const [w, h] of [[1280, 800], [390, 844]]) {
    const viol = []; const cons = []; let total = 0, min = 99, minAt = '';
    for (const st of STATES) {
      const p = await open({ w, h, scheme, motion: 'reduce' }, st);
      await p.addScriptTag({ path: AXE });
      const r = await p.evaluate(async () => (await axe.run(document)).violations.map((v) => `${v.id}(${v.impact}) x${v.nodes.length}: ${v.nodes[0].target.join(' ')}`));
      if (r.length) viol.push([st[0], r]);
      const c = await p.evaluate(contrast); total += c.n; if (c.min < min) { min = c.min; minAt = st[0] + ': ' + c.minAt; } if (c.fails.length) cons.push([st[0], c.fails]);
      await p.context().close();
    }
    C(`axe ${scheme} ${w}: ${STATES.length} states, 0 violations`, viol.length === 0, viol.length ? JSON.stringify(viol, null, 1) : undefined);
    C(`contrast ${scheme} ${w}: ${total} text elements pass; lowest ${min} (${minAt})`, cons.length === 0, cons.length ? JSON.stringify(cons) : undefined);
  }
  if (which === 'all' || which === 'layout') {
    for (const [w, h, label] of [[320, 640, '320'], [320, 256, '400% zoom (320x256)'], [390, 844, '390'], [768, 1024, '768'], [900, 800, '900'], [1023, 800, '1023'], [1024, 800, '1024'], [1280, 800, '1280']]) {
      const bad = [], small = new Set(), tiny = new Set();
      for (const st of STATES) { const p = await open({ w, h, motion: 'reduce' }, st); const o = await p.evaluate(overflow); if (o.sw > 0) bad.push([st[0], o]); const t = await p.evaluate(targets); t.small.forEach((x) => small.add(x)); t.tiny.forEach((x) => tiny.add(x)); await p.context().close(); }
      C(`reflow ${label}: no horizontal scroll in ${STATES.length} states`, bad.length === 0, bad.length ? bad : undefined);
      C(`targets ${label}: none under 24px`, tiny.size === 0, [...tiny].slice(0, 8));
      if (w < 1024) C(`targets ${label}: none under 44px`, small.size === 0, [...small].slice(0, 12));
    }
    for (const [w, h] of [[320, 640], [390, 844], [1280, 800]]) {
      const bad = [];
      for (const st of STATES) { const p = await open({ w, h, motion: 'reduce' }, st); await p.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }' }); await p.waitForTimeout(300); const o = await p.evaluate(overflow), c = await p.evaluate(clipped); if (o.sw > 0 || c.length) bad.push([st[0], o.sw, o.wide, c]); await p.context().close(); }
      C(`text spacing ${w}: no clipping or horizontal scroll`, bad.length === 0, bad.length ? JSON.stringify(bad) : undefined);
    }
    // short viewport rule
    const p = await open({ w: 844, h: 390 }, STATES[0]); await p.evaluate(() => scrollTo(0, 1200)); await p.waitForTimeout(500);
    C('max-height 500: header not sticky, no docked bar', await p.evaluate(() => getComputedStyle(document.getElementById('site-header')).position === 'static' && getComputedStyle(document.getElementById('lensbar')).display === 'none' && getComputedStyle(document.documentElement).getPropertyValue('--head-h') === '0px')); await p.context().close();
    const q = await open({ w: 1280, h: 800 }, STATES[0]); C('Home has exactly one h1', await q.evaluate(() => document.querySelectorAll('h1').length === 1)); await q.context().close();
  }
  L.summary(); await browser.close(); server.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
