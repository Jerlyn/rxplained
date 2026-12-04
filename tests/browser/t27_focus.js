// Real Tab / Shift+Tab: every focused element must be clear of the sticky header, docked lens bar and banner, and show a ring.
const L = require('./lib');
const probe = () => {
  const el = document.activeElement; if (!el || el === document.body) return null;
  const inPinned = el.closest('#site-header, #lensbar, #consent-banner, #install-banner, .skip-link, #back-to-top, #toast-container');
  const box = (el.matches('a.stretch') ? el.closest('.card') : el).getBoundingClientRect();
  const header = document.getElementById('site-header'); const bar = document.getElementById('lensbar'); const hs = document.getElementById('header-search-form');
  let top = getComputedStyle(header).position === 'sticky' ? header.getBoundingClientRect().bottom : 0;
  if (getComputedStyle(hs).position === 'absolute' && getComputedStyle(hs).visibility === 'visible') top = Math.max(top, hs.getBoundingClientRect().bottom);
  if (!bar.hidden && getComputedStyle(bar).display !== 'none') top = Math.max(top, bar.getBoundingClientRect().bottom);
  const banner = document.getElementById('consent-banner'); const bottom = banner.offsetHeight ? banner.getBoundingClientRect().top : innerHeight;
  const tall = box.height > bottom - top - 8;
  const ringEl = el.matches('a.stretch') ? el.closest('.card') : el; const cs = getComputedStyle(ringEl);
  const name = `${el.tagName.toLowerCase()}#${el.id}.${String(el.className).split(' ')[0]} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 28)}"`;
  let hidden = false, partial = false;
  if (!inPinned) { partial = !tall && (box.top < top - 1 || box.bottom > bottom + 1); hidden = box.bottom <= top + 1 || box.top >= bottom - 1; }
  else { const r = el.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); hidden = !(hit && (el === hit || el.contains(hit))) && !el.matches('.skip-link'); }
  return { name, hidden, partial, ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) >= 3, color: cs.outlineColor, box: [Math.round(box.top), Math.round(box.bottom)], lim: [Math.round(top), Math.round(bottom)] };
};
(async () => {
  const { server, browser, B } = await L.start(8271);
  const cases = [['/', 1280, 800, 'denied', 90], ['/', 390, 844, 'denied', 90], ['/', 390, 844, null, 90], ['/browse/', 1280, 800, 'denied', 130], ['/browse/', 390, 700, null, 120], ['/term/fair-balance/', 390, 600, 'denied', 40], ['/saved/', 320, 568, 'denied', 40],
    ['/play/', 390, 600, null, 25], ['/play/redacted/', 1280, 600, 'denied', 40, 'lost'], ['/play/redacted/', 390, 600, null, 40, 'lost'], ['/play/redacted/', 320, 568, 'denied', 40, 'lost'], ['/play/redacted/', 390, 600, null, 30], ['/play/study/', 390, 600, null, 25, 'reveal'], ['/play/pitch/', 390, 560, null, 25, 'answer'], ['/play/pitch/', 390, 560, null, 25, 'answer-next']];
  for (const [path, w, h, consent, steps, act] of cases) {
    const p = await L.page(browser, { w, h, consent, storage: { 'rxplained:saved-terms': '["fair-balance","kol-key-opinion-leader","boxed-warning","reminder-ad"]' } });
    await p.go(B + path);
    if (act === 'lost') { for (let k = 0; k < 6; k++) { await p.fill('#red-input', 'ZZZ'.slice(0, await p.$eval('#red-input', (i) => i.maxLength)).padEnd(await p.$eval('#red-input', (i) => i.maxLength), 'Z')); await p.focus('#red-input'); await p.keyboard.press('Enter'); await p.waitForTimeout(60); } await p.reload(); await p.ready(); await p.waitForTimeout(300); }
    if (act === 'reveal') { await p.click('#study-reveal'); await p.reload(); await p.ready(); }
    if (act === 'answer') { await p.click('.choice >> nth=0'); await p.evaluate(() => { document.activeElement.blur(); scrollTo(0, 0); document.body.tabIndex = -1; document.body.focus(); document.body.removeAttribute('tabindex'); }); }
    if (act === 'answer-next') { await p.click('.choice >> nth=0'); await p.waitForTimeout(150); }
    const bad = []; let first = null; let forward = 0, back = 0; const rings = new Set(); let docked = false;
    for (let i = 0; i < steps; i++) { await p.keyboard.press('Tab'); await p.waitForTimeout(200); const r = await p.evaluate(probe); if (!r) break; forward++; if (!first) first = r.name; rings.add(r.color); if (!r.ring) bad.push(['noring', r.name]); if (r.hidden || r.partial) bad.push(['fwd', r.name, r.box, r.lim]);
      if (path.startsWith('/browse') && i === 60) await p.keyboard.press('Enter'); // expand a row mid-way
    }
    docked = await p.evaluate(() => !document.getElementById('lensbar').hidden);
    for (let i = 0; i < forward + 4; i++) { await p.keyboard.press('Shift+Tab'); await p.waitForTimeout(200); const r = await p.evaluate(probe); if (!r) break; back++; if (!r.ring) bad.push(['noring', r.name]); if (r.hidden || r.partial) bad.push(['back', r.name, r.box, r.lim]); }
    L.check(`focus ${path} ${w}x${h} banner=${consent ? 'no' : 'yes'}: ${forward} Tab, ${back} Shift+Tab, dock seen=${docked}`, bad.length === 0 && (act === 'answer-next' ? !!first : first.includes('skip-link')), bad.length ? bad.slice(0, 8) : `first="${first}" ring ${[...rings].join('/')}`);
    if (p.errors.length) console.log(p.errors);
    await p.context().close();
  }
  L.summary(); await browser.close(); server.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
