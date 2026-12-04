const L = require('./lib');
(async () => {
  const { server, browser, B } = await L.start(8272); const C = L.check;
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    const p = await L.page(browser, { w, h }); await p.go(B + '/'); const T = `[${w}] `;
    const st = () => p.evaluate(() => { const a = document.activeElement; const f = a.closest && a.closest('[data-search]'); if (!f) return { id: a.id }; const l = f.querySelector('[role=listbox]'); const opts = [...l.children]; const act = opts.find((o) => o.id === a.getAttribute('aria-activedescendant'));
      return { id: a.id, value: a.value, expanded: a.getAttribute('aria-expanded'), n: opts.length, hidden: l.hidden, act: act ? opts.indexOf(act) : -1, sel: opts.filter((o) => o.getAttribute('aria-selected') === 'true').length, outline: act ? getComputedStyle(act).boxShadow.includes('inset') : null, enter: act ? getComputedStyle(act.querySelector('.opt-enter')).visibility : null, status: f.querySelector('[role=status]').textContent, first: opts[0] && opts[0].textContent.trim().slice(0, 40), scrollY: Math.round(scrollY) }; });
    const attrs = await p.$eval('#hero-search', (i) => [i.getAttribute('role'), i.getAttribute('aria-expanded'), i.getAttribute('aria-controls'), i.getAttribute('aria-autocomplete'), !!document.getElementById(i.getAttribute('aria-controls')), i.placeholder]);
    C(T + 'combobox attributes', attrs.slice(0, 5).join() === 'combobox,false,hero-search-list,list,true', attrs);
    await p.keyboard.press('/'); C(T + '"/" focuses hero search when on screen', (await st()).id === 'hero-search');
    await p.keyboard.type('fair', { delay: 30 }); await p.waitForTimeout(300); let s = await st();
    C(T + 'typing opens list; count announced', s.expanded === 'true' && s.n >= 1 && /matching terms?\. Use up and down arrows to review\./.test(s.status) && s.first.startsWith('Fair Balance'), [s.n, s.status, s.first]);
    await p.fill('#hero-search', 'er'); await p.waitForTimeout(300); s = await st(); C(T + 'capped result count wording', s.n === 8 && /^Showing 8 of \d+ matching terms\./.test(s.status), s.status);
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); s = await st();
    C(T + 'ArrowDown x2 -> second option, one selected, inset outline + Enter glyph', s.act === 1 && s.sel === 1 && s.outline && s.enter === 'visible' && s.id === 'hero-search', s);
    await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowUp'); C(T + 'ArrowUp wraps to last', (await st()).act === 7);
    await p.keyboard.press('ArrowDown'); C(T + 'ArrowDown wraps to first', (await st()).act === 0);
    await p.keyboard.press('Escape'); s = await st(); C(T + 'Escape closes list, keeps text', s.expanded === 'false' && s.hidden && s.value === 'er' && s.act === -1, s);
    await p.keyboard.press('Alt+ArrowDown'); s = await st(); C(T + 'Alt+Down reopens without choosing', s.expanded === 'true' && s.act === -1);
    await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); s = await st(); C(T + 'second Escape clears field', s.value === '' && s.hidden, s);
    await p.keyboard.type('kol'); await p.waitForTimeout(200); await p.mouse.click(5, h - 5); await p.waitForTimeout(100);
    C(T + 'outside click closes', await p.$eval('#hero-search', (i) => i.getAttribute('aria-expanded') === 'false' && document.getElementById('hero-search-list').hidden));
    await p.focus('#hero-search'); await p.fill('#hero-search', 'fair balance'); await p.keyboard.press('ArrowDown');
    await Promise.all([p.waitForURL('**/term/fair-balance/'), p.keyboard.press('Enter')]); await p.ready();
    C(T + 'Enter opens active option; H1 focused on arrival', await p.evaluate(() => document.activeElement.tagName === 'H1'), await p.evaluate(() => document.activeElement.textContent));
    await p.go(B + '/'); C(T + 'first visit leaves focus on body (skip link first)', await p.evaluate(() => document.activeElement === document.body));
    await p.focus('#hero-search'); await p.keyboard.type('boxed'); await Promise.all([p.waitForURL('**/browse/?q=boxed'), p.keyboard.press('Enter')]); await p.ready(); await p.waitForTimeout(200);
    C(T + 'Enter with no active option submits query to Browse', await p.evaluate(() => document.getElementById('main-search-input').value === 'boxed' && document.querySelectorAll('#terms-container > li').length >= 1), await p.$eval('#results-count-text', (e) => e.textContent));
    // compact header search on Home
    await p.go(B + '/');
    const vis = () => p.evaluate(() => getComputedStyle(document.getElementById('header-search-form')).visibility);
    const before = await vis(); const heroTop = await p.$eval('.search-hero', (e) => e.getBoundingClientRect().top + scrollY);
    await p.evaluate((y) => scrollTo(0, y + 200), heroTop); await p.waitForTimeout(400); const after = await vis(); const y1 = await p.evaluate(() => scrollY); await p.waitForTimeout(400); const y2 = await p.evaluate(() => scrollY);
    C(T + 'header search hidden at top, appears after hero scrolls away, no jump', before === 'hidden' && after === 'visible' && y1 === y2 && y1 === Math.round(heroTop + 200), [before, after, y1, y2, Math.round(heroTop + 200)]);
    await p.keyboard.press('/'); await p.waitForTimeout(200); const y3 = await p.evaluate(() => scrollY); s = await st();
    C(T + '"/" focuses header search after scroll, page stays put', s.id === 'header-search' && y3 === y2, [s.id, y3, y2]);
    await p.keyboard.type('mlr'); await p.waitForTimeout(300); s = await st(); C(T + 'header combobox works', s.expanded === 'true' && s.first.startsWith('MLR'), [s.first, s.status]);
    await p.screenshot({ path: `${L.OUT}/combobox-${w}.png` });
    await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); const y4 = await p.evaluate(() => scrollY); C(T + 'Tab closes list; tabbing through header does not scroll', (await p.$eval('#header-search-list', (l) => l.hidden)) && y4 === y2, [y4, y2]);
    await p.evaluate(() => scrollTo(0, 0)); await p.waitForTimeout(400); C(T + 'header search hides again at top', (await vis()) === 'hidden');
    // Cmd+K
    await p.keyboard.press('Meta+k'); C(T + 'Cmd+K opens palette', await p.evaluate(() => document.activeElement.id === 'cmd-k-input' && !document.getElementById('cmd-k-modal').classList.contains('hidden')));
    await p.keyboard.press('/'); C(T + '"/" types into palette, no focus steal', await p.evaluate(() => document.activeElement.id === 'cmd-k-input' && document.activeElement.value === '/'));
    await p.keyboard.press('Escape'); C(T + 'Escape closes palette', await p.$eval('#cmd-k-modal', (m) => m.classList.contains('hidden')));
    await p.keyboard.press('Control+k'); await p.keyboard.type('reminder ad'); await Promise.all([p.waitForURL('**/term/reminder-ad/'), p.keyboard.press('Enter')]); await p.ready(); C(T + 'Ctrl+K + Enter opens term page', true);
    await p.keyboard.press('/'); C(T + '"/" on term page focuses header search', (await st()).id === 'header-search');
    // Browse: header submit filters in place; Cmd+K jumps to row
    await p.go(B + '/browse/'); await p.focus('#header-search'); await p.keyboard.type('qui tam'); await p.keyboard.press('Enter'); await p.waitForTimeout(300);
    C(T + 'Browse: header search submit filters in place', await p.evaluate(() => location.search === '?q=qui+tam' && document.activeElement.id === 'main-search-input' && document.querySelector('#terms-container > li').id === 'term-fca-false-claims-act'), await p.evaluate(() => [location.search, document.activeElement.id]));
    await p.keyboard.press('Meta+k'); await p.keyboard.type('orphan-drug'); await p.keyboard.press('Enter'); await p.waitForTimeout(700);
    const row = await p.evaluate(() => { const li = [...document.querySelectorAll('li.row.is-open')][0]; const r = li && li.getBoundingClientRect(); return { id: li && li.id, focus: document.activeElement.closest('li') === li, top: r && Math.round(r.top), head: Math.round(document.getElementById('site-header').getBoundingClientRect().bottom), bar: document.getElementById('lensbar').hidden ? 0 : Math.round(document.getElementById('lensbar').getBoundingClientRect().bottom), vh: innerHeight }; });
    C(T + 'Browse: Cmd+K opens, focuses and shows the row clear of header/lens bar', /orphan-drug/.test(row.id) && row.focus && row.top >= Math.max(row.head, row.bar) - 1 && row.top < row.vh - 60, row);
    if (p.errors.length) console.log(p.errors);
    await p.context().close();
  }
  L.summary(); await browser.close(); server.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
