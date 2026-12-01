// node --test tests/    (npm test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import core from '../js/play-core.js';
import { candidate, derive, slugify, spelledOut } from '../scripts/build-puzzles.mjs';

const root = new URL('..', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const terms = JSON.parse(read('data/terms.json'));
const data = JSON.parse(read('data/puzzles.json'));
const decode = (s) => Buffer.from(s, 'base64').toString('utf8');
const marks = (guess, answer) => core.scoreGuess(guess, answer).join(' ');
const C = 'correct', M = 'misplaced', A = 'absent';

// ---------- Scoring ----------
test('required: WIDOW / DIDDO', () => {
  assert.equal(marks('DIDDO', 'WIDOW'), [A, C, C, A, M].join(' '));
});
test('required: DDMAC / DDDDD', () => {
  assert.equal(marks('DDDDD', 'DDMAC'), [C, C, A, A, A].join(' '));
});
test('all correct', () => {
  assert.equal(marks('WIDOW', 'WIDOW'), Array(5).fill(C).join(' '));
});
test('all wrong', () => {
  assert.equal(marks('ZZZZZ', 'WIDOW'), Array(5).fill(A).join(' '));
});
test('repeated letters in guess and answer', () => {
  // two As in each, both out of place
  assert.equal(marks('AABB', 'BBAA'), [M, M, M, M].join(' '));
  // answer has two Ls; guess has three: the exact one first, one more misplaced, the third absent
  assert.equal(marks('LLLXX', 'HELLO'), [M, A, C, A, A].join(' '));
  // an exact match later in the word claims the letter before an earlier misplaced one can
  assert.equal(marks('EAAE', 'XXXE'), [A, A, A, C].join(' '));
  assert.equal(marks('ABBAB', 'BABBA'), [M, M, C, M, M].join(' '));
});
test('every mark count is limited by the answer', () => {
  const random = core.seededRandom('fuzz');
  const word = (n) => Array.from({ length: n }, () => 'ABC'[Math.floor(random() * 3)]).join('');
  for (let i = 0; i < 5000; i++) {
    const n = 3 + (i % 6), g = word(n), a = word(n), r = core.scoreGuess(g, a);
    for (const ch of 'ABC') {
      const used = r.filter((m, k) => m !== A && g[k] === ch).length;
      const inG = [...g].filter((x) => x === ch).length, inA = [...a].filter((x) => x === ch).length;
      assert.equal(used, Math.min(inG, inA), `${g}/${a}/${ch}`);
    }
    r.forEach((m, k) => assert.equal(m === C, g[k] === a[k]));
  }
});
test('guess cleaning: any A to Z of the right length', () => {
  assert.equal(core.cleanGuess('zzzzz', 5), 'ZZZZZ');
  assert.equal(core.cleanGuess(' wi dow ', 5), 'WIDOW');
  for (const bad of ['', 'WIDO', 'WIDOWS', 'WID0W', 'WID-W', 'WIDÖW']) assert.equal(core.cleanGuess(bad, 5), null, bad);
});
test('stored guesses are validated and stop at a win', () => {
  assert.deepEqual(core.validGuesses(['AAA', 'FDA', 'BBB'], 'FDA'), ['AAA', 'FDA']);
  assert.deepEqual(core.validGuesses(['AAA', 'toolong'], 'FDA'), ['AAA']);
  assert.deepEqual(core.validGuesses({ g: [] }, 'FDA'), []);
  assert.equal(core.validGuesses(Array(9).fill('AAA'), 'FDA').length, 6);
});
test('share text: plain glyphs, no emoji squares', () => {
  const text = core.shareText(12, ['DIDDO', 'WIDOW'], 'WIDOW');
  assert.equal(text, 'RxPlained Redacted #12 2/6\n– ✓ ✓ – ↔︎\n✓ ✓ ✓ ✓ ✓');
  assert.match(core.shareText(1, Array(6).fill('ZZZ'), 'FDA'), /^RxPlained Redacted #1 X\/6\n/);
  assert.doesNotMatch(text, /[\u{1F7E5}-\u{1F7EB}⬛⬜]/u);
});
test('row description', () => {
  assert.equal(core.describeGuess('DFA', 'DOG'), 'D correct spot, F not in the term, A not in the term');
});
test('letter summary: a letter marked anywhere counts as in the term', () => {
  assert.deepEqual(core.letterSummary(['DIDDO'], 'WIDOW'), { inTerm: ['D', 'I', 'O'], notInTerm: [] });
  assert.deepEqual(core.letterSummary(['ZAP'], 'FDA'), { inTerm: ['A'], notInTerm: ['P', 'Z'] });
});

// ---------- Dates (each zone runs in its own process so TZ really applies) ----------
const inZone = (tz, expression) => JSON.parse(execFileSync(process.execPath, ['-e',
  `const core=require('./js/play-core.js');process.stdout.write(JSON.stringify(${expression}))`],
{ cwd: root, env: { ...process.env, TZ: tz } }).toString());

test('epoch day is #1, the day before is locked', () => {
  const s = core.schedule('2026-12-01', 139, new Date(2026, 11, 1, 0, 0, 0));
  assert.deepEqual([s.number, s.today, s.unlocked, s.notStarted], [1, 1, 1, false]);
  const before = core.schedule('2026-12-01', 139, new Date(2026, 10, 30, 23, 59, 59));
  assert.deepEqual([before.number, before.today, before.unlocked, before.notStarted], [0, null, 0, true]);
});
test('local midnight rollover, in several time zones', () => {
  for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Kolkata', 'America/New_York', 'UTC']) {
    assert.deepEqual(inZone(tz, `[core.puzzleNumber('2026-12-01', new Date(2026,11,1,23,59,59,999)), core.puzzleNumber('2026-12-01', new Date(2026,11,2,0,0,0,0))]`), [1, 2], tz);
  }
  // the same instant is a different puzzle on either side of the date line
  const instant = 'core.puzzleNumber(\'2026-12-01\', new Date(\'2026-12-02T11:00:00Z\'))';
  assert.equal(inZone('Pacific/Kiritimati', instant), 3);
  assert.equal(inZone('Pacific/Pago_Pago', instant), 2);
});
test('daylight saving boundaries: one number per calendar day', () => {
  const walk = (y, m, d) => `[0,1,2,3].flatMap(i=>[0,12,23].map(h=>core.puzzleNumber('2026-12-01', new Date(${y},${m},${d}+i,h,30))))`;
  for (const [tz, y, m, d] of [['America/New_York', 2027, 2, 13], ['America/New_York', 2027, 10, 6], ['Europe/London', 2027, 2, 27], ['Australia/Lord_Howe', 2027, 3, 3], ['America/Havana', 2027, 2, 13]]) {
    const got = inZone(tz, walk(y, m, d));
    const first = got[0];
    assert.deepEqual(got, [0, 1, 2, 3].flatMap((i) => [first + i, first + i, first + i]), `${tz} ${y}-${m + 1}-${d}`);
  }
  assert.equal(inZone('America/New_York', `core.puzzleNumber('2026-12-01', new Date(2027,2,15,0,0))`), 105);
});
test('past the end of the pool nothing new unlocks', () => {
  const last = core.schedule('2026-12-01', 3, new Date(2026, 11, 3));
  assert.deepEqual([last.today, last.unlocked, last.exhausted], [3, 3, false]);
  const after = core.schedule('2026-12-01', 3, new Date(2026, 11, 4));
  assert.deepEqual([after.today, after.unlocked, after.exhausted], [null, 3, true]);
});

// ---------- Puzzle build ----------
test('eligibility', () => {
  assert.equal(candidate({ term: 'AUC (Area Under the Curve)' }).answer, 'AUC');
  assert.equal(candidate({ term: 'Efficacy' }).answer, 'EFFICACY');
  for (const several of ['CDER & CBER (FDA\'s Centers)', 'Raster vs. Vector', 'ECG / EKG (Electrocardiogram)', 'ADC (Which One? A vs. B)']) assert.equal(candidate({ term: several }).several, true, several);
  for (const no of ['HR (Which One?)', 'Boxed Warning', '510(k) (Premarket Notification)', 'Clinicaltrial']) assert.equal(candidate({ term: no }), null, no);
  const flagged = derive([{ term: 'Stet', playful: 'Leave it.', real: 'Let it stand.', category: 'Behind the Ad', nopuzzle: true }]);
  assert.equal(flagged.eligible.length, 0);
});
test('initials checks, including the SWOT example in the Pitch', () => {
  const swot = terms.find((t) => t.term === 'SWOT');
  assert.ok(spelledOut(swot.playful, 'SWOT'));
  assert.ok(spelledOut('Response Evaluation Criteria In Solid Tumors', 'RECIST'));
  assert.equal(spelledOut('A single short line stranded at the top.', 'WIDOW'), null);
  const { eligible } = derive(terms);
  assert.ok(eligible.find((p) => p.answer === 'SWOT').reasons.some((r) => r.startsWith('Pitch clue')));
});
test('published puzzles: schema, numbering, no flagged entry, no visible answer', () => {
  const { eligible } = derive(terms);
  const bySlug = new Map(eligible.map((p) => [p.slug, p]));
  assert.equal(data.epoch, '2026-12-01');
  assert.equal(new Set(data.puzzles.map((p) => p.id)).size, data.puzzles.length);
  data.puzzles.forEach((p, i) => {
    assert.deepEqual(Object.keys(p), ['id', 'number', 'answer', 'termId', 'clue', 'hint', 'shelf']);
    assert.equal(p.number, i + 1);
    const answer = decode(p.answer), slug = decode(p.termId), e = bySlug.get(slug);
    const term = terms.find((t) => slugify(t.term) === slug);
    assert.match(answer, /^[A-Z]{3,8}$/);
    assert.deepEqual([e.answer, e.reasons, p.shelf], [answer, [], term.category]);
    for (const text of [p.clue, p.hint]) {
      const seen = text.split(core.REDACT).join(' | ');
      assert.doesNotMatch(seen, new RegExp(`(?<![A-Za-z])${answer}(?:s|es)?(?![A-Za-z])`, 'i'), `${answer}: ${seen}`);
      if (answer.length >= 4) assert.ok(!seen.toLowerCase().includes(answer.slice(0, 4).toLowerCase()), `${answer} stem: ${seen}`);
    }
    // the clue is the Pitch itself, with only the answer swapped for bars
    const pieces = p.clue.split(core.REDACT);
    let at = 0;
    pieces.forEach((piece, k) => { const found = term.playful.indexOf(piece, at); assert.ok(found === at, `${answer} clue differs from Pitch`); at = found + piece.length + (k < pieces.length - 1 ? answer.length : 0); });
    assert.equal(at, term.playful.length);
  });
});
test('two builds produce identical output', () => {
  const files = ['data/puzzles.json', 'data/puzzle-order.json', 'puzzle_candidates.md', 'puzzle_review.md'];
  const hash = () => files.map((f) => createHash('sha256').update(read(f)).digest('hex'));
  const before = hash();
  for (let i = 0; i < 2; i++) {
    execFileSync(process.execPath, ['scripts/build-puzzles.mjs'], { cwd: root, env: { ...process.env, TZ: i ? 'Pacific/Kiritimati' : 'Pacific/Pago_Pago' } });
    assert.deepEqual(hash(), before);
  }
});
test('seeded shuffle', () => {
  const list = [...Array(50).keys()];
  assert.deepEqual(core.seededShuffle(list, 'a'), core.seededShuffle(list, 'a'));
  assert.notDeepEqual(core.seededShuffle(list, 'a'), core.seededShuffle(list, 'b'));
  assert.deepEqual(core.seededShuffle(list, 'a').sort((x, y) => x - y), list);
});

// ---------- Pitch or Reality? ----------
test('sentence splitting keeps abbreviations and citations together', () => {
  assert.deepEqual(core.sentences('The U.S. rule (e.g. 21 CFR 202.1) applies. It is old.'), ['The U.S. rule (e.g. 21 CFR 202.1) applies.', 'It is old.']);
});
test('five lines a day: deterministic, whole sentences, no lens names, distinct terms', () => {
  for (let day = 1; day <= 400; day++) {
    const key = core.dateKey(new Date(2026, 11, day));
    const lines = core.dailyLines(terms, key);
    assert.equal(lines.length, 5, key);
    assert.equal(new Set(lines.map((l) => l.term.term)).size, 5);
    for (const l of lines) {
      assert.ok(l.line.length >= 6 && l.line.length <= 160, l.line);
      assert.doesNotMatch(l.line, /playful|official|\bpitch|\breality/i);
      assert.ok(l.term[l.answer === 'pitch' ? 'playful' : 'real'].includes(l.line));
      assert.ok(!l.term[l.answer === 'pitch' ? 'real' : 'playful'].includes(l.line));
    }
    assert.deepEqual(core.dailyLines(terms, key).map((l) => l.line), lines.map((l) => l.line));
  }
  assert.notDeepEqual(core.dailyLines(terms, '2026-12-01').map((l) => l.line), core.dailyLines(terms, '2026-12-02').map((l) => l.line));
});
