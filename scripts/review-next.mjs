// A reading list for a person: the next puzzles as players will see them, and published puzzles
// that spell out an abbreviation of something else. Writes private/puzzle_review_next_21.md.
//   npm run review          (add -- --as-of=<ISO time> to look from another moment)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import core from '../js/play-core.js';
import { contentWords, sameStem, slugify } from './build-puzzles.mjs';
import { earliestDate, frozenThrough } from './frozen.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const COUNT = 21;
const decode = (s) => Buffer.from(s, 'base64').toString('utf8');
const shown = (s) => s.split(core.REDACT).join('####');

// "OL (Opinion Leader)" or "Opinion Leader (OL)": an abbreviation with words in the brackets
// beside it, either way round. Returns the matching stretch of text.
const ABBREVIATION = '[A-Z][A-Za-z0-9&/+-]*[A-Z0-9][A-Za-z0-9&/+-]*';
export function abbreviations(text) {
  const found = [];
  const before = new RegExp(`(?<![A-Za-z0-9])(${ABBREVIATION})\\s*\\(([^()]*[a-z]{2}[^()]*)\\)`, 'g');
  const after = new RegExp(`((?:[A-Z][A-Za-z-]*[ -](?:(?:of|for|and|the|to|in|&)[ -])*){1,5}[A-Za-z-]*)\\s*\\((${ABBREVIATION})s?\\b[^()]*\\)`, 'g');
  for (const m of text.matchAll(before)) found.push({ text: m[0], short: m[1], long: m[2] });
  for (const m of text.matchAll(after)) found.push({ text: m[0], short: m[2], long: m[1] });
  return found;
}

// Does the stretch point at the puzzle's own answer?
function overlap(a, term, answer) {
  const own = (term.term.match(/\(([^()]*)\)/g) || []).flatMap((p) => contentWords(p.slice(1, -1)));
  const words = contentWords(a.long).filter((w) => own.some((o) => sameStem(w, o)));
  const short = a.short.toUpperCase();
  const letters = short.length > 1 && (answer.includes(short) || short.includes(answer));
  return [
    ...(words.length ? [`shares "${[...new Set(words)].join('", "')}" with this term`] : []),
    ...(letters ? ['its letters sit inside the answer, or the answer inside them'] : []),
  ];
}

function write(asOf) {
  const now = asOf ? new Date(asOf) : new Date();
  const { epoch, puzzles } = JSON.parse(readFileSync(join(ROOT, 'data/puzzles.json'), 'utf8'));
  const terms = new Map(JSON.parse(readFileSync(join(ROOT, 'data/terms.json'), 'utf8')).map((t) => [slugify(t.term), t]));
  const frozen = frozenThrough(epoch, now);
  const date = (n) => { const [y, m, d] = epoch.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n - 1)).toISOString().slice(0, 10); };
  const next = puzzles.slice(frozen, frozen + COUNT);

  const flagged = puzzles.flatMap((p) => {
    const answer = decode(p.answer);
    const term = terms.get(decode(p.termId));
    return [['Clue', p.clue], ['Hint 2', p.hint]].flatMap(([where, text]) => abbreviations(shown(text)).map((a) => ({
      number: p.number, where, ...a, why: overlap(a, term, answer),
    })));
  });
  const row = (f) => `| #${f.number}${f.number <= frozen ? ' (frozen)' : ''} | ${f.where} | ${f.text.replace(/\|/g, '/')} | ${f.why.join('; ') || 'no overlap found'} |`;

  mkdirSync(join(ROOT, 'private'), { recursive: true });
  const file = join(ROOT, 'private/puzzle_review_next_21.md');
  writeFileSync(file, [
    '# Redacted: reading list',
    '',
    'Written by `scripts/review-next.mjs`. Not for publication.',
    '',
    `Frozen through #${frozen} (date at UTC+14: ${earliestDate(now)}). Below: #${frozen + 1} to #${frozen + next.length}.`,
    'Answers are only in the key at the very end.',
    '',
    ...next.flatMap((p) => [
      `## #${p.number}, ${date(p.number)}`,
      '',
      `- Letters: ${decode(p.answer).length}`,
      `- Shelf (Hint 1, after guess ${core.SHELF_HINT_AFTER}): ${p.shelf}`,
      '',
      `**Clue:** ${shown(p.clue)}`,
      '',
      `**Hint 2** (after guess ${core.REALITY_HINT_AFTER}): ${shown(p.hint)}`,
      '',
    ]),
    '## Abbreviations spelled out inside published puzzles',
    '',
    'Every clue or hint in the schedule that puts an abbreviation beside its words in brackets. Those that overlap their own answer come first.',
    '',
    '| Puzzle | Where | Text | Overlap with the answer |',
    '|---|---|---|---|',
    ...flagged.sort((a, b) => (b.why.length > 0) - (a.why.length > 0) || a.number - b.number).map(row),
    ...(flagged.length ? [] : ['| none | | | |']),
    '',
    '## Answer key (spoilers)',
    '',
    ...[...new Set([...next.map((p) => p.number), ...flagged.map((f) => f.number)])].sort((a, b) => a - b)
      .map((n) => `- #${n}: ${terms.get(decode(puzzles[n - 1].termId)).term}`),
    '',
  ].join('\n'));
  console.log(`Wrote private/puzzle_review_next_21.md: #${frozen + 1} to #${frozen + next.length}; ${flagged.length} abbreviation matches, ${flagged.filter((f) => f.why.length).length} overlapping.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const asOf = process.argv.slice(2).find((a) => a.startsWith('--as-of='));
  write(asOf && asOf.slice('--as-of='.length));
}
