// node --test tests/    (npm test)
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import core from '../js/play-core.js';
import { abbreviations, candidate, contentWords, derive, expansionsShown, hideExpansion, leaks, sameStem, slugify, spelledOut, wordsNeeded } from '../scripts/build-puzzles.mjs';
import { earliestDate, frozenThrough } from '../scripts/frozen.mjs';
import { leaksIn, sweep } from '../scripts/sweep.mjs';
import { deal, measure } from '../scripts/deal.mjs';
import { mentions, pairs, spread } from '../scripts/leakguard.mjs';
import { ALLOWED } from '../scripts/puzzle-config.mjs';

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
// Builds run on a throwaway copy of the repository: a test must never change the real schedule.
function throwaway(run) {
  // the real path: the build script only runs when its own path matches the one it was started with
  const copy = realpathSync(mkdtempSync(join(tmpdir(), 'redacted-')));
  try {
    for (const p of ['scripts', 'js/play-core.js', 'data/terms.json', 'data/puzzles.json', 'data/puzzle-order.json']) cpSync(new URL(p, root), join(copy, p), { recursive: true });
    const text = (f) => readFileSync(join(copy, f), 'utf8');
    return run({
      text,
      json: (f) => JSON.parse(text(f)),
      write: (f, value) => writeFileSync(join(copy, f), JSON.stringify(value, null, 1)),
      build: (args = [], tz = 'UTC') => execFileSync(process.execPath, [join(copy, 'scripts/build-puzzles.mjs'), ...args], { env: { ...process.env, TZ: tz }, stdio: 'pipe' }),
    });
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}
test('two builds produce identical output, and dealing the schedule again changes nothing', () => throwaway(({ text, build }) => {
  const files = ['data/puzzles.json', 'data/puzzle-order.json', 'private/puzzle_candidates.md', 'private/puzzle_review.md'];
  const hash = () => files.map((f) => createHash('sha256').update(text(f)).digest('hex'));
  build();
  for (const f of files.slice(0, 2)) assert.equal(text(f), read(f), `${f} is stale`);
  const normal = hash();
  for (const tz of ['Pacific/Pago_Pago', 'Pacific/Kiritimati']) { build([], tz); assert.deepEqual(hash(), normal, tz); }
  const early = '--as-of=2026-12-01T00:00:00Z';
  build(['--redeal-after=2', early]);
  const dealt = hash();
  build(['--redeal-after=2', early], 'Pacific/Kiritimati');
  assert.deepEqual(hash(), dealt);
  build([early]);
  assert.deepEqual(hash(), dealt, 'a normal build must keep a dealt order');
}));

// ---------- Frozen puzzles ----------
test('frozen boundary: today’s number at UTC+14, whatever the local zone', () => {
  const at = (iso) => frozenThrough('2026-12-01', new Date(iso));
  assert.deepEqual(['2026-11-29T00:00:00Z', '2026-11-30T09:59:59Z', '2026-11-30T10:00:00Z', '2026-12-01T09:59:59.999Z', '2026-12-01T10:00:00Z', '2026-12-02T09:59:59Z', '2026-12-02T10:00:00Z'].map(at), [0, 0, 1, 1, 2, 2, 3]);
  assert.equal(earliestDate(new Date('2026-12-31T10:00:00Z')), '2027-01-01');
  for (const tz of ['Pacific/Pago_Pago', 'Pacific/Kiritimati', 'America/New_York', 'Australia/Lord_Howe']) {
    const out = execFileSync(process.execPath, ['--input-type=module', '-e',
      "import { frozenThrough } from './scripts/frozen.mjs'; process.stdout.write(JSON.stringify(['2026-12-01T09:59:59Z', '2026-12-01T10:00:00Z', '2027-03-13T10:00:00Z', '2027-03-14T10:00:00Z'].map((t) => frozenThrough('2026-12-01', new Date(t)))));"],
    { cwd: root, env: { ...process.env, TZ: tz } }).toString();
    assert.deepEqual(JSON.parse(out), [1, 2, 104, 105], tz);
  }
});
const AT_3 = '--as-of=2026-12-02T12:00:00Z';      // 3 December at UTC+14: #1 to #3 are frozen
const refused = (run, pattern) => assert.throws(run, (e) => pattern.test(String(e.stderr)));
test('the build will not deal, or swap, a frozen puzzle', () => throwaway(({ json, write, build }) => {
  refused(() => build(['--redeal-after=2', AT_3]), /from 3 \(frozen at UTC\+14\)/);
  const order = json('data/puzzle-order.json');
  [order.order[2], order.order[9]] = [order.order[9], order.order[2]];
  write('data/puzzle-order.json', order);
  refused(() => build([AT_3]), /would change frozen puzzle #3/);
}));
test('a frozen puzzle keeps its wording when the dictionary changes; a later one follows', () => throwaway(({ json, write, build }) => {
  const before = json('data/puzzles.json').puzzles;
  const list = json('data/terms.json');
  for (const n of [1, 10]) list.find((t) => slugify(t.term) === decode(before[n - 1].termId)).real += ' Appended for the test.';
  write('data/terms.json', list);
  build([AT_3]);
  const after = json('data/puzzles.json').puzzles;
  assert.deepEqual(after[0], before[0]);
  assert.ok(after[9].hint.endsWith('Appended for the test.'));
  // and it cannot lose its term
  list.find((t) => slugify(t.term) === decode(before[0].termId)).term += ' renamed';
  write('data/terms.json', list);
  refused(() => build([AT_3]), /Frozen puzzle #1 points to/);
}));
test('--redeal keeps everything frozen and keeps the spacing rules after it', () => throwaway(({ json, build }) => {
  const before = json('data/puzzles.json').puzzles;
  build(['--redeal', '--as-of=2026-12-20T12:00:00Z']);        // frozen through #21
  const after = json('data/puzzles.json').puzzles;
  assert.deepEqual(after.slice(0, 21), before.slice(0, 21));
  assert.deepEqual(after.map((p) => p.id).sort(), before.map((p) => p.id).sort());
  const m = measure(after.map((p) => decode(p.answer).length));
  assert.deepEqual(m.longRuns, []);
  assert.ok(m.thinWindows.length === 0 || m.thinWindows[0] > m.longDays.at(-2));
}));
test('seeded shuffle', () => {
  const list = [...Array(50).keys()];
  assert.deepEqual(core.seededShuffle(list, 'a'), core.seededShuffle(list, 'a'));
  assert.notDeepEqual(core.seededShuffle(list, 'a'), core.seededShuffle(list, 'b'));
  assert.deepEqual(core.seededShuffle(list, 'a').sort((x, y) => x - y), list);
});

// ---------- Leak rules ----------
const term = (name) => terms.find((t) => t.term === name);
const puzzleFor = (answer) => derive(terms).eligible.find((p) => p.answer === answer);
const entry = (name, playful, real) => derive([{ term: name, playful, real, category: 'Behind the Ad' }]).eligible[0];
const R = core.REDACT;

test('stems: first five letters; shorter words only as themselves or a plural', () => {
  for (const [a, b] of [['evidence', 'Evidence'], ['triggered', 'Trigger'], ['market', 'Marketing'], ['drugs', 'Drug'], ['costs', 'Cost'], ['patient’s', 'Patient']]) assert.ok(sameStem(a, b), `${a}/${b}`);
  for (const [a, b] of [['really', 'Real'], ['enacted', 'Act'], ['representative', 'Rep'], ['word', 'World']]) assert.ok(!sameStem(a, b), `${a}/${b}`);
  assert.deepEqual(contentWords('Instructions for Use'), ['Instructions', 'Use']);
  assert.deepEqual(contentWords('Over-the-Counter'), ['Over', 'Counter']);
  assert.deepEqual(contentWords('Value. Access. Pricing.'), ['Value', 'Access', 'Pricing']);
});
test('RWE: every expansion word is in the Reality, so it is caught, and it stays held', () => {
  const t = term('RWE (Real World Evidence)');
  assert.deepEqual(expansionsShown(t.real, ['Real World Evidence']), ['Real World Evidence']);
  const p = puzzleFor('RWE');
  assert.deepEqual(expansionsShown(p.hint, ['Real World Evidence']), []);
  assert.ok(p.reasons.some((r) => r.startsWith('Held by hand')));
  assert.ok(!data.puzzles.some((x) => decode(x.answer) === 'RWE'));
});
test('TPS: the leading "The" counts as an initial', () => {
  assert.equal(spelledOut(term('TPS (Tumor Proportion Score)').playful, 'TPS'), 'The percentage score');
  assert.ok(puzzleFor('TPS').reasons.some((r) => r.startsWith('Pitch clue: initials')));
  // and little words may still be skipped
  assert.ok(spelledOut('A list of target pages for sale.', 'TPS'));
  assert.ok(spelledOut('Response Evaluation Criteria In Solid Tumors', 'RECIST'));
});
test('a clean case is left alone', () => {
  const p = entry('QZX (Quiet Zebra Xylophone)', 'A noisy animal that never plays.', 'A made-up entry used only to check that nothing is hidden here.');
  assert.deepEqual([p.reasons, p.hint, p.shown], [[], p.plain, []]);
  // one word of three is not enough
  assert.deepEqual(hideExpansion('The world has plenty of room for this claim.', ['Real World Evidence']).shown, []);
});
test('how many words give a parenthetical away', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(wordsNeeded), [1, 2, 2, 3, 4, 4]);
});
test('all but one: two of three words are enough, one of two is not', () => {
  const hint = hideExpansion('The world has plenty of evidence for this claim.', ['Real World Evidence']);
  assert.equal(hint.hint, `The ${R} has plenty of ${R} for this claim.`);
  assert.equal(hint.problem, null);
  assert.deepEqual(hideExpansion('How long a response is expected to last here.', ['Duration of Response']).shown, []);
  assert.deepEqual(expansionsShown('A federal agency for disease control and public safety.', ['Centers for Disease Control and Prevention']), []);
  assert.equal(expansionsShown('It works on disease control and prevention.', ['Centers for Disease Control and Prevention']).length, 1);
  const pitch = entry('QZX (Quiet Zebra Xylophone)', 'The zebra plays a xylophone.', 'A made-up entry used only in this test.');
  assert.deepEqual(pitch.reasons, ['Pitch clue: 2 of the 3 words of "Quiet Zebra Xylophone" appear']);
});
test('two thirds in the Reality: hidden when enough is left to read, held when not', () => {
  const hidden = entry('QZX (Quiet Zebra Xylophone)', 'Nothing to see.', 'An animal such as a zebra, asked to play a xylophone for an hour.');
  assert.deepEqual([hidden.reasons, hidden.hint], [[], `An animal such as a ${R}, asked to play a ${R} for an hour.`]);
  const held = entry('QZX (Quiet Zebra Xylophone)', 'Nothing to see.', 'Zebra, xylophone, zebra, xylophone, and the zebra once more at the end of it.');
  assert.ok(held.reasons.some((r) => /5 bars/.test(r)), held.reasons);
});
test('a phrase read and allowed releases only the initials match it names', () => {
  const p = puzzleFor('PBM');
  assert.deepEqual(p.reasons, []);
  assert.ok(p.clue.includes('prices between manufacturers'));
  assert.deepEqual(expansionsShown(p.hint, ['Pharmacy Benefit Manager']), []);
  assert.ok(data.puzzles.some((x) => decode(x.answer) === 'PBM'));
  assert.ok(spelledOut(p.clue, 'PBM'), 'the check itself still sees it');
});
test('a Reality that holds every expansion word gets them hidden', () => {
  const p = entry('QZX (Quiet Zebra Xylophone)', 'Nothing to see.', 'An instrument kept quietly beside the zebra enclosure, where xylophones are rarely heard by anyone.');
  assert.deepEqual(p.reasons, []);
  assert.equal(p.hint, `An instrument kept ${R} beside the ${R} enclosure, where ${R} are rarely heard by anyone.`);
  const nda = puzzleFor('NDA');
  assert.deepEqual(nda.reasons, []);
  assert.equal(nda.hint, `The formal ${R} submitted to the FDA requesting approval to market a ${R} in the United States.`);
});
test('held: too many bars, too few words left, or every word in the Pitch', () => {
  const bars = entry('QZX (Quiet Zebra Xylophone)', 'Nothing to see.', 'Quiet days, a zebra, one xylophone and then quiet again for the rest of the week.');
  assert.ok(bars.reasons.some((r) => /4 bars/.test(r)), bars.reasons);
  const thin = entry('QZX (Quiet Zebra Xylophone)', 'Nothing to see.', 'A quiet zebra with a xylophone.');
  assert.ok(thin.reasons.some((r) => /3 readable words/.test(r)), thin.reasons);
  const pitch = entry('QZX (Quiet Zebra Xylophone)', 'The zebra plays its xylophone quietly.', 'A made-up entry used only in this test.');
  assert.ok(pitch.reasons.includes('Pitch clue: 3 of the 3 words of "Quiet Zebra Xylophone" appear'), pitch.reasons);
  for (const answer of ['EHR', 'EMA', 'MLR', 'TRAE', 'PHQ']) assert.ok(puzzleFor(answer).reasons.length, answer);
});
test('hiding words never releases a puzzle the other checks hold', () => {
  for (const answer of ['DTC', 'MBC', 'TPP']) assert.ok(puzzleFor(answer).reasons.some((r) => /initials/.test(r)), answer);
});
test('no published puzzle shows enough expansion words to give itself away', () => {
  const bySlug = new Map(derive(terms).eligible.map((p) => [p.slug, p]));
  for (const x of data.puzzles) {
    const names = (bySlug.get(decode(x.termId)).name.match(/\([^()]*\)/g) || []).map((n) => n.slice(1, -1));
    assert.deepEqual([...expansionsShown(x.clue, names), ...expansionsShown(x.hint, names)], [], `#${x.number}`);
  }
});

test('the reading list finds abbreviations spelled out beside their words', () => {
  const found = abbreviations('Also goes by OL (Opinion Leader), TL (Thought Leader), or KEE. See Prescribing Information (PI) and QRY (#### Review Yield).');
  assert.deepEqual(found.map((a) => a.short).sort(), ['OL', 'PI', 'QRY', 'TL']);
  assert.deepEqual(abbreviations('A plain sentence (with an aside) about the FDA.'), []);
});

// ---------- Leaks a player can see: answer, ending, other abbreviations, other expansions ----------
const QRX_TERM = candidate({ term: 'QRX (Quarterly Review Exchange)' });
test('leak (a): the answer as a whole word, in any case', () => {
  for (const text of ['Cleared as QRX today.', 'Cleared as qrx today.', 'Cleared (QRX).']) {
    assert.ok(leaks(text, QRX_TERM).some((r) => /^answer survives/.test(r)), text);
    assert.ok(leaksIn(text, 'QRX').some((h) => h.rule === 'a'), text);
  }
  assert.deepEqual(leaks('Cleared for release, then dispatched.', QRX_TERM), []);
  assert.deepEqual(leaksIn('Qrxdoc and the qrxs-of-old are other words.', 'QRX').filter((h) => h.rule === 'a'), []);
});
test('leak (b): the answer with a plural or possessive ending', () => {
  for (const text of ['Several QRXs are waiting.', 'The QRX’s status.', "The qrx's status.", 'Two qrxs.']) {
    assert.ok(leaks(text, QRX_TERM).some((r) => /^answer survives/.test(r)), text);
    assert.ok(leaksIn(text, 'QRX').some((h) => h.rule === 'b'), text);
  }
});
test('leak (c): another abbreviation spelled out beside its words, either way round', () => {
  for (const text of ['It follows QRY (Quarterly Review Yield).', 'It follows Quarterly Review Yield (QRY).', 'It follows QRY (#### Review Yield).']) {
    const bars = text.split('####').join(core.REDACT);
    assert.ok(leaks(bars, QRX_TERM).some((r) => /^another abbreviation is spelled out/.test(r)), text);
    assert.ok(leaksIn(bars, 'QRX').some((h) => h.rule === 'c'), text);
  }
  assert.deepEqual(leaks('A plain sentence (with an aside) about review.', QRX_TERM), []);
});
test('leak (c): the case that got through, held before and after the words are hidden', () => {
  const sibling = [
    { term: 'QRY (Quarterly Review Yield)', category: 'Behind the Ad', playful: 'The magic words for a draft.', real: 'A status denoting that an item has moved into the next stage.' },
    { term: 'QRX (Quarterly Review Exchange)', category: 'Behind the Ad', playful: 'The finish line, one step past QRY.',
      real: 'A status that the piece has completed review and is cleared for release, the step after QRY (Quarterly Review Yield).' },
  ];
  const { eligible } = derive(sibling);
  const afd = eligible.find((p) => p.answer === 'QRX');
  assert.ok(afd.reasons.some((r) => /^Hint 2: another abbreviation/.test(r)), afd.reasons.join('; '));
  assert.ok(afd.hint.includes(core.REDACT));
  assert.equal(eligible.find((p) => p.answer === 'QRY').reasons.length, 0);
});
test('leak (d): words that spell the answer, from an expansion the term does not give', () => {
  const found = leaks('Think of a Quick Rapid Xylophone.', QRX_TERM);
  assert.ok(found.some((r) => /^initials spell out/.test(r)), found.join('; '));
  assert.ok(leaksIn('Think of a Quick Rapid Xylophone.', 'QRX').some((h) => h.rule === 'd'));
  assert.deepEqual(leaksIn('Think of something done quickly.', 'QRX').filter((h) => h.rule === 'd'), []);
});
test('the sweep reads clues and hints of every scheduled puzzle, and says where', () => {
  const answer = (a) => Buffer.from(a).toString('base64');
  const hits = sweep([{ number: 7, answer: answer('QRX'), clue: 'Clean line.', hint: `Past QRY (${core.REDACT} Review Yield) and two QRXs.` }]);
  assert.deepEqual(hits.map((h) => `${h.number} ${h.part} ${h.rule}`).sort(), ['7 Hint 2 b', '7 Hint 2 c']);
});
test('every scheduled puzzle, frozen or not, is clean unless a person has allowed the phrase', () => {
  const allowed = new Set(Object.keys(ALLOWED));   // an initials phrase in ALLOWED was read by a person
  const bad = sweep(data.puzzles).filter((h) => !(allowed.has(decode(data.puzzles[h.number - 1].termId)) && h.rule === 'd'));
  assert.deepEqual(bad, []);
});

// ---------- Between puzzles: no answer in the fortnight of clues before it; stems two weeks apart ----------
const box = (answer, text) => ({ answer, text });
const info = (rows) => Object.fromEntries(Object.entries(rows).map(([id, [answer, text]]) => [id, box(answer, text)]));
test('an answer on show: as a word, with an ending, or at the start of a longer word', () => {
  assert.ok(mentions('Your QRX is here.', 'QRX'));
  assert.ok(mentions('Two qrxs and the QRX’s status.', 'QRX'));
  assert.ok(!mentions('The qrxdoc is not it.', 'QRX'));
  assert.ok(mentions('Orbits, orbiting and more.', 'ORBIT'));
  assert.ok(!mentions('An orb is not a bit.', 'ORBIT'));
  assert.ok(!mentions(`The ${core.REDACT} is hidden.`, 'ORBIT'));
});
test('pairs: only an earlier text showing a later answer inside 14 days, and stems under 14 days', () => {
  const data = info({ a: ['AAA', 'No mention.'], b: ['BBBBB', 'See bbbbbs.'], c: ['ORBIT', 'Plain.'], d: ['ORBITAL', 'Plain.'] });
  assert.deepEqual(pairs(['b', 'a'], data), []);                          // a later text showing an earlier answer is fine
  assert.deepEqual(pairs(['a', 'b'], data), []);                          // b names itself, not a
  const shown = info({ a: ['AAA', 'Mentions BBBBB.'], b: ['BBBBB', 'Plain.'] });
  assert.deepEqual(pairs(['a', 'b'], shown), [{ kind: 'shows', from: 1, to: 2, gap: 1 }]);
  const far = ['a', ...Array.from({ length: 14 }, (_, i) => `x${i}`), 'b'];
  assert.deepEqual(pairs(far, { ...shown, ...Object.fromEntries(far.filter((id) => id.startsWith('x')).map((id) => [id, box(id.toUpperCase().padEnd(3, 'Z'), 'Plain.')])) }), []);
  assert.deepEqual(pairs(['c', 'd'], data), [{ kind: 'stem', from: 1, to: 2, gap: 1 }]);
});
test('spread: swaps within a length class, never a fixed puzzle, and lists what it cannot fix', () => {
  const rows = { f: ['FFF', 'Mentions GGG.'], g: ['GGG', 'Plain.'], j: ['JJJJ', 'Plain.'] };
  const order = ['f', 'g', ...Array.from({ length: 20 }, (_, i) => { rows[`x${i}`] = [`X${String(i).padStart(2, '0')}`, 'Plain.']; return `x${i}`; }), 'j'];
  const out = spread(order, info(rows), 1);                                  // #1 is fixed; GGG sits right after it
  assert.equal(out.order[0], 'f');
  assert.deepEqual([...out.order].sort(), [...order].sort());
  assert.equal(out.order.at(-1), 'j');                                         // the 4-letter answer stays in its class
  assert.deepEqual(out.left, []);
  assert.ok(out.order.indexOf('g') > 14);
  const stuck = spread(['f', 'g'], info(rows), 2);                              // both fixed: nothing can move
  assert.deepEqual(stuck.left, [{ kind: 'shows', from: 1, to: 2, gap: 1 }]);
});
test('spread: answers sharing a stem end up at least 14 days apart', () => {
  const rows = { l1: ['ORBIT', 'Plain.'], l2: ['ORBITAL', 'Plain.'] };
  const order = ['l1', 'l2', ...Array.from({ length: 18 }, (_, i) => { rows[`y${i}`] = [`${String.fromCharCode(65 + i)}${String.fromCharCode(66 + i)}CDE`, 'Plain.']; return `y${i}`; })];
  assert.equal(pairs(order, info(rows)).filter((p) => p.kind === 'stem').length, 1);
  const out = spread(order, info(rows), 0);
  assert.deepEqual(pairs(out.order, info(rows)), []);
  assert.ok(Math.abs(out.order.indexOf('l1') - out.order.indexOf('l2')) >= 14);
});
test('the published schedule: no answer shows in the 14 days before it, except one frozen pair', () => {
  const infoOf = Object.fromEntries(data.puzzles.map((p) => [p.id, { answer: decode(p.answer), text: `${p.clue} ${p.hint}` }]));
  const found = pairs(data.puzzles.map((p) => p.id), infoOf);
  assert.deepEqual(found.map((p) => `${p.kind} ${p.from}>${p.to}`), ['shows 3>6']);
});

// ---------- Saved games belong to one puzzle ----------
const game = (number, id, answer) => ({ number, id, answer });
test('a saved game with the same id is restored', () => {
  const puzzle = game(9, 'rAAA', 'WIDOW');
  const saved = core.packGame(puzzle, ['DIDDO', 'ALLOW']);
  assert.deepEqual(saved, { id: 'rAAA', guesses: ['DIDDO', 'ALLOW'] });
  assert.deepEqual(core.restoreGame(JSON.parse(JSON.stringify(saved)), puzzle), ['DIDDO', 'ALLOW']);
  assert.deepEqual(core.restoreGame(core.packGame(puzzle, ['DIDDO', 'WIDOW']), puzzle), ['DIDDO', 'WIDOW']);
});
test('a saved game with another id is discarded, even when every guess is the right length', () => {
  const replacement = game(9, 'rBBB', 'ABLER');
  assert.deepEqual(core.restoreGame({ id: 'rAAA', guesses: ['DIDDO', 'ALLOW'] }, replacement), []);
});
test('a saved game with a guess of the wrong length is discarded whole', () => {
  const puzzle = game(9, 'rAAA', 'WIDOW');
  assert.deepEqual(core.restoreGame({ id: 'rAAA', guesses: ['DIDDO', 'FDA'] }, puzzle), []);
  assert.deepEqual(core.restoreGame({ id: 'rAAA', guesses: ['didd0'] }, puzzle), []);
  assert.deepEqual(core.restoreGame({ id: 'rAAA' }, puzzle), []);
});
test('a legacy array is kept at or below the frozen number of this release, dropped above it', () => {
  assert.equal(core.LEGACY_THROUGH, 3);
  assert.deepEqual(core.restoreGame(['DIDDO'], game(core.LEGACY_THROUGH, 'rAAA', 'WIDOW')), ['DIDDO']);
  assert.deepEqual(core.restoreGame(['DIDDO'], game(core.LEGACY_THROUGH + 1, 'rAAA', 'WIDOW')), []);
  assert.deepEqual(core.restoreGame(['DIDDO'], game(core.LEGACY_THROUGH, 'rAAA', 'FDA')), []);
});
test('a same-length replacement does not inherit the old puzzle’s guesses', () => {
  const old = game(20, 'rOLD', 'WIDOW');
  const next = game(20, 'rNEW', 'SWOTS');
  const stored = JSON.parse(JSON.stringify(core.packGame(old, ['DIDDO'])));
  assert.deepEqual(core.restoreGame(stored, old), ['DIDDO']);
  assert.deepEqual(core.restoreGame(stored, next), []);
  assert.deepEqual(core.restoreGame(['DIDDO'], next), []);       // a legacy array above the boundary
});
test('the decoded collection is never read or written by the game store', () => {
  assert.doesNotMatch(read('js/play-core.js'), /rx_decoded/);
  assert.match(read('js/play.js'), /write\(DECODED_KEY, \[\.\.\.set\]\)/);
});

// ---------- Schedule ----------
test('puzzles #1 and #2 have not changed', () => {
  const hash = (p) => createHash('sha256').update(JSON.stringify(p)).digest('hex');
  assert.equal(hash(data.puzzles[0]), '5122ae33ebe0789cf3fd78cc26e6482c1be23419430842f1b81521982147aff9');
  assert.equal(hash(data.puzzles[1]), '53d2da34bc5c947438993b8825f976fb85df40e17ceac93dcc8ad2b656bafc5c');
});
test('the published schedule is spread out until the longer answers run out', () => {
  const letters = data.puzzles.map((p) => decode(p.answer).length);
  const m = measure(letters);
  assert.deepEqual(m.longRuns, []);
  assert.equal(m.longDays.length, letters.filter((n) => n >= 5).length);
  // every window that can still hold two of the remaining long answers does
  assert.ok(m.thinWindows.length === 0 || m.thinWindows[0] > m.longDays.at(-2), `first thin window #${m.thinWindows[0]}`);
});
const pool = (counts) => core.seededShuffle(Object.entries(counts).flatMap(([n, c]) => Array.from({ length: c }, (_, i) => ({ id: `${n}-${i}`, letters: Number(n) }))), 'pool');
const letters = (list) => list.map((p) => p.letters);
test('dealing: both rules hold, kept numbers stay put, each length keeps its order', () => {
  const kept = [{ id: 'a', letters: 3 }, { id: 'b', letters: 8 }];
  const rest = pool({ 3: 60, 4: 20, 6: 40 });
  for (const seed of ['one', 'two', 'three', 'four']) {
    const dealt = deal(kept, rest, seed);
    const m = measure(letters([...kept, ...dealt]));
    assert.deepEqual([m.longRuns, m.thinWindows], [[], []], seed);
    assert.deepEqual(dealt.map((p) => p.id).sort(), rest.map((p) => p.id).sort());
    for (const n of [3, 4, 6]) assert.deepEqual(dealt.filter((p) => p.letters === n), rest.filter((p) => p.letters === n));
    assert.deepEqual(deal(kept, rest, seed), dealt);
    assert.deepEqual(deal(kept, dealt, seed), dealt);
  }
  assert.notDeepEqual(deal(kept, rest, 'one'), deal(kept, rest, 'two'));
});
test('dealing: too many short answers only break the rules at the end', () => {
  const kept = [{ id: 'a', letters: 3 }, { id: 'b', letters: 8 }];
  const dealt = deal(kept, pool({ 3: 90, 4: 8, 7: 10 }), 'x');
  const m = measure(letters([...kept, ...dealt]));
  assert.equal(m.longRuns.length, 1);
  assert.equal(m.longRuns[0][1], kept.length + dealt.length);
  assert.ok(m.thinWindows[0] > m.longDays.at(-2));
});
test('dealing after a later number: a run is not extended across the join', () => {
  const kept = [{ id: 'a', letters: 8 }, { id: 'b', letters: 3 }, { id: 'c', letters: 3 }, { id: 'd', letters: 3 }];
  for (const counts of [{ 3: 12, 4: 6 }, { 3: 12, 4: 6, 5: 6 }]) {
    const m = measure(letters([...kept, ...deal(kept, pool(counts), 'y')]));
    assert.deepEqual(m.longRuns, [], JSON.stringify(counts));
  }
});

// ---------- Publishing and forms ----------
test('answer-naming files are neither committed nor served', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: root }).toString().split('\n');
  assert.deepEqual(tracked.filter((f) => /puzzle_(review|candidates)|^private\//.test(f)), []);
  for (const dir of ['scripts', 'tests', 'private']) assert.match(read('_config.yml'), new RegExp(`^  - ${dir}$`, 'm'));
  assert.ok(!existsSync(new URL('.nojekyll', root)), 'without Jekyll the exclude list does nothing');
});
test('the two forms are told apart by type and subject', () => {
  const html = read('play/index.html');
  const fields = (id) => {
    const form = html.slice(html.indexOf(`<form id="${id}"`), html.indexOf('</form>', html.indexOf(`<form id="${id}"`)));
    return ['_subject', 'type'].map((name) => form.match(new RegExp(`name="${name}" value="([^"]+)"`))?.[1]);
  };
  assert.deepEqual(fields('scenario-form'), ['RxPlained audit scenario suggestion', 'scenario']);
  assert.deepEqual(fields('submit-form'), ['RxPlained term submission', 'term']);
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
