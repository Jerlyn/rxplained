// Pure game logic for Redacted and Pitch or Reality?: no DOM, no storage. The browser loads it as
// a plain script (window.RxCore); the tests and the build load it from Node.
(function (root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  else root.RxCore = core;
}(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const MAX_GUESSES = 6;
  const SHELF_HINT_AFTER = 2;     // guesses before hint 1 unlocks
  const REALITY_HINT_AFTER = 4;   // guesses before hint 2 unlocks
  const LINES_PER_DAY = 5;
  const LINE_MIN = 6;
  const LINE_MAX = 160;
  const REDACT = '[[r]]';         // where a bar goes in a puzzle's clue and hint

  // U+FE0E keeps the arrow a text character: no phone should turn a result into emoji.
  const GLYPH = { correct: '✓', misplaced: '↔︎', absent: '–' };
  const MEANING = { correct: 'correct spot', misplaced: 'in the term, wrong spot', absent: 'not in the term' };

  // Two passes: exact matches first, then misplaced letters, each limited by how many of that
  // letter the answer still has unclaimed.
  function scoreGuess(guess, answer) {
    const marks = Array(answer.length).fill('absent');
    const left = Object.create(null);
    for (let i = 0; i < answer.length; i++) {
      if (guess[i] === answer[i]) marks[i] = 'correct';
      else left[answer[i]] = (left[answer[i]] || 0) + 1;
    }
    for (let i = 0; i < answer.length; i++) {
      if (marks[i] === 'correct' || !left[guess[i]]) continue;
      marks[i] = 'misplaced';
      left[guess[i]] -= 1;
    }
    return marks;
  }

  // "AB" typed with spaces or in lower case is fine; anything that is not exactly N letters is not.
  function cleanGuess(value, length) {
    const word = String(value).replace(/\s+/g, '').toUpperCase();
    return word.length === length && /^[A-Z]+$/.test(word) ? word : null;
  }

  function describeGuess(guess, answer) {
    return scoreGuess(guess, answer).map((mark, i) => `${guess[i]} ${MEANING[mark]}`).join(', ');
  }

  function gameState(guesses, answer) {
    const won = guesses.length > 0 && guesses[guesses.length - 1] === answer;
    return { won, lost: !won && guesses.length >= MAX_GUESSES, done: won || guesses.length >= MAX_GUESSES };
  }

  // A stored list can be edited or stale: keep only guesses that fit this puzzle, stopping at a win.
  function validGuesses(stored, answer) {
    const out = [];
    if (!Array.isArray(stored)) return out;
    for (const g of stored) {
      if (out.length >= MAX_GUESSES || typeof g !== 'string' || g.length !== answer.length || !/^[A-Z]+$/.test(g)) break;
      out.push(g);
      if (g === answer) break;
    }
    return out;
  }

  // A saved game is { id, guesses } under rx_red_<number>. It belongs to one puzzle: if the puzzle
  // in that slot has been replaced, or any saved guess is the wrong length for it, the saved game is
  // ignored without a word. A legacy array (no id: saved before this release) is kept only for puzzle
  // numbers that had already reached players and could not change; it cannot be told apart from a
  // game saved for a puzzle that was later replaced, so anything above LEGACY_THROUGH is dropped.
  // Release 28 went out when puzzles up to #3 were frozen (UTC+14).
  const LEGACY_THROUGH = 3;
  function restoreGame(stored, puzzle) {
    let list = null;
    if (Array.isArray(stored)) list = puzzle.number <= LEGACY_THROUGH ? stored : null;
    else if (stored && typeof stored === 'object' && typeof stored.id === 'string' && stored.id === puzzle.id) list = stored.guesses;
    if (!Array.isArray(list) || list.some((g) => typeof g !== 'string' || g.length !== puzzle.answer.length || !/^[A-Z]+$/.test(g))) return [];
    return validGuesses(list, puzzle.answer);
  }
  function packGame(puzzle, guesses) {
    return { id: puzzle.id, guesses };
  }

  function letterSummary(guesses, answer) {
    const inTerm = new Set();
    const tried = new Set();
    guesses.forEach((g) => scoreGuess(g, answer).forEach((mark, i) => {
      tried.add(g[i]);
      if (mark !== 'absent') inTerm.add(g[i]);
    }));
    return { inTerm: [...inTerm].sort(), notInTerm: [...tried].filter((c) => !inTerm.has(c)).sort() };
  }

  function shareText(number, guesses, answer) {
    const { won } = gameState(guesses, answer);
    const rows = guesses.map((g) => scoreGuess(g, answer).map((m) => GLYPH[m]).join(' '));
    return [`RxPlained Redacted #${number} ${won ? guesses.length : 'X'}/${MAX_GUESSES}`, ...rows].join('\n');
  }

  // ---------- Dates: the player's local calendar, so a new day starts at their midnight ----------
  // Calendar days are counted through Date.UTC, so a 23 or 25 hour day (daylight saving) is one day.
  function dayStamp(date) {
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  }

  function stampFromKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 86400000;
  }

  function dateKey(date) {
    const two = (n) => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  }

  // Whole local calendar days since the epoch, plus one. Zero or less: not started yet.
  function puzzleNumber(epochKey, date) {
    return dayStamp(date) - stampFromKey(epochKey) + 1;
  }

  // What is playable on a given day. Numbers never wrap: past the end of the pool nothing new unlocks.
  function schedule(epochKey, poolSize, date) {
    const number = puzzleNumber(epochKey, date);
    return {
      number,
      unlocked: Math.max(0, Math.min(number, poolSize)),
      today: number >= 1 && number <= poolSize ? number : null,
      notStarted: number < 1,
      exhausted: number > poolSize,
    };
  }

  // ---------- Seeded order ----------
  function hashString(text) {            // FNV-1a, 32 bit
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  function seededRandom(seed) {          // mulberry32
    let a = hashString(String(seed));
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function seededShuffle(list, seed) {
    const out = list.slice();
    const random = seededRandom(seed);
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  // ---------- Pitch or Reality? ----------
  // A full stop inside these does not end a sentence.
  const ABBREVIATION = /(?:\b(?:e\.g|i\.e|vs|etc|U\.S|U\.K|E\.U|Dr|Mr|Ms|Mrs|Inc|Ltd|Co|Corp|St|No|Fig|approx|a\.m|p\.m)|\b[A-Za-z])\.$/i;

  function sentences(text) {
    const out = [];
    let start = 0;
    const end = /[.!?]["'”’)]*\s+(?=["'“‘(]?[A-Z0-9])/g;
    let m;
    while ((m = end.exec(text))) {
      const piece = text.slice(start, m.index + m[0].length).trim();
      if (ABBREVIATION.test(piece)) continue;
      out.push(piece);
      start = m.index + m[0].length;
    }
    const tail = text.slice(start).trim();
    if (tail) out.push(tail);
    return out;
  }

  // A line that says which side it came from would answer itself.
  const NAMES_THE_LENS = /\b(playful|unofficial|official|pitch|reality)/i;

  function usableLine(line) {
    return line.length >= LINE_MIN && line.length <= LINE_MAX && /[.!?]["'”’)]*$/.test(line) && !NAMES_THE_LENS.test(line);
  }

  // Five lines for a local date: five different terms, each line a whole sentence from one side.
  function dailyLines(terms, key, count = LINES_PER_DAY) {
    const random = seededRandom(`pitch-or-reality:${key}`);
    const picks = [];
    const used = new Set();
    for (let tries = 0; picks.length < count && tries < terms.length * 20; tries++) {
      const index = Math.floor(random() * terms.length);
      const side = random() < 0.5 ? 'playful' : 'real';
      const choice = random();
      if (used.has(index)) continue;
      const term = terms[index];
      const other = side === 'playful' ? term.real : term.playful;
      const lines = sentences(term[side]).filter((s) => usableLine(s) && !other.includes(s));
      if (!lines.length) continue;
      used.add(index);
      picks.push({ term, answer: side === 'playful' ? 'pitch' : 'reality', line: lines[Math.floor(choice * lines.length)] });
    }
    return picks;
  }

  return {
    MAX_GUESSES, SHELF_HINT_AFTER, REALITY_HINT_AFTER, LINES_PER_DAY, LINE_MIN, LINE_MAX, REDACT, GLYPH, MEANING,
    scoreGuess, cleanGuess, describeGuess, gameState, validGuesses, LEGACY_THROUGH, restoreGame, packGame, letterSummary, shareText,
    dayStamp, dateKey, puzzleNumber, schedule,
    hashString, seededRandom, seededShuffle,
    sentences, usableLine, dailyLines,
  };
}));
