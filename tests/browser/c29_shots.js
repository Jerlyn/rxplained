// node tests/browser/c29_shots.js [root] [label]: idle Redacted screenshots and fold measurements, in .out/.
const L = require('./lib'); const fs = require('fs');
const [root = L.ROOT, label = 'current'] = process.argv.slice(2);
const P = require(root + '/data/puzzles.json').puzzles;
const dec = (s) => Buffer.from(s, 'base64').toString();
const n8 = P.findIndex((p) => dec(p.answer).length === 8) + 1, n3 = P.findIndex((p) => dec(p.answer).length === 3) + 1;
const dateOf = (n) => new Date(2026, 11, n, 12);
(async () => {
  const { server, browser, B } = await L.start(8500 + Math.floor(Math.random() * 300), root);
  const out = [];
  for (const [w, h] of [[1280, 800], [390, 844], [375, 667]]) for (const [n, len] of [[n8, 8], [n3, 3]]) for (const consent of ['denied', null]) {
    const p = await L.page(browser, { w, h, consent });
    await p.clock.setFixedTime(dateOf(n)); await p.go(`${B}/play/redacted/?n=${n}`); await p.waitForSelector('.red-text');
    const m = await p.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; };
      const fixedBottom = [...document.querySelectorAll('#consent-banner, .install-banner, #update-note, .lensbar, .site-footer-fixed')].filter((e) => e.offsetParent !== null || getComputedStyle(e).position === 'fixed').map((e) => e.getBoundingClientRect()).filter((b) => b.height > 0 && b.bottom >= innerHeight - 1).map((b) => b.top);
      const visibleBottom = Math.min(innerHeight, ...fixedBottom);
      const order = [...document.querySelectorAll('main h1, .red-meta, .red-clue, .red-legend, #red-board, #red-letters, #red-form, #red-result, #red-collection')].map((e) => e.id || e.className.split(' ')[0] || e.tagName);
      const tile = document.querySelector('#red-board .tile'); const tb = tile.getBoundingClientRect();
      return { order, h1: r('main h1'), meta: r('.red-meta'), clue: r('.red-clue'), clueText: r('.red-text'), legend: r('.red-legend'), board: r('#red-board'), form: r('#red-form'), input: r('#red-input'), visibleBottom, innerHeight, tile: [Math.round(tb.width * 10) / 10, Math.round(tb.height * 10) / 10], sw: document.documentElement.scrollWidth - innerWidth };
    });
    const tag = `${label}-${w}x${h}-${len}l${consent ? '' : '-banner'}`;
    await p.screenshot({ path: `${L.OUT}/${tag}.png` });
    if (consent) await p.screenshot({ path: `${L.OUT}/${tag}-full.png`, fullPage: true });
    out.push({ tag, n, ...m, clueTextBelowFold: m.clueText[0] + 20 > m.visibleBottom ? m.clueText[0] + 20 - m.visibleBottom : 0 });
    await p.context().close();
  }
  fs.writeFileSync(`${L.OUT}/${label}.json`, JSON.stringify(out, null, 1));
  for (const o of out) console.log(o.tag, '#' + o.n, 'clueText', o.clueText, 'visibleBottom', o.visibleBottom, 'firstLineBelowFoldBy', o.clueTextBelowFold, 'board', o.board, 'form', o.form, 'tile', o.tile, 'sw', o.sw);
  console.log('ORDER', out[0].order.join(' > '));
  await browser.close(); server.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
