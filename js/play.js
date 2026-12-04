// The Play hub, Redacted and Pitch or Reality?. Rules and dates live in play-core.js; the
// dictionary, Saved list and lens come from app.js.
(function () {
  'use strict';

  const BASE = document.documentElement.dataset.base || './';
  const PAGE = document.documentElement.dataset.page || '';
  const core = window.RxCore;
  const app = window.app;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => app.escapeHtml(String(s));

  const DECODED_KEY = 'rx_decoded';
  const guessKey = (number) => `rx_red_${number}`;

  // ---------- Storage, with memory standing in when the browser refuses it ----------
  const memory = new Map();
  function read(key) {
    if (memory.has(key)) return memory.get(key);
    try { return JSON.parse(localStorage.getItem(key)); } catch (err) { return null; }
  }
  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      memory.delete(key);
    } catch (err) {
      memory.set(key, value);
    }
  }
  function decodedTerms() {
    const list = read(DECODED_KEY);
    return new Set(Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []);
  }
  // Read, add, write: the collection only ever grows, whichever tab is writing.
  function addDecoded(slug) {
    const set = decodedTerms();
    set.add(slug);
    write(DECODED_KEY, [...set]);
  }

  // Fill a live region a moment after it exists, so screen readers announce it.
  const timers = new WeakMap();
  function announce(el, message, html = false) {
    el.textContent = '';
    clearTimeout(timers.get(el));
    timers.set(el, setTimeout(() => { el[html ? 'innerHTML' : 'textContent'] = message; }, 60));
  }

  const bar = (extra = '') => `<span class="redact${extra}" role="img" aria-label="redacted term"></span>`;
  const withBars = (text) => text.split(core.REDACT).map(esc).join(bar());
  const progress = (label, now, max) => `<div class="progress" role="progressbar" aria-label="${label}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${now}"><div class="progress-fill" style="width:${max ? (now / max) * 100 : 0}%"></div></div>`;
  const longDate = (key) => new Date(`${key}T12:00:00`).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric' });

  function loadFailed(root) {
    root.innerHTML = '<div class="empty"><h2>This game couldn’t load</h2><p>Check your connection, then try again.</p><div class="actions"><button type="button" class="btn btn-primary" id="retry-load">Try again</button></div></div>';
    $('retry-load').addEventListener('click', () => window.location.reload());
  }

  // ---------- Hub ----------
  function hub() {
    const el = $('hub-decoded');
    const show = () => {
      const total = Number(el.dataset.total);
      el.textContent = `Decoded ${Math.min(decodedTerms().size, total)} of ${total}`;
    };
    show();
    window.addEventListener('pageshow', show);
    window.addEventListener('storage', show);
  }

  // ---------- Redacted ----------
  async function redacted() {
    const root = $('red-root');
    const how = $('red-how-btn');
    how.addEventListener('click', () => {
      const open = how.getAttribute('aria-expanded') !== 'true';
      how.setAttribute('aria-expanded', String(open));
      $('red-how').hidden = !open;
    });
    let data;
    try {
      // The board needs only the puzzle file, so it is drawn without waiting for the dictionary.
      const res = await fetch(`${BASE}data/puzzles.json`);
      if (!res.ok) throw new Error(`puzzles.json ${res.status}`);
      data = await res.json();
    } catch (err) {
      console.error('Redacted could not load', err);
      loadFailed(root);
      return;
    }
    // base64 keeps the answers out of casual view; it hides nothing from anyone who looks.
    const puzzles = data.puzzles.map((p) => ({ ...p, answer: atob(p.answer), slug: atob(p.termId) }));
    const total = puzzles.length;
    const today = core.schedule(data.epoch, total, new Date());

    const raw = new URLSearchParams(location.search).get('n');
    const asked = raw !== null && /^\d+$/.test(raw) ? Number(raw) : null;
    const valid = asked !== null && asked >= 1 && asked <= today.unlocked;
    const puzzle = valid ? puzzles[asked - 1] : today.today ? puzzles[today.today - 1] : null;
    let term = null;                              // from the dictionary, needed once the game ends
    const length = puzzle ? puzzle.answer.length : 0;
    const guesses = () => core.restoreGame(read(guessKey(puzzle.number)), puzzle);

    let intro = '';
    if (raw !== null && !valid) intro = `<p class="warn" role="note">That puzzle isn’t unlocked.${puzzle ? ' Here is today’s.' : ''}</p>`;
    let top = '';
    if (!puzzle && today.notStarted) top = `<div class="empty"><h2>No puzzle yet</h2><p>The first puzzle unlocks on ${esc(longDate(data.epoch))}.</p></div>`;
    else if (!puzzle) top = '<div class="empty"><h2>You’ve decoded everything so far</h2><p>No new puzzles are scheduled. Every earlier one is in the archive below.</p></div>';

    if (puzzle) {
      const legend = ['correct', 'misplaced', 'absent'].map((m) => `<li><span class="tile tile-key tile-${m}" aria-hidden="true">${core.GLYPH[m]}</span>${core.MEANING[m]}</li>`).join('');
      // Board, then the guess field, then the clue: DOM order is the visual order.
      top = `
        <section class="red-play" aria-labelledby="red-board-h">
          <h2 id="red-board-h" class="sr-only">Your guesses</h2>
          <ol class="board" id="red-board" aria-labelledby="red-board-h"></ol>
          <form id="red-form" class="guess-form" novalidate>
            <label for="red-input" class="form-label">Your guess (${length} letters)</label>
            <div class="guess-row-input">
              <input id="red-input" type="text" class="field-input guess-input" maxlength="${length}" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" aria-describedby="red-error">
              <button type="submit" class="btn btn-primary">Guess</button>
            </div>
            <p id="red-error" class="guess-error" role="alert"></p>
          </form>
          <p class="red-letters" id="red-letters"></p>
        </section>
        <section class="red-clue panel panel-lg" aria-labelledby="red-clue-h">
          <h2 id="red-clue-h" class="tag">Clue</h2>
          <p class="red-count">The term: <span class="redact redact-count" style="width:${length * 0.8}em" role="img" aria-label="redacted term"></span> <span>(${length} letters)</span></p>
          <p class="red-text">${withBars(puzzle.clue)}</p>
          <div id="red-hint1"></div>
          <div id="red-hint2"></div>
        </section>
        <ul class="red-legend" aria-label="Tile key">${legend}</ul>
        <div id="red-result"></div>
        <p id="red-status" class="sr-only" role="status"></p>`;
      $('red-h1').textContent = `Redacted #${puzzle.number}`;
    }
    root.innerHTML = `${intro}${top}<section id="red-collection" class="collection" aria-labelledby="red-collection-h"></section>`;

    function renderCollection() {
      const have = Math.min(decodedTerms().size, total);
      const items = puzzles.slice(0, today.unlocked).map((p) => {
        const list = core.restoreGame(read(guessKey(p.number)), p);
        const state = core.gameState(list, p.answer);
        const status = state.won ? `Decoded in ${list.length}/${core.MAX_GUESSES}` : state.lost ? 'Missed' : list.length ? 'In progress' : 'Not played';
        const here = puzzle && p.number === puzzle.number ? ' aria-current="true"' : '';
        return `<li><a href="?n=${p.number}"${here}><span>#${p.number}${p.number === today.today ? ' Today' : ''}</span> <small>${status}</small></a></li>`;
      }).join('');
      $('red-collection').innerHTML = `
        <h2 id="red-collection-h">Your collection</h2>
        <p>Decoded ${have} of ${total} puzzles. This number only goes up.</p>
        ${progress('Puzzles decoded', have, total)}
        <h3>Archive</h3>
        ${items ? `<ol class="archive">${items}</ol>` : '<p>Nothing unlocked yet.</p>'}`;
    }

    if (!puzzle) {
      renderCollection();
      return;
    }

    const input = $('red-input');
    const form = $('red-form');
    const error = $('red-error');
    let resultShown = false;

    const hint = (open, unlocked, locked) => (open ? `<p class="hint">${unlocked}</p>` : `<p class="hint hint-locked">${locked}</p>`);

    function renderBoard(list, fresh) {
      const rows = [];
      for (let r = 0; r < core.MAX_GUESSES; r++) {
        if (r >= list.length) {
          rows.push(`<li class="guess-row" aria-hidden="true">${'<span class="tile"></span>'.repeat(length)}</li>`);
          continue;
        }
        const marks = core.scoreGuess(list[r], puzzle.answer);
        const label = `Guess ${r + 1}: ${core.describeGuess(list[r], puzzle.answer)}`;
        const tiles = marks.map((m, i) => `<span class="tile tile-${m}" aria-hidden="true">${list[r][i]}<span class="tile-glyph">${core.GLYPH[m]}</span></span>`).join('');
        // The text copy is for screen readers that pass over a list item's aria-label.
        rows.push(`<li class="guess-row${fresh && r === list.length - 1 ? ' is-new' : ''}" aria-label="${label}">${tiles}<span class="sr-only">${label}</span></li>`);
      }
      $('red-board').innerHTML = rows.join('');
    }

    function render({ fresh = false } = {}) {
      const list = guesses();
      const state = core.gameState(list, puzzle.answer);
      $('red-meta').textContent = `${length} letters${state.done ? '' : ` · guess ${list.length + 1} of ${core.MAX_GUESSES}`}`;
      $('red-hint1').innerHTML = hint(state.done || list.length >= core.SHELF_HINT_AFTER,
        `<strong>Hint 1.</strong> Shelf: ${esc(puzzle.shelf)}.`, `Hint 1 (the shelf) unlocks after guess ${core.SHELF_HINT_AFTER}.`);
      $('red-hint2').innerHTML = hint(state.done || list.length >= core.REALITY_HINT_AFTER,
        `<strong>Hint 2.</strong> The Reality, with the term removed: ${withBars(puzzle.hint)}`, `Hint 2 (the official definition) unlocks after guess ${core.REALITY_HINT_AFTER}.`);
      renderBoard(list, fresh);
      const letters = core.letterSummary(list, puzzle.answer);
      $('red-letters').innerHTML = list.length
        ? `<span><strong>In the term:</strong> ${letters.inTerm.join(' ') || 'none yet'}</span> <span><strong>Not in the term:</strong> ${letters.notInTerm.join(' ') || 'none yet'}</span>`
        : '';
      form.hidden = state.done;
      holdUpdates(list, state);
      if (!state.done) { $('red-result').innerHTML = ''; resultShown = false; }
      else if (term) renderResult(list, state);
      renderCollection();
    }

    // A game under way, or letters in the field, holds back the new-version message.
    function holdUpdates(list, state) {
      app.setBusy('redacted', !state.done && (list.length > 0 || input.value !== ''));
    }

    function renderResult(list, state) {
      if (resultShown) return;
      resultShown = true;
      if (state.won) addDecoded(puzzle.slug);     // also repairs a collection lost mid-write
      const url = app.termUrl(term);
      const next = puzzle.number < today.unlocked ? `<a class="btn" href="?n=${puzzle.number + 1}">Next puzzle</a>` : '';
      // A toggle, as on every other page: the name stays "Add to Saved" and aria-pressed carries the state.
      const save = `<button type="button" class="btn save-btn" id="red-save" data-save-slug="${esc(app.slugify(term.term))}" data-save-text aria-pressed="${app.isSaved(term)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="${app.heartPath}"/></svg><span>Add to Saved</span></button>`;
      $('red-result').innerHTML = `
        <section class="result panel panel-lg" aria-labelledby="red-result-h">
          <h2 id="red-result-h" tabindex="-1">${state.won ? `Decoded in ${list.length}` : 'Not this time'}</h2>
          <p>The term was <a href="${url}">${app.formatTermHTML(term.term)}</a>. Here are both sides:</p>
          <div class="pair">
            <section class="pane pane-pitch"><h3 class="pane-label"><span aria-hidden="true">🎭</span> The Pitch (Playful)</h3><p>${esc(term.playful)}</p></section>
            <section class="pane pane-real"><h3 class="pane-label"><span aria-hidden="true">📋</span> The Reality (Official)</h3><p>${esc(term.real)}</p></section>
          </div>
          <pre class="share" id="red-share">${esc(core.shareText(puzzle.number, list, puzzle.answer))}</pre>
          <div class="actions">
            <button type="button" class="btn btn-primary" id="red-copy">Copy result</button>
            <a class="btn" href="${url}">Open term page</a>
            ${next}
            ${save}
          </div>
          <p id="red-copy-status" class="status-line" role="status"></p>
        </section>`;
      $('red-copy').addEventListener('click', () => {
        const status = $('red-copy-status');
        Promise.resolve()
          .then(() => navigator.clipboard.writeText($('red-share').textContent))
          .then(() => announce(status, 'Result copied'))
          .catch(() => announce(status, 'Couldn’t copy automatically. Select the result text above and copy it.'));
      });
      // The game never changes the Saved list by itself; only this button does (app.toggleSave keeps
      // aria-pressed, the header count and every other copy of the term in step).
      $('red-save').addEventListener('click', () => app.toggleSave(term));
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!term) { await dictionary; if (!term) return; }
      const word = core.cleanGuess(input.value, length);
      if (!word) {
        input.setAttribute('aria-invalid', 'true');
        error.textContent = '';
        requestAnimationFrame(() => { error.textContent = `Your guess needs exactly ${length} letters.`; });
        input.focus();
        return;
      }
      error.textContent = '';
      input.removeAttribute('aria-invalid');
      const list = guesses();                       // another tab may have moved on
      if (core.gameState(list, puzzle.answer).done) { render(); $('red-result-h').focus(); return; }
      list.push(word);
      write(guessKey(puzzle.number), core.packGame(puzzle, list));
      const state = core.gameState(list, puzzle.answer);
      if (state.won) addDecoded(puzzle.slug);
      input.value = '';
      render({ fresh: true });

      const left = core.MAX_GUESSES - list.length;
      let message = `Guess ${list.length} of ${core.MAX_GUESSES}: ${core.describeGuess(word, puzzle.answer)}.`;
      if (state.won) message += ` Decoded in ${list.length}.`;
      else if (state.lost) message += ` Out of guesses. The term was ${term.term}.`;
      else {
        message += ` ${left} ${left === 1 ? 'guess' : 'guesses'} left.`;
        if (list.length === core.SHELF_HINT_AFTER) message += ' Hint 1 unlocked.';
        if (list.length === core.REALITY_HINT_AFTER) message += ' Hint 2 unlocked.';
      }
      announce($('red-status'), message);
      if (state.done) $('red-result-h').focus();
      else input.focus();
    });
    input.addEventListener('input', () => {
      error.textContent = '';
      input.removeAttribute('aria-invalid');
      const list = guesses();
      holdUpdates(list, core.gameState(list, puzzle.answer));
    });

    const dictionary = app.ready.then(async () => {
      // The puzzle file is fetched fresh, so it can know a term the cached dictionary does not.
      term = app.findBySlug(puzzle.slug) || await app.findInCurrentDictionary(puzzle.slug);
      if (!term) throw new Error(`No term for puzzle ${puzzle.number}`);
      render();                                   // shows the result of a finished game
    }).catch((err) => { console.error('Redacted could not load', err); loadFailed(root); });
    render();
    // Back/forward cache and other tabs: show what is stored now.
    window.addEventListener('pageshow', (e) => { if (e.persisted) render(); });
    window.addEventListener('storage', (e) => { if (e.key === DECODED_KEY || e.key === guessKey(puzzle.number)) render(); });
  }

  // ---------- Pitch or Reality? ----------
  async function pitch() {
    const root = $('pr-root');
    try { await app.ready; } catch (err) { loadFailed(root); return; }
    const lines = core.dailyLines(app.terms, core.dateKey(new Date()));
    const total = lines.length;
    const NAMES = { pitch: 'The Pitch', reality: 'The Reality' };
    let at = 0;
    let picks = [];
    const termLink = (t, text) => `<a href="${app.termUrl(t)}">${text}</a>`;

    function question(focus) {
      const q = lines[at];
      root.innerHTML = `
        ${progress('Lines answered', at, total)}
        <p class="mono-label pr-count">Line ${at + 1} of ${total}</p>
        <section class="game-card panel panel-lg" aria-labelledby="pr-ask">
          <h2 id="pr-ask" class="mono-label">Which side is this line from?</h2>
          <p class="pr-line" id="pr-line" tabindex="-1">${esc(q.line)}</p>
          <div class="choices" role="group" aria-labelledby="pr-ask">
            <button type="button" class="btn choice" data-pick="pitch">The Pitch</button>
            <button type="button" class="btn choice" data-pick="reality">The Reality</button>
          </div>
          <p id="pr-feedback" class="feedback" role="status"></p>
          <div class="actions"><button type="button" class="btn btn-primary" id="pr-next" hidden>${at + 1 < total ? 'Next line' : 'See result'}</button></div>
        </section>`;
      if (focus) $('pr-line').focus();
    }

    function answer(button) {
      const q = lines[at];
      const pick = button.dataset.pick;
      picks[at] = pick;
      app.setBusy('pitch', true);
      root.querySelectorAll('.choice').forEach((b) => { b.disabled = true; });
      button.classList.add('is-picked');
      button.innerHTML = `<span aria-hidden="true">✓</span> ${NAMES[pick]}<span class="sr-only"> (your choice)</span>`;
      const right = pick === q.answer;
      const side = q.answer === 'pitch' ? 'The Pitch (playful)' : 'The Reality (official)';
      announce($('pr-feedback'), `<strong>${right ? 'Correct.' : 'Not quite.'}</strong> This was ${side}. ${termLink(q.term, `Read ${app.formatTermHTML(q.term.term)}`)}.`, true);
      root.querySelector('.progress').setAttribute('aria-valuenow', String(at + 1));
      root.querySelector('.progress-fill').style.width = `${((at + 1) / total) * 100}%`;
      const next = $('pr-next');
      next.hidden = false;
      next.focus();
    }

    function end() {
      app.setBusy('pitch', false);
      const score = lines.filter((q, i) => picks[i] === q.answer).length;
      root.innerHTML = `
        <section class="game-card panel panel-lg" aria-labelledby="pr-done">
          <h2 id="pr-done" tabindex="-1">${score} of ${total} correct</h2>
          <p>Every line links to its term, so you can read both sides. Five new lines arrive tomorrow.</p>
          <ol class="pr-results">${lines.map((q, i) => `<li><p>${esc(q.line)}</p><p class="pr-verdict"><strong>${picks[i] === q.answer ? 'Correct.' : 'Not quite.'}</strong> ${NAMES[q.answer]}, from ${termLink(q.term, app.formatTermHTML(q.term.term))}</p></li>`).join('')}</ol>
          <div class="actions"><button type="button" class="btn btn-primary" id="pr-again">Play again</button><a class="btn" href="${BASE}play/">Back to Play</a></div>
        </section>`;
      $('pr-done').focus();
    }

    root.addEventListener('click', (e) => {
      const button = e.target.closest('button');
      if (!button) return;
      if (button.dataset.pick && !button.disabled) answer(button);
      else if (button.id === 'pr-next') { at += 1; if (at < total) question(true); else end(); }
      else if (button.id === 'pr-again') { at = 0; picks = []; question(true); }
    });
    question(false);
  }

  if (PAGE === 'play') hub();
  else if (PAGE === 'redacted') redacted();
  else if (PAGE === 'pitch') pitch();
}());
