// Reads every scheduled Redacted puzzle the way a player sees it and reports clues and hints that
// still give the answer away. Frozen puzzles are reported, never changed; the build holds the rest.
//   npm run sweep      writes private/puzzle_sweep.md (not committed, not served)
//
// Four kinds of leak, each read in the visible text only (the bars are not words):
//   a  the answer as a whole word
//   b  the answer with a plural or possessive ending
//   c  an abbreviation spelled out in brackets beside its words, in either order ("OL (Opinion Leader)")
//   d  words whose first letters spell the answer, from any expansion
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import core from '../js/play-core.js';
import { abbreviations, spelledOut } from './build-puzzles.mjs';
import { earliestDate, frozenThrough } from './frozen.mjs';
import { pairs } from './leakguard.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const decode = (s) => Buffer.from(s, 'base64').toString('utf8');
const { REDACT } = core;

// The leaks of one visible text. answer: upper case.
export function leaksIn(text, answer) {
  const found = [];
  const bare = new RegExp(`(?<![A-Za-z0-9])${answer}(?![A-Za-z0-9])`, 'i');
  const ending = new RegExp(`(?<![A-Za-z0-9])${answer}(?:['’]s|s|es)(?![A-Za-z0-9])`, 'i');
  const visible = text.split(REDACT).join(' | ');
  const a = visible.match(bare);
  if (a) found.push({ rule: 'a', text: a[0] });
  const b = visible.match(ending);
  if (b) found.push({ rule: 'b', text: b[0] });
  for (const m of abbreviations(text.split(REDACT).join('####'))) found.push({ rule: 'c', text: m.text });
  const d = spelledOut(text, answer);
  if (d) found.push({ rule: 'd', text: d });
  return found;
}

// Between puzzles: every pair that breaks the fortnight or stem-spacing rule (see leakguard.mjs).
export function crossPairs(puzzles) {
  const info = Object.fromEntries(puzzles.map((p) => [p.id, { answer: decode(p.answer), text: `${p.clue} ${p.hint}` }]));
  return pairs(puzzles.map((p) => p.id), info);
}

// puzzles: the published list. Every hit, with the number it is in.
export function sweep(puzzles) {
  return puzzles.flatMap((p) => {
    const answer = decode(p.answer);
    return [['Clue', p.clue], ['Hint 2', p.hint]].flatMap(([part, text]) => leaksIn(text, answer).map((h) => ({
      number: p.number, part, ...h,
    })));
  });
}

function write(asOf) {
  const now = asOf ? new Date(asOf) : new Date();
  const { epoch, puzzles } = JSON.parse(readFileSync(join(ROOT, 'data/puzzles.json'), 'utf8'));
  const frozen = frozenThrough(epoch, now);
  const hits = sweep(puzzles);
  const between = crossPairs(puzzles);
  const day = (n) => { const [y, m, d] = epoch.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n - 1)).toISOString().slice(0, 10); };
  const names = { a: 'answer as a word', b: 'answer with a plural or possessive', c: 'abbreviation spelled out in brackets', d: 'initials spell the answer' };
  mkdirSync(join(ROOT, 'private'), { recursive: true });
  writeFileSync(join(ROOT, 'private/puzzle_sweep.md'), [
    '# Redacted: leak sweep',
    '',
    'Written by `scripts/sweep.mjs`. Not for publication.',
    '',
    `Frozen through #${frozen} (date at UTC+14: ${earliestDate(now)}). Frozen hits are reported only.`,
    `Scheduled puzzles read: ${puzzles.length}. Hits: ${hits.length}.`,
    '',
    '| Puzzle | Where | Kind | Text |',
    '|---|---|---|---|',
    ...hits.map((h) => `| #${h.number}${h.number <= frozen ? ' (frozen)' : ''} | ${h.part} | ${names[h.rule]} | ${h.text.replace(/\|/g, '/')} |`),
    ...(hits.length ? [] : ['| none | | | |']),
    '',
    '## Between puzzles',
    '',
    'An answer shown as a word in the clue or hint of a puzzle up to 14 days before it, or two answers sharing their first four letters less than 14 days apart.',
    '',
    ...(between.length ? between.map((b) => `- ${b.kind === 'shows' ? `#${b.from}${b.from <= frozen ? ' (frozen)' : ''} shows the answer of #${b.to}${b.to <= frozen ? ' (frozen)' : ''}` : `#${b.from} and #${b.to} share a stem`}, ${b.gap} ${b.gap === 1 ? 'day' : 'days'} apart (${day(b.from)}, ${day(b.to)})`) : ['- none']),
    '',
  ].join('\n'));
  console.log(`Wrote private/puzzle_sweep.md: ${puzzles.length} puzzles, ${hits.length} hits (${hits.filter((h) => h.number <= frozen).length} in frozen puzzles); ${between.length} pairs between puzzles.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const asOf = process.argv.slice(2).find((a) => a.startsWith('--as-of='));
  write(asOf && asOf.slice('--as-of='.length));
}
