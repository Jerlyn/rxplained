const L = require('./lib');
(async () => {
  const { server, browser, B } = await L.start(8274); const C = L.check;
  const state = (p) => p.evaluate(() => { const vis = (el) => !!el && getComputedStyle(el).display !== 'none'; const q = (s) => document.querySelector(s);
    const pane = q('#page-view .pair .pane-pitch'); const real = q('#page-view .pair .pane-real'); const a = document.activeElement;
    return { lens: document.body.dataset.lens, stored: localStorage.getItem('rx_lens'), pressed: [...document.querySelectorAll('[data-lens-btn][aria-pressed="true"]')].map((b) => b.dataset.lensBtn).join(), check: [...document.querySelectorAll('#page-view [data-lens-btn][aria-pressed="true"]')].map((b) => getComputedStyle(b, '::before').content).join(),
      p: vis(pane), r: vis(real), sideBySide: pane && real && vis(pane) && vis(real) ? Math.abs(pane.getBoundingClientRect().top - real.getBoundingClientRect().top) < 2 : null, sp: [...document.querySelectorAll('#page-view .s-p')].every(vis), sr: [...document.querySelectorAll('#page-view .s-r')].every(vis), dock: !document.getElementById('lensbar').hidden, focus: a.dataset.lensBtn ? (a.closest('#lensbar') ? 'dock:' : 'page:') + a.dataset.lensBtn : a.tagName, y: Math.round(scrollY) }; });
  for (const w of [1280, 900, 390]) {
    const T = `[${w}] `; const p = await L.page(browser, { w, h: 800 }); await p.go(B + '/'); let s = await state(p);
    C(T + 'fresh profile defaults to Both, nothing stored', s.lens === 'both' && s.stored === null && s.pressed === 'both,both', s);
    C(T + `Both: WOTD panels ${w > 900 ? 'side by side' : 'stacked'}`, s.p && s.r && s.sideBySide === (w > 900), s.sideBySide);
    C(T + 'group is labelled "Show me"; pressed button shows a checkmark', await p.evaluate(() => [...document.querySelectorAll('.lens[role=group]')].every((g) => document.getElementById(g.getAttribute('aria-labelledby')).textContent === 'Show me')) && s.check.includes('✓'), s.check);
    await p.focus('#page-view [data-lens-btn="reality"]'); await p.keyboard.press('Enter'); await p.waitForTimeout(100); const swapping = await p.evaluate(() => [document.body.classList.contains('lens-swap'), getComputedStyle(document.querySelector('#wotd .pane-real')).animationName]); await p.waitForTimeout(550); s = await state(p);
    C(T + 'hero: Reality by keyboard, panels and focus update, flip runs then clears', s.lens === 'reality' && s.stored === 'reality' && !s.p && s.r && s.focus === 'page:reality' && swapping[0] && swapping[1] === 'lensFlip' && !(await p.evaluate(() => document.body.classList.contains('lens-swap'))), [s.lens, s.focus, swapping]);
    await p.reload(); await p.ready(); s = await state(p); C(T + 'persists across reload', s.lens === 'reality' && s.pressed === 'reality,reality' && !s.p);
    await p.evaluate(() => scrollTo(0, document.querySelector('[data-lens-row]').getBoundingClientRect().bottom + scrollY + 200)); await p.waitForTimeout(500); s = await state(p);
    const geo = await p.evaluate(() => { const b = document.getElementById('lensbar'); return { top: Math.round(b.getBoundingClientRect().top), head: Math.round(document.getElementById('site-header').getBoundingClientRect().bottom), overlay: Math.round(document.getElementById('header-search-form').getBoundingClientRect().bottom), parentOk: b.previousElementSibling.id === 'site-header' && getComputedStyle(b).position === 'fixed' }; });
    C(T + 'dock appears under header (sibling, fixed)', s.dock && geo.parentOk && geo.top >= geo.head - 1 && (w > 640 ? true : geo.top >= geo.overlay - 1), geo);
    const y0 = s.y; await p.focus('#lensbar [data-lens-btn="pitch"]'); await p.waitForTimeout(200); const y1 = await p.evaluate(() => Math.round(scrollY)); C(T + 'focusing a docked button does not scroll', y1 === y0, [y0, y1]);
    await p.keyboard.press('Space'); await p.waitForTimeout(200); s = await state(p);
    C(T + 'dock: switch to Pitch updates everything, focus kept', s.lens === 'pitch' && s.pressed === 'pitch,pitch' && s.focus === 'dock:pitch' && s.p && !s.r && s.dock, s);
    await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(500); s = await state(p); C(T + 'dock hides at top; focus moves to the matching inline button', !s.dock && s.focus === 'page:pitch' && s.y === 0, s);
    await p.go(B + '/browse/'); await p.locator('.row-btn').first().click(); s = await state(p); C(T + 'Browse row obeys lens', s.p && !s.r);
    await p.click('#page-view [data-lens-btn="both"]'); await p.waitForTimeout(550); s = await state(p); C(T + 'Browse row Both layout', s.p && s.r && s.sideBySide === (w > 900) && (await p.$$('li.row.is-open')).length === 1, s.sideBySide);
    await p.go(B + '/term/fair-balance/'); s = await state(p); C(T + 'term page Both', s.p && s.r && s.sideBySide === (w > 900) && s.sp && !s.sr);
    await p.click('#page-view [data-lens-btn="reality"]'); await p.waitForTimeout(550); s = await state(p); C(T + 'term page Reality: panel and card snippets', !s.p && s.r && !s.sp && s.sr);
    await p.keyboard.press('Meta+k'); C(T + 'palette snippet obeys lens', await p.evaluate(() => getComputedStyle(document.querySelector('.cmd-snip .s-r')).display !== 'none' && getComputedStyle(document.querySelector('.cmd-snip .s-p')).display === 'none')); await p.keyboard.press('Escape');
    await p.goBack(); await p.waitForTimeout(600); C(T + 'Back (history) shows the current lens', await p.evaluate(() => document.body.dataset.lens === 'reality'));
    if (p.errors.length) console.log(p.errors); await p.context().close();
  }
  let p = await L.page(browser, { motion: 'reduce' }); await p.go(B + '/'); await p.click('#page-view [data-lens-btn="pitch"]');
  C('reduced motion: no flip class, no animation', await p.evaluate(() => !document.body.classList.contains('lens-swap') && getComputedStyle(document.querySelector('#wotd .pane-pitch')).animationName === 'none'));
  await p.hover('.card.shelf'); await p.waitForTimeout(200); C('reduced motion: card does not move on hover', await p.$eval('.card.shelf', (e) => getComputedStyle(e).transform === 'none')); await p.context().close();
  p = await L.page(browser, {}); await p.go(B + '/'); await p.hover('.card.shelf'); await p.waitForTimeout(300); C('motion allowed: hover lift and hard shadow', await p.$eval('.card.shelf', (e) => getComputedStyle(e).transform !== 'none' && getComputedStyle(e).boxShadow.includes('6px 6px')), await p.$eval('.card.shelf', (e) => getComputedStyle(e).boxShadow)); await p.context().close();
  const ctx = await browser.newContext({ serviceWorkers: 'block' }); await ctx.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
  p = await ctx.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); await p.goto(B + '/'); await p.waitForFunction(() => window.app && window.app.terms); await p.click('#page-view [data-lens-btn="pitch"]'); await p.click('#wotd-bookmark-btn'); const chosen = await p.evaluate(() => document.body.dataset.lens); await p.click('#open-study'); await p.waitForURL('**/play/study/'); await p.waitForSelector('#study-term:visible');
  C('storage blocked: lens, save and Study still work without errors', errs.length === 0 && chosen === 'pitch', errs); await ctx.close();
  L.summary(); await browser.close(); server.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
