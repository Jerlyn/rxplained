// node c29_verify.js <root>: handoff 29 checks for the board-first Redacted layout.
const L = require('./lib'); const fs = require('fs');
const AXE = require.resolve('axe-core/axe.min.js');
const root = process.argv[2] || L.ROOT;
const data = require(root + '/data/puzzles.json');
const A = data.puzzles.map((p) => Buffer.from(p.answer, 'base64').toString());
const N = A.findIndex((a) => a.length === 8) + 1; const ANS = A[N - 1]; const ID = data.puzzles[N - 1].id;
const day = (n) => new Date(2026, 11, n, 12);
const absent = [...'ZQXJVKWYBP'].filter((c) => !ANS.includes(c));
const wrong = (i) => (absent[i % absent.length] + absent[(i + 1) % absent.length]).repeat(4).slice(0, 8);
const store = (guesses) => ({ [`rx_red_${N}`]: JSON.stringify({ id: ID, guesses }) });
const C = L.check;

(async () => {
  const { server, browser, B } = await L.start(9100 + Math.floor(Math.random() * 400), root);
  const open = async (o = {}) => { const p = await L.page(browser, { motion: 'reduce', ...o }); await p.clock.setFixedTime(day(N)); await p.go(`${B}/play/redacted/?n=${N}`); await p.waitForSelector('#red-input, #red-result-h', { state: 'attached' }); return p; };
  const box = (p, s) => p.evaluate((s) => { const b = document.querySelector(s).getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; }, s);
  const visBottom = (p) => p.evaluate(() => Math.min(innerHeight, ...['consent-banner', 'install-banner', 'update-note'].map((id) => document.getElementById(id)).filter((e) => e && e.offsetHeight && getComputedStyle(e).display !== 'none' && !e.hidden).map((e) => e.getBoundingClientRect().top)));

  // 1. The input never moves after a guess; focus returns to it; the banner never covers it.
  for (const [w, h] of [[375, 667], [390, 844], [1280, 800], [320, 568]]) for (const consent of ['denied', null]) {
    const p = await open({ w, h, consent });
    await p.focus('#red-input');
    await p.waitForTimeout(250);
    const before = await box(p, '#red-input'); const y0 = await p.evaluate(() => scrollY);
    const vb0 = await visBottom(p);
    const moves = [];
    for (let g = 0; g < 5; g++) {
      await p.keyboard.type(wrong(g)); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
      const now = await box(p, '#red-input'); const y = await p.evaluate(() => scrollY);
      const focused = await p.evaluate(() => document.activeElement.id);
      moves.push(`${g + 1}:${now[0] - before[0] + (y - y0)}px doc, viewport ${now[0] - before[0]}, focus=${focused}`);
    }
    const after = await box(p, '#red-input'); const yEnd = await p.evaluate(() => scrollY);
    const vb = await visBottom(p);
    const tag = `${w}x${h}${consent ? '' : ' banner'}`;
    C(`input fixed through 5 guesses ${tag}`, moves.every((m) => /^\d:0px doc, viewport 0, focus=red-input$/.test(m)), moves.join(' | '));
    C(`focused input clear of the banner ${tag}`, before[1] <= vb0 && after[1] <= vb, { input: after, visibleBottom: Math.round(vb), scrollY: [y0, yEnd] });
    // final guess: focus to the result heading
    await p.keyboard.type(wrong(5)); await p.keyboard.press('Enter'); await p.waitForTimeout(400);
    C(`loss moves focus to the result heading ${tag}`, await p.evaluate(() => document.activeElement.id === 'red-result-h'));
    await p.context().close();
  }

  // 2. Tab order and the accessibility tree, at 375 and 1280.
  for (const [w, h] of [[375, 667], [1280, 800]]) {
    const p = await open({ w, h });
    await p.evaluate(() => document.activeElement.blur());
    const seq = [];
    for (let i = 0; i < 14; i++) {
      await p.keyboard.press('Tab');
      seq.push(await p.evaluate(() => { const e = document.activeElement; return (e.id ? '#' + e.id : e.tagName.toLowerCase() + (e.className ? '.' + String(e.className).split(' ')[0] : '')) + (e.textContent.trim() ? ` "${e.textContent.trim().slice(0, 16)}"` : ''); }));
      if (seq[seq.length - 1].startsWith('#red-input')) break;
    }
    const order = await p.evaluate(() => { const els = [...document.querySelectorAll('a[href], button, input, [tabindex="0"]')].filter((e) => e.offsetParent && !e.closest('[hidden], .site-footer, #consent-banner')); const tops = els.map((e) => e.getBoundingClientRect()); let ok = true; for (let i = 1; i < tops.length; i++) { const a = tops[i - 1], b = tops[i]; if (b.bottom <= a.top + 1) { ok = false; } } return ok; });
    C(`Tab order ${w}: skip link, header, back, how to play, guess field; visual order matches`, seq[0].includes('skip-link') && seq.some((s) => s.includes('Back to Play')) && seq[seq.length - 1].startsWith('#red-input') && order, seq.join(' > '));
    const tree = await p.locator('main').ariaSnapshot();
    fs.writeFileSync(`${L.OUT}/c29-aria-${w}.txt`, tree);
    const heads = tree.split('\n').filter((l) => /heading/.test(l)).map((l) => l.trim()).slice(0, 6);
    C(`headings ${w}: h1 then "Your guesses" then "Clue"`, /Redacted #\d+/.test(heads[0]) && /Your guesses/.test(heads[1]) && /Clue/.test(heads[2]), heads);
    const emptyHidden = await p.evaluate(() => [...document.querySelectorAll('#red-board li')].every((li) => li.getAttribute('aria-hidden') === 'true'));
    C(`empty rows aria-hidden ${w}`, emptyHidden);
    C(`input label ${w}`, (await p.evaluate(() => document.querySelector('label[for=red-input]').textContent)) === 'Your guess (8 letters)');
    await p.context().close();
  }

  // 3. Search toggle and How to play.
  for (const w of [375, 390, 414, 320, 1280]) {
    const p = await open({ w, h: 700 });
    const vis = await p.evaluate(() => ({ toggle: !!document.getElementById('search-toggle').offsetParent, form: !!document.getElementById('header-search-form').offsetParent }));
    if (w >= 360 && w <= 640) {
      const t = await box(p, '#search-toggle'); const size = await p.evaluate(() => { const b = document.getElementById('search-toggle').getBoundingClientRect(); return [b.width, b.height]; });
      await p.click('#search-toggle'); await p.waitForTimeout(150);
      const opened = await p.evaluate(() => ({ exp: document.getElementById('search-toggle').getAttribute('aria-expanded'), focus: document.activeElement.id, form: !!document.getElementById('header-search-form').offsetParent }));
      await p.keyboard.type('fair'); await p.waitForTimeout(400);
      const list = await p.evaluate(() => document.getElementById('header-search-list').children.length);
      await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForTimeout(100);
      const closed = await p.evaluate(() => ({ exp: document.getElementById('search-toggle').getAttribute('aria-expanded'), focus: document.activeElement.id, form: !!document.getElementById('header-search-form').offsetParent }));
      await p.focus('#red-how-btn'); await p.evaluate(() => document.activeElement.blur());
      await p.keyboard.press('/'); await p.waitForTimeout(100);
      const slash = await p.evaluate(() => document.activeElement.id);
      C(`search toggle ${w}: 44px, opens the same combobox, Escape closes to the toggle, "/" opens`, vis.toggle && !vis.form && size[0] >= 44 && size[1] >= 44 && opened.exp === 'true' && opened.focus === 'header-search' && opened.form && list > 0 && closed.exp === 'false' && closed.focus === 'search-toggle' && !closed.form && slash === 'header-search', { size, opened, list, closed, slash });
    } else {
      C(`search row shown, no toggle ${w}`, !vis.toggle && vis.form, vis);
    }
    await p.click('#red-how-btn'); await p.waitForTimeout(100);
    const how = await p.evaluate(() => ({ exp: document.getElementById('red-how-btn').getAttribute('aria-expanded'), shown: !document.getElementById('red-how').hidden }));
    await p.click('#red-how-btn'); await p.waitForTimeout(100);
    const how2 = await p.evaluate(() => ({ exp: document.getElementById('red-how-btn').getAttribute('aria-expanded'), shown: !document.getElementById('red-how').hidden }));
    C(`How to play disclosure ${w}`, how.exp === 'true' && how.shown && how2.exp === 'false' && !how2.shown, [how, how2]);
    const lens = await p.evaluate(() => ({ row: document.querySelectorAll('#page-view [data-lens-row]').length, bar: !document.getElementById('lensbar').hidden }));
    C(`no lens toggle, no docked bar ${w}`, lens.row === 0 && !lens.bar, lens);
    await p.context().close();
  }
  // lens bar stays off after scrolling through a finished game
  for (const lens of ['pitch', 'reality', 'both']) {
    const p = await open({ w: 390, h: 844, storage: { ...store([ANS]), rx_lens: lens } });
    await p.waitForSelector('#red-result-h');
    await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(300);
    const r = await p.evaluate(() => ({ bar: !document.getElementById('lensbar').hidden, panes: [...document.querySelectorAll('.result .pane')].map((e) => getComputedStyle(e).display) }));
    C(`win with saved lens "${lens}": no docked bar, both sides shown`, !r.bar && r.panes.length === 2 && r.panes.every((d) => d === 'block'), r);
    await p.context().close();
  }

  // 4. Reflow: 320px, 400% zoom (320x200 CSS px), text spacing.
  for (const [w, h, name] of [[320, 568, '320px'], [320, 200, '400% zoom of 1280x800']]) {
    const p = await open({ w, h, storage: store([wrong(0), wrong(1)]) });
    const r = await p.evaluate(() => { const row = document.querySelector('#red-board li[aria-label]'); const t = row.querySelector('.tile').getBoundingClientRect(); return { sw: document.documentElement.scrollWidth - innerWidth, row: Math.round(row.scrollWidth - row.clientWidth), tile: [Math.round(t.width * 10) / 10, Math.round(t.height * 10) / 10] }; });
    C(`${name}: 8-letter row fits, no horizontal scroll`, r.sw <= 0 && r.row <= 0, r);
    await p.addStyleTag({ content: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-bottom: 2em !important; }' });
    await p.waitForTimeout(150);
    const s = await p.evaluate(() => {
      const clipped = [...document.querySelectorAll('#red-board .tile, .hint, .red-text, .red-count, .red-meta, .red-head h1, .red-back, #red-how-btn, .red-letters, .red-legend li')].filter((e) => e.scrollWidth > e.clientWidth + 1 || (getComputedStyle(e).overflow !== 'visible' && e.scrollHeight > e.clientHeight + 1)).map((e) => e.className);
      const glyphOut = [...document.querySelectorAll('#red-board .tile-glyph')].filter((g) => { const a = g.getBoundingClientRect(), b = g.parentElement.getBoundingClientRect(); return a.right > b.right + 0.5 || a.top < b.top - 0.5; }).length;
      return { sw: document.documentElement.scrollWidth - innerWidth, clipped, glyphOut };
    });
    C(`${name} + text spacing: nothing clipped, no horizontal scroll`, s.sw <= 0 && !s.clipped.length && !s.glyphOut, s);
    await p.screenshot({ path: `${L.OUT}/c29-${name.replace(/\W+/g, '_')}.png`, fullPage: false });
    await p.context().close();
  }

  // 5. CLS: load + idle, and through a guess.
  for (const [w, h] of [[1280, 800], [390, 844], [375, 667]]) {
    const ctxp = await L.page(browser, { w, h, motion: 'reduce' });
    await ctxp.addInitScript(() => { window.__cls = 0; window.__shifts = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) { window.__shifts.push([Math.round(e.startTime), +e.value.toFixed(4), e.hadRecentInput, (e.sources || []).map((s) => s.node && (s.node.id || s.node.className)).join(',')]); if (!e.hadRecentInput) window.__cls += e.value; } }).observe({ type: 'layout-shift', buffered: true }); });
    await ctxp.clock.setFixedTime(day(N));
    await ctxp.go(`${B}/play/redacted/?n=${N}`); await ctxp.waitForTimeout(2000);
    const load = await ctxp.evaluate(() => [window.__cls, window.__shifts]);
    await ctxp.focus('#red-input'); await ctxp.keyboard.type(wrong(0)); await ctxp.keyboard.press('Enter'); await ctxp.waitForTimeout(1500);
    const all = await ctxp.evaluate(() => [window.__cls, window.__shifts]);
    C(`CLS ${w}x${h}: load ${load[0].toFixed(4)}, after a guess ${all[0].toFixed(4)}`, all[0] < 0.1, all[1]);
    await ctxp.context().close();
  }

  // 6. axe: idle, mid-game, win, loss, at 1280 and 390, light and dark.
  const STATES = { idle: [], mid: [wrong(0), wrong(1), wrong(2)], win: [wrong(0), ANS], loss: [0, 1, 2, 3, 4, 5].map(wrong) };
  for (const scheme of ['light', 'dark']) for (const [w, h] of [[1280, 800], [390, 844]]) for (const [name, g] of Object.entries(STATES)) {
    const p = await open({ w, h, scheme, storage: store(g) });
    if (name === 'win' || name === 'loss') await p.waitForSelector('#red-result-h');
    await p.addScriptTag({ path: AXE });
    let v = await p.evaluate(async () => (await axe.run(document)).violations.map((x) => `${x.id}(${x.impact}) x${x.nodes.length}: ${x.nodes[0].target.join(' ')}`));
    // and with How to play and the search row open
    if (name === 'idle') {
      await p.click('#red-how-btn');
      if (await p.evaluate(() => !!document.getElementById('search-toggle').offsetParent)) await p.click('#search-toggle');
      v = v.concat(await p.evaluate(async () => (await axe.run(document)).violations.map((x) => `open: ${x.id}(${x.impact}) x${x.nodes.length}: ${x.nodes[0].target.join(' ')}`)));
    }
    C(`axe ${scheme} ${w} ${name}: 0 violations`, !v.length && !p.errors.length, v.concat(p.errors));
    await p.context().close();
  }

  L.summary(); await browser.close(); server.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
