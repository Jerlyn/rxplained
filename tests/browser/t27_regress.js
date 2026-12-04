const L = require('./lib'); const fs = require('fs');
const terms = JSON.parse(fs.readFileSync(L.ROOT + '/data/terms.json'));
const sl = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
(async () => {
  const { server, browser, B } = await L.start(8275); const C = L.check;
  let p = await L.page(browser, {});
  // ---- old links
  const adc = sl(terms.find((t) => t.term.startsWith('ADC (')).term);
  for (const [from, want] of [['/#term=fair-balance', 'fair-balance'], ['/index.html#term=fair-balance', 'fair-balance'], ['/browse/#term=kol-key-opinion-leader', 'kol-key-opinion-leader'], ['/#term=art-directors-club', adc], ['/#term=skinny-label', 'label-carve-out-skinny-label'], ['/#term=adc-antibody-drug-conjugate', adc], ['/term/adc-antibody-drug-conjugate/', adc], ['/term/x-height/', 'x-height'], ['/#term=' + sl(terms.find((t) => t.term.startsWith('"')).term), sl(terms.find((t) => t.term.startsWith('"')).term)]]) {
    await p.goto(B + from); await p.waitForURL('**/term/' + want + '/', { timeout: 8000 }).catch(() => {}); await p.ready().catch(() => {});
    const u = await p.evaluate(() => location.pathname + location.search + location.hash);
    C(`old link ${from}`, u === `/term/${want}/`, u);
  }
  await p.go(B + '/term/fair-balance/'); await p.goBack().catch(() => {});
  await p.go(B + '/'); await p.goto(B + '/#term=orphan-drug'); await p.waitForURL('**/term/orphan-drug/'); C('hash typed on an already-open page resolves', true);
  await p.goto(B + '/about/'); await p.goto(B + '/#term=reminder-ad'); await p.waitForURL('**/term/reminder-ad/'); await p.goBack(); await p.waitForTimeout(600); C('Back after an old-link redirect leaves it (no redirect loop)', (await p.evaluate(() => location.pathname)) === '/about/', await p.evaluate(() => location.href));
  for (const path of ['/#term=not-a-real-term', '/browse/#term=not-a-real-term']) {
    await p.goto(B + '/about/'); await p.go(B + path); await p.waitForTimeout(200);
    C(`unknown slug on ${path} shows not-found toast and the page still works`, await p.evaluate(() => /Couldn't find that term/.test(document.getElementById('toast-container').textContent) && document.querySelectorAll('h1').length === 1 && (location.pathname === '/' ? document.getElementById('wotd-term-title').textContent !== '—' : document.querySelectorAll('#terms-container > li').length === window.app.terms.length)));
  }
  // every slug and alias
  const statuses = await p.evaluate(async (slugs) => { let bad = []; for (let i = 0; i < slugs.length; i += 40) { await Promise.all(slugs.slice(i, i + 40).map(async (s) => { const r = await fetch('/term/' + s + '/'); const h = await r.text(); if (r.status !== 200 || !h.includes(`rel="canonical" href="https://rxplained.com/term/${s}/"`)) bad.push(s); })); } return bad; }, terms.map((t) => sl(t.term)));
  C(`all ${terms.length} term pages: 200 with matching canonical`, statuses.length === 0, statuses.slice(0, 5));
  const alias = await p.evaluate(() => { let n = 0, bad = []; for (const t of window.app.terms) for (const a of t.aliases || []) { n++; const s = window.app.slugify(a); const f = window.app.terms.find((x) => window.app.slugify(x.term) === s || (x.aliases || []).some((y) => window.app.slugify(y) === s)); if (f !== t) bad.push(a + ' -> ' + (f && f.term)); } return { n, bad }; });
  C(`all ${alias.n} alias slugs resolve to their own term`, alias.bad.length === 0, alias.bad.slice(0, 5));
  // no-JS term page
  const nojs = await browser.newContext({ javaScriptEnabled: false }); const q = await nojs.newPage(); await q.goto(B + '/term/fair-balance/');
  C('term page readable without JavaScript', (await q.textContent('.pane-real p')).startsWith('Risk information') && (await q.$$('.card a.stretch')).length === 3); await nojs.close();
  await p.context().close();

  // ---- Browse filters, sort, search
  for (const [w, h] of [[1280, 800], [390, 844]]) {
    const T = `[${w}] `; p = await L.page(browser, { w, h }); await p.goto(B + '/browse/');
    await p.waitForFunction(() => document.querySelectorAll('#terms-container > li').length);
    const immediate = await p.$eval('#results-count-text', (e) => e.textContent); await p.waitForTimeout(200);
    const later = await p.$eval('#results-count-text', (e) => [e.textContent, e.getAttribute('role')]);
    C(T + 'count region empty at render, filled shortly after', immediate === '' && later[0] === `Showing ${terms.length} matching terms.` && later[1] === 'status', [immediate, later]);
    C(T + 'rows collapsed, bodies not built, content-visibility set', await p.evaluate(() => [...document.querySelectorAll('.row-body')].every((b) => b.hidden && !b.firstChild) && getComputedStyle(document.querySelector('.row')).contentVisibility === 'auto'));
    const names = () => p.$$eval('#terms-container .row-name', (e) => e.map((x) => x.textContent));
    const cmp = await p.evaluate(() => window.app.terms.map((t) => t.term.replace(/^"([^"]+)"/, '$1')).sort((a, b) => 0));
    let n = await names(); const az = n.length === terms.length;
    await p.selectOption('#sort-select', 'za'); const z = await names(); await p.selectOption('#sort-select', 'random'); const r = await names(); await p.selectOption('#sort-select', 'az'); const n2 = await names();
    C(T + 'sort A-Z, Z-A, Random', az && z[0] === n[n.length - 1] && z[z.length - 1] === n[0] && r.join() !== n.join() && r.length === n.length && n2.join() === n.join(), [n[0], z[0]]);
    // pills keep focus and scroll
    await p.focus('[data-cat-id="Legal Says"]'); await p.evaluate(() => scrollBy(0, 120)); await p.waitForTimeout(250); const y0 = await p.evaluate(() => Math.round(scrollY));
    await p.keyboard.press('Enter'); await p.waitForTimeout(250);
    let s = await p.evaluate(() => ({ f: document.activeElement.dataset.catId, pressed: document.activeElement.getAttribute('aria-pressed'), y: Math.round(scrollY), n: document.querySelectorAll('#terms-container > li').length, msg: document.getElementById('results-count-text').textContent, url: location.search }));
    C(T + 'category pill keeps focus + scroll, filters, updates URL', s.f === 'Legal Says' && s.pressed === 'true' && s.y === y0 && s.n === 60 && s.msg === 'Showing 60 matching terms in Legal Says.' && s.url === '?cat=Legal+Says', [y0, s]);
    await p.focus('[data-letter="X"]'); await p.waitForTimeout(250); const y1 = await p.evaluate(() => Math.round(scrollY)); await p.keyboard.press('Space'); await p.waitForTimeout(300);
    s = await p.evaluate(() => ({ f: document.activeElement.dataset.letter, y: Math.round(scrollY), n: document.querySelectorAll('#terms-container > li').length, empty: !document.getElementById('empty-state').classList.contains('hidden'), msg: document.getElementById('empty-state-msg').textContent }));
    C(T + 'letter with no result: focus + scroll held, empty state', s.f === 'X' && s.y === y1 && s.n === 0 && s.empty && s.msg === 'No Legal Says terms start with X.', [y1, s]);
    await p.keyboard.press('Space'); await p.waitForTimeout(250); await p.click('[data-letter="F"]'); await p.waitForTimeout(250);
    s = await p.evaluate(() => ({ f: document.activeElement.dataset.letter, names: [...document.querySelectorAll('.row-name')].map((x) => x.textContent), url: location.search }));
    C(T + 'A to Z + category combine and toggle off', s.f === 'F' && s.names.length > 1 && s.names.every((x) => x.startsWith('F')) && s.url === '?cat=Legal+Says&l=F', s.url);
    await p.reload(); await p.ready(); C(T + 'filters restored from URL', await p.evaluate(() => document.querySelector('[data-letter="F"]').getAttribute('aria-pressed') === 'true' && document.querySelector('[data-cat-id="Legal Says"]').getAttribute('aria-pressed') === 'true'));
    await p.click('[data-cat-id="all"]'); await p.click('[data-letter="F"]'); await p.click('[data-letter="#"]'); await p.waitForTimeout(200); C(T + '"#" lists number-led terms', (await names()).every((x) => /^\d/.test(x))); await p.click('[data-letter="#"]');
    await p.goto(B + '/browse/?cat=Doctor%20Speak'); await p.ready(); C(T + 'shelf link pre-selects category', (await names()).length === 109);
    await p.click('[data-cat-id="all"]');
    // filter field: alias, ranking, no-match, clear, see-all
    await p.fill('#main-search-input', 'eDetail'); await p.waitForTimeout(250); C(T + 'filter matches alias (eDetail -> Visual Aid)', (await names()).slice(0, 2).includes('Visual Aid'));
    await p.fill('#main-search-input', 'KOL'); await p.waitForTimeout(250); C(T + 'ranking keeps acronym first', (await names())[0].startsWith('KOL'));
    await p.click('[data-cat-id="Money Talk"]'); await p.fill('#main-search-input', 'fair balance'); await p.waitForTimeout(250);
    C(T + 'hidden-by-category empty state offers all categories', await p.isVisible('#empty-clear-cat-btn')); await p.click('#empty-clear-cat-btn'); await p.waitForTimeout(250); C(T + '… and it works, keeping the query', (await names())[0] === 'Fair Balance' && (await p.inputValue('#main-search-input')) === 'fair balance');
    await p.fill('#main-search-input', 'zzzzqqq'); await p.waitForTimeout(250); C(T + 'no-match state', await p.isVisible('#empty-submit-btn')); await p.click('#reset-filters-btn'); await p.waitForTimeout(200); C(T + 'Reset All Filters restores list, focus on filter', (await names()).length === terms.length && await p.evaluate(() => document.activeElement.id === 'main-search-input'));
    await p.fill('#main-search-input', 'boxed'); await p.waitForTimeout(250); await p.click('#clear-search-btn'); C(T + 'clear button', (await p.inputValue('#main-search-input')) === '' && (await names()).length === terms.length);
    // rows: expand, keyboard, chips
    const btn = p.locator('#term-fair-balance .row-btn'); await btn.focus(); await p.keyboard.press('Enter');
    C(T + 'row expands by keyboard and builds body', (await btn.getAttribute('aria-expanded')) === 'true' && (await p.textContent('#body-fair-balance .pane-real p')).startsWith('Risk information'));
    await p.keyboard.press('Enter'); C(T + 'row collapses', (await btn.getAttribute('aria-expanded')) === 'false'); await p.keyboard.press('Enter');
    const chip = p.locator('#body-fair-balance .related-chip').first(); const slug = await chip.getAttribute('data-related-slug'); await chip.click(); await p.waitForTimeout(700);
    C(T + 'related chip on Browse jumps to that row', await p.evaluate((s2) => location.pathname === '/browse/' && document.getElementById('term-' + s2).classList.contains('is-open') && document.activeElement.closest('li').id === 'term-' + s2, slug), slug);
    // save
    await p.click(`#body-${slug} [data-action="save"]`); await p.waitForTimeout(150);
    C(T + 'Save updates button, header count, pill, storage', await p.evaluate((s2) => document.querySelector(`#body-${s2} [data-action="save"]`).getAttribute('aria-pressed') === 'true' && document.getElementById('saved-count').textContent === '1' && document.querySelector('[data-cat-id="saved"] .pill-count').textContent === '1' && localStorage.getItem('rxplained:saved-terms') === JSON.stringify([s2]) && /Saved/.test(document.getElementById('toast-container').textContent), slug));
    await ctxPerm(p, B);
    await p.click(`#body-${slug} [data-action="share"]`); await p.waitForTimeout(150);
    C(T + 'Copy Dose Link copies the term page URL', (await p.evaluate(() => navigator.clipboard.readText())) === `${B}/term/${slug}/`);
    await p.click('[data-cat-id="saved"]'); await p.waitForTimeout(200); await p.click(`#term-${slug} .row-btn`).catch(() => {});
    if (!(await p.isVisible(`#body-${slug} [data-action="save"]`))) await p.click(`#term-${slug} .row-btn`);
    await p.focus(`#body-${slug} [data-action="save"]`); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
    C(T + 'unsaving the last item in Saved pill: empty state, focus not lost', await p.evaluate(() => document.activeElement.id === 'reset-filters-btn' && /No saved terms yet/.test(document.getElementById('empty-state-msg').textContent)), await p.evaluate(() => document.activeElement.id));

    // ---- Saved page
    await p.evaluate(() => localStorage.setItem('rxplained:saved-terms', '["fair-balance","reminder-ad","orphan-drug"]')); await p.go(B + '/saved/'); await p.waitForTimeout(200);
    C(T + 'Saved page lists saved cards with count', (await p.$$('#saved-grid > article')).length === 3 && (await p.textContent('#saved-status')) === '3 saved terms.' && (await p.textContent('#saved-count')) === '3');
    await p.focus('#saved-grid article:nth-child(2) .save-btn'); await p.keyboard.press('Enter'); await p.waitForTimeout(200);
    C(T + 'unsave on Saved: card removed, focus moves to neighbour', await p.evaluate(() => document.querySelectorAll('#saved-grid > article').length === 2 && document.activeElement.matches('#saved-grid article:nth-child(2) .save-btn')));
    await p.mouse.click(...await p.$eval('#saved-grid article p', (e) => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.x + 5, r.y + 5]; })); await p.waitForURL('**/term/**'); C(T + 'stretched link: clicking card text opens term', true);
    await p.go(B + '/saved/'); await p.click('#study-saved-btn'); await p.waitForURL('**/play/study/?src=saved'); await p.ready(); C(T + 'Study saved terms opens saved deck', await p.evaluate(() => document.getElementById('study-deck').value === 'saved' && /2 cards left/.test(document.getElementById('study-position').textContent)));
    await p.keyboard.press('Escape'); await p.waitForURL('**/saved/'); C(T + 'Escape returns to Saved', true);

    // ---- term page actions
    await p.go(B + '/term/fair-balance/'); const sb = '.term-body [data-save-slug]'; const before = await p.getAttribute(sb, 'aria-pressed'); await p.click(sb); C(T + 'term page Save toggles', before === 'true' && (await p.getAttribute(sb, 'aria-pressed')) === 'false');
    await p.evaluate(() => { window.__spoke = null; speechSynthesis.speak = (u) => { window.__spoke = u.text; }; }); await p.click('[data-action="speak"]'); C(T + 'Listen speaks term + official definition', await p.evaluate(() => /^Fair Balance\. Risk information/.test(window.__spoke)));
    // ---- Word of the Day
    await p.go(B + '/'); const t1 = await p.textContent('#wotd-term-title'); let changed = false; for (let i = 0; i < 4 && !changed; i++) { await p.click('#random-wotd-btn'); changed = (await p.textContent('#wotd-term-title')) !== t1; } C(T + 'Shuffle changes Word of the Day', changed);
    await p.click('#wotd-bookmark-btn'); const pressed = await p.getAttribute('#wotd-bookmark-btn', 'aria-pressed'); await p.click('#wotd-bookmark-btn'); C(T + 'Word of the Day save toggles', pressed === 'true' && (await p.getAttribute('#wotd-bookmark-btn', 'aria-pressed')) === 'false');
    const href = await p.getAttribute('#wotd-related .related-chip', 'href'); await p.click('#wotd-related .related-chip'); await p.waitForURL('**' + href.replace('./', '/')); C(T + 'related chip click-through from Home', true);
    await p.go(B + '/'); await p.click('.card.shelf a.stretch'); await p.waitForURL('**/browse/?cat=**'); C(T + 'shelf card opens Browse category', true);
    await p.go(B + '/'); await p.click('.chip >> text=MLR'); await p.waitForURL('**/term/mlr-medical-legal-review/'); C(T + 'popular chip opens term', true);

    // ---- Submit modal
    for (const [path, sel] of [['/', '#open-submit-footer'], ['/term/orphan-drug/', w >= 900 ? '#open-submit' : '#open-submit-footer'], ['/browse/?q=zzzzqqq', '#empty-submit-btn'], ['/about/', '#page-view [data-open-submit]']]) {
      await p.go(B + path); await p.focus(sel); await p.keyboard.press('Enter');
      const open = await p.evaluate(() => !document.getElementById('submit-modal').classList.contains('hidden') && document.activeElement.id === 'close-submit-modal');
      await p.keyboard.press('Shift+Tab'); const wrapBack = await p.evaluate(() => document.activeElement.type === 'submit'); await p.keyboard.press('Tab'); const wrap = await p.evaluate(() => document.activeElement.id === 'close-submit-modal');
      await p.keyboard.press('Escape'); const back = await p.evaluate((s2) => document.getElementById('submit-modal').classList.contains('hidden') && document.activeElement.matches(s2), sel);
      C(T + `Submit modal from ${sel} on ${path}: open, trap, Escape, focus restored`, open && wrapBack && wrap && back, [open, wrapBack, wrap, back]);
    }
    if (w < 900) C(T + 'header Submit hidden below 900px', !(await p.isVisible('#open-submit')));
    let posted = null; await p.route('https://formspree.io/**', (route) => { posted = route.request().method(); route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' }); });
    await p.go(B + '/'); await p.click('#open-submit-footer'); await p.fill('#form-term', 'Test'); await p.fill('#form-playful', 'a'); await p.fill('#form-real', 'b'); await p.selectOption('#form-cat', 'Legal Says'); await p.click('#submit-form button[type=submit]'); await p.waitForTimeout(500);
    C(T + 'Submit posts (mocked) and confirms', posted === 'POST' && await p.evaluate(() => /Thanks/.test(document.getElementById('toast-container').textContent) && document.getElementById('submit-modal').classList.contains('hidden')));

    // ---- Study (its own page now; the full flow is in t27.js)
    await p.go(B + '/term/orphan-drug/'); await p.click('#open-study'); await p.waitForURL('**/play/study/'); await p.ready(); await p.waitForTimeout(150);
    C(T + 'header Study reaches the study page', await p.evaluate(() => document.activeElement.id === 'study-term' && document.getElementById('lensbar').hidden && document.querySelectorAll('h1').length === 1));
    await p.goBack(); await p.waitForURL('**/term/orphan-drug/'); C(T + 'browser Back returns', true); await p.ready();
    await p.go(B + '/browse/?cat=Legal+Says'); await p.click('#open-study'); await p.waitForURL('**/play/study/'); await p.ready(); await p.click('#study-close'); await p.waitForURL('**/browse/?cat=Legal+Says'); await p.ready(); C(T + 'Close from Study keeps Browse filters', (await names()).length === 60);
    // nav
    C(T + 'nav: aria-current on Browse; Play present', await p.evaluate(() => document.querySelector('.nav-link[aria-current="page"]').textContent.trim() === 'Browse' && [...document.querySelectorAll('.nav-link')].some((a) => a.textContent === 'Play')));
    await p.click('.nav-link >> text=Saved'); await p.waitForURL('**/saved/'); await p.ready(); C(T + 'internal navigation focuses the new H1', await p.evaluate(() => document.activeElement.tagName === 'H1'));
    await p.click('#logo-home'); await p.waitForURL(B + '/'); C(T + 'logo goes Home', true);
    await p.evaluate(() => scrollTo(0, 900)); await p.waitForTimeout(300); await p.click('#back-to-top'); await p.waitForTimeout(900); C(T + 'back to top', (await p.evaluate(() => scrollY)) < 5);
    const errs = p.errors.filter((e) => !/Failed to load resource/.test(e)); C(T + 'no script errors in the run', errs.length === 0, errs);
    await p.context().close();
  }
  // consent
  p = await L.page(browser, { consent: null }); await p.route('https://www.googletagmanager.com/**', (r) => r.fulfill({ body: '' })); await p.go(B + '/');
  C('consent banner shows once, no GA before choice', await p.isVisible('#consent-banner') && await p.evaluate(() => !window.gtag)); await p.click('#consent-decline'); await p.go(B + '/about/'); C('decline is remembered', !(await p.isVisible('#consent-banner')) && await p.evaluate(() => !window.gtag && getComputedStyle(document.documentElement).getPropertyValue('--banner-h') === '0px')); await p.context().close();
  L.summary(); await browser.close(); server.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
async function ctxPerm(p, B) { await p.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: B }); }
