// Release 28: upgrades from v60, v61, v62 and v63 with the day rolling over, and saved games
// (restored, discarded, legacy arrays, same-length replacements). Offline play at the end.
const L = require('./lib'); const { serve } = require('./server'); const { chromium } = require('playwright-core');
const S = `${__dirname}/.site`; const dec = (s) => Buffer.from(s, 'base64').toString();
const NOW = require(L.ROOT + '/data/puzzles.json').puzzles;
const dirs = { v60: `${S}/v60`, v61: `${S}/v61`, v62: `${S}/v62`, v63: `${S}/v63`, now: L.ROOT };
const MESSAGE = 'A new version is available. Reload when you’re ready.';
const day = (n, h = 12) => new Date(2026, 11, n, h);
const plain = (x) => x.clue.split('[[r]]').join('');
const oldData = (v) => require(dirs[v] + '/data/puzzles.json').puzzles;
let port = 8400;
(async () => {
  const C = L.check; const browser = await chromium.launch({ executablePath: require('./chrome') });
  const setup = async (start, { date = day(3) } = {}) => {
    const st = { root: dirs[start] }; const n = port++;
    const server = await serve(() => st.root, n, {});
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(() => { try { localStorage.setItem('rxplained:analytics-consent', 'denied'); localStorage.setItem('rxplained:install-dismissed', '1'); } catch (e) {} });
    const p = await ctx.newPage(); p.errors = []; p.navs = 0;
    p.on('pageerror', (e) => p.errors.push(e.message)); p.on('framenavigated', (f) => { if (f === p.mainFrame()) p.navs++; });
    await p.clock.setFixedTime(date);
    const B = `http://127.0.0.1:${n}`;
    const installed = async (name) => { for (let i = 0; i < 150; i++) { if (await p.evaluate(async (name) => (await caches.keys()).join() === name && !!navigator.serviceWorker.controller && (await (await caches.open(name)).keys()).length >= 15, name).catch(() => false)) return true; await p.waitForTimeout(200); } return false; };
    const stop = async () => { server.closeAllConnections(); await new Promise((r) => server.close(r)); };
    const close = async () => { await ctx.close(); if (server.listening) await stop(); };
    const go = async (u) => { await p.goto(B + u); await p.waitForFunction(() => window.app && window.app.terms); };
    const board = async () => { await p.waitForSelector('.red-text'); return p.evaluate(() => ({ meta: `${document.getElementById('red-h1') ? document.getElementById('red-h1').textContent + ' · ' : ''}${document.querySelector('.red-meta').textContent}`, clue: document.querySelector('.red-text').textContent })); };
    const rows = () => p.evaluate(() => document.querySelectorAll('#red-board li[aria-label]').length);
    const note = () => p.evaluate(() => (document.getElementById('update-note') || {}).textContent || '');
    const stored = (k) => p.evaluate((k) => localStorage.getItem(k), k);
    return { st, p, B, installed, stop, close, go, board, rows, note, stored };
  };
  const guess = async (t, word) => { await t.p.fill('#red-input', word); await t.p.press('#red-input', 'Enter'); await t.p.waitForTimeout(250); };
  const len = (puzzles, n) => dec(puzzles[n - 1].answer).length;

  // ---------- 1. upgrades from older caches, with the day rolling over ----------
  for (const from of ['v60', 'v61', 'v62', 'v63']) {
    const old = oldData(from);
    const differs = Array.from({ length: 29 }, (_, i) => i + 3).filter((n) => old[n - 1].id !== NOW[n - 1].id);
    for (const d of [...new Set([3, differs[0]].filter(Boolean))]) {
      const t = await setup(from, { date: day(2) }); const path = '/play/redacted/';
      await t.go(path); const ok = await t.installed(`rxplained-${from}`); await t.go(path);
      t.st.root = dirs.now; await t.p.clock.setFixedTime(day(d)); const n0 = t.p.navs; await t.p.goto(t.B + path); await t.p.waitForFunction(() => window.app && window.app.terms);
      const f = await t.board(); const isOld = f.clue === plain(old[d - 1]);
      const up = await t.installed(L.CACHE); await t.p.waitForTimeout(800);
      const msg = (await t.note()).includes(MESSAGE);
      const wantMsg = from === 'v62' || from === 'v63';
      console.log(`INFO  ${from} -> v64 on ${d} Dec: first load old copy=${isOld} (differs from new: ${old[d - 1].id !== NOW[d - 1].id}), message=${msg}`);
      await t.p.waitForTimeout(2000);
      const freshFirst = from === 'v62' || from === 'v63';   // network-first data: the first load is already current
      C(`${from} on ${d} Dec: first load ${freshFirst ? 'already has the current puzzle (network first)' : 'is the old copy'}, worker takes over, message ${wantMsg ? 'shown, never automatic' : 'absent'}`, ok && up && msg === wantMsg && t.p.navs === n0 + 1 && (freshFirst ? f.clue === plain(NOW[d - 1]) : isOld), [ok, up, msg, t.p.navs - n0, isOld]);
      await t.go(path); const b = await t.board();
      C(`${from} on ${d} Dec: after a reload the current puzzle`, b.clue === plain(NOW[d - 1]) && (b.meta.includes(`#${d} (today)`) || b.meta.startsWith(`Redacted #${d} · `)), b);
      await t.stop(); await t.go(path); C(`${from} on ${d} Dec: plays offline`, (await t.board()).clue === plain(NOW[d - 1]) && (await t.rows()) === 0); await t.close();
    }
  }

  // ---------- 2. saved games on the current release ----------
  let t = await setup('now', { date: day(5) });
  await t.go('/'); await t.installed(L.CACHE);
  await t.p.evaluate(() => localStorage.setItem('rx_decoded', JSON.stringify(['keep-a', 'keep-b'])));
  await t.go('/play/redacted/'); await t.board();
  const n = 5; const answer = dec(NOW[n - 1].answer); const wrong = 'Q'.repeat(answer.length);
  await guess(t, wrong); await guess(t, wrong.replace(/Q/g, 'Z'));
  let raw = JSON.parse(await t.stored(`rx_red_${n}`));
  C('a game is saved as { id, guesses } with the puzzle id', raw && raw.id === NOW[n - 1].id && raw.guesses.length === 2 && !Array.isArray(raw), raw);
  await t.go('/play/redacted/'); await t.board(); C('reload mid-game restores both guesses', (await t.rows()) === 2);
  // the puzzle in this slot is replaced: same length, another id
  await t.p.evaluate(([k, id, w]) => localStorage.setItem(k, JSON.stringify({ id, guesses: [w, w] })), [`rx_red_${n}`, 'rOTHERID00', wrong]);
  await t.go('/play/redacted/'); await t.board();
  const text = await t.p.evaluate(() => document.body.textContent);
  C('another id: the saved game is ignored, same-length guesses included, with no explanation', (await t.rows()) === 0 && !/discard|replaced|changed|saved game|different puzzle/i.test(text), await t.rows());
  await t.p.evaluate(([k, w]) => localStorage.setItem(k, JSON.stringify([w])), [`rx_red_${n}`, wrong]);
  await t.go('/play/redacted/'); await t.board(); C(`legacy array above the boundary (#${n}) is ignored`, (await t.rows()) === 0);
  await guess(t, wrong); raw = JSON.parse(await t.stored(`rx_red_${n}`)); C('playing on replaces it with the new form', raw.id === NOW[n - 1].id && raw.guesses.length === 1, raw);
  // a legacy array for a puzzle at or below the boundary (#3) is kept
  const w3 = 'Q'.repeat(len(NOW, 3));
  await t.p.evaluate(([w]) => localStorage.setItem('rx_red_3', JSON.stringify([w])), [w3]);
  await t.go('/play/redacted/?n=3'); await t.board(); C('legacy array at the boundary (#3) is kept', (await t.rows()) === 1 && (await t.p.evaluate(() => (document.getElementById('red-h1') || document.querySelector('.red-meta')).textContent.includes('#3'))));
  await t.p.evaluate(([w]) => localStorage.setItem('rx_red_3', JSON.stringify([w, 'ZZ'])), [w3]);
  await t.go('/play/redacted/?n=3'); await t.board(); C('a guess of the wrong length makes it discard the whole game', (await t.rows()) === 0);
  C('the decoded collection was never touched', (await t.stored('rx_decoded')) === JSON.stringify(['keep-a', 'keep-b']));
  C('no script errors', !t.p.errors.length, t.p.errors); await t.close();

  // ---------- 3. a replaced puzzle of the same length does not inherit guesses ----------
  const old = oldData('v63');
  const slot = Array.from({ length: 25 }, (_, i) => i + 7).find((k) => old[k - 1].id !== NOW[k - 1].id && len(old, k) === len(NOW, k));
  console.log('INFO  same-length replacement slot: #' + slot);
  t = await setup('v63', { date: day(slot) }); await t.go('/play/redacted/'); await t.installed('rxplained-v63'); await t.go('/play/redacted/'); await t.board();
  await guess(t, 'Q'.repeat(len(old, slot)));
  C(`v63 saved a guess for #${slot} (old puzzle)`, Array.isArray(JSON.parse(await t.stored(`rx_red_${slot}`))) && (await t.rows()) === 1);
  t.st.root = dirs.now; await t.p.goto(t.B + '/play/redacted/'); await t.installed(L.CACHE); await t.go('/play/redacted/'); const b = await t.board();
  C(`#${slot} is now another puzzle, of the same length`, b.clue === plain(NOW[slot - 1]) && b.clue !== plain(old[slot - 1]));
  C(`#${slot}: the replacement starts with no guesses`, (await t.rows()) === 0);
  C('no script errors', !t.p.errors.length, t.p.errors); await t.close();

  L.summary(); await browser.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
