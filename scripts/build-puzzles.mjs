// Builds the Redacted puzzles from data/terms.json.
//
//   data/puzzles.json       what the game loads (answers base64: a casual-spoiler deterrent only)
//   data/puzzle-order.json  the published order; numbers already given out never move
//   puzzle_candidates.md    pool report
//   puzzle_review.md        puzzles held back for a person to read
//
// Same input, same output: no clocks and no unseeded randomness.
//   node scripts/build-puzzles.mjs        (or: npm run build:puzzles)
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import core from '../js/play-core.js';
import { APPROVED, HOLD, PUZZLE_EPOCH, PUZZLE_SEED } from './puzzle-config.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const path = (p) => join(ROOT, p);
const { REDACT } = core;
const MIN_POOL = 120;

// Must match slugify() in js/app.js and the page generator.
export const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
const puzzleId = (slug) => `r${createHash('sha256').update(slug).digest('hex').slice(0, 10)}`;
const encode = (s) => Buffer.from(s, 'utf8').toString('base64');
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- Eligibility ----------
const SEPARATORS = / (?:\/|&|vs\.) /;

export function candidate(term) {
  const name = term.term;
  const head = name.split(/ \(| \/ | & | vs\. /)[0];
  if (!/^[A-Za-z]{3,8}$/.test(head)) return null;
  const outside = name.replace(/\([^()]*\)/g, ' ');
  const inside = (name.match(/\(([^()]*)\)/g) || []).map((p) => p.slice(1, -1));
  const several = SEPARATORS.test(outside) || inside.some((p) => /which one\?| vs\. /i.test(p));
  return { head, answer: head.toUpperCase(), expansions: inside, several };
}

// ---------- Redaction ----------
// The answer as a word of its own, with a plural or possessive ending left showing.
const answerWord = (answer) => new RegExp(`(?<![A-Za-z0-9])${answer}(?=(?:['’]s|s|es)?(?![A-Za-z0-9]))`, 'gi');

// The parenthetical, however it is punctuated: "Over the Counter" also matches "over-the-counter".
function expansionPattern(expansion) {
  const words = expansion.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (!words.length) return null;
  return new RegExp(`(?<![A-Za-z0-9])${words.map(escapeRegex).join('[^A-Za-z0-9\\[\\]]+(?:and[^A-Za-z0-9\\[\\]]+)?')}(?:['’]s|s)?(?![A-Za-z0-9])`, 'gi');
}

const WORD = /[A-Za-z0-9]+(?:['’][A-Za-z]+)?/g;

export function makeClue(text, answer) {
  return text.replace(answerWord(answer), REDACT);
}

export function makeHint(text, c) {
  let out = text;
  for (const e of c.expansions) {
    const re = expansionPattern(e);
    if (re) out = out.replace(re, REDACT);
  }
  out = out.replace(answerWord(c.answer), REDACT);
  // Whole words carrying the stem (4+ letter answers), or the capitals themselves ("sNDA" for NDA).
  const stem = c.answer.length >= 4 ? c.answer.slice(0, 4).toLowerCase() : null;
  out = out.split(REDACT).map((part) => part.replace(WORD, (w) => (
    (stem && w.toLowerCase().includes(stem)) || w.includes(c.answer) ? REDACT : w
  ))).join(REDACT);
  const bar = escapeRegex(REDACT);
  return out
    .replace(new RegExp(`${bar}\\s*\\(\\s*${bar}\\s*\\)`, 'g'), REDACT)
    .replace(new RegExp(`${bar}(?:[ -]+${bar})+`, 'g'), REDACT);
}

// ---------- Leak checks on what a player can see ----------
const MINOR = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);

// Neighbouring words whose first letters spell the answer. Little words in between may count or be
// skipped, but the first and last letters must come from words that carry meaning.
export function spelledOut(text, answer) {
  for (const run of text.split(REDACT)) {
    const words = (run.match(/[A-Za-z]+(?:['’][A-Za-z]+)?/g) || []);
    const lower = words.map((w) => w.toLowerCase());
    const walk = (i, k, used) => {
      if (k === answer.length) return used;
      if (i >= words.length) return null;
      const minor = MINOR.has(lower[i]);
      if (lower[i][0] === answer[k].toLowerCase() && !(minor && (k === 0 || k === answer.length - 1))) {
        const found = walk(i + 1, k + 1, [...used, words[i]]);
        if (found) return found;
      }
      return k > 0 && minor ? walk(i + 1, k, [...used, words[i]]) : null;
    };
    for (let i = 0; i < words.length; i++) {
      const found = walk(i, 0, []);
      if (found) return found.join(' ');
    }
  }
  // Capitalized words picked out of the sentence: "(Strengths) ... (Weaknesses) ... (Threats)".
  const capitals = text.split(REDACT).join(' ').match(/\b[A-Z][a-z]+/g) || [];
  const at = capitals.map((w) => w[0]).join('').indexOf(answer);
  return at === -1 ? null : capitals.slice(at, at + answer.length).join(' … ');
}

// Every word of the parenthetical on show, in any order: "an organization that purchases ... group"
// for Group Purchasing Organization. Compared by first six letters. This only advises a reader:
// the puzzle is still published.
export function wordsGiven(text, expansion) {
  const stems = (s) => (s.toLowerCase().match(/[a-z]+/g) || []);
  const wanted = stems(expansion).filter((w) => !MINOR.has(w)).map((w) => w.slice(0, 6));
  const seen = stems(text);
  return wanted.length > 1 && wanted.every((w) => seen.some((s) => s.startsWith(w)));
}

export function leaks(text, c) {
  const reasons = [];
  const visible = text.split(REDACT).join(' | ');
  const spelled = spelledOut(text, c.answer);
  if (spelled) reasons.push(`initials spell out ("${spelled}")`);
  if (c.answer.length >= 4) {
    const stem = c.answer.slice(0, 4).toLowerCase();
    const hit = (visible.match(WORD) || []).find((w) => w.toLowerCase().includes(stem));
    if (hit) reasons.push(`stem "${stem}" survives (in "${hit}")`);
  }
  const inside = (visible.match(WORD) || []).find((w) => w.includes(c.answer) || new RegExp(`^${c.answer}$`, 'i').test(w));
  if (inside) reasons.push(`answer survives (in "${inside}")`);
  for (const e of c.expansions) {
    const re = expansionPattern(e);
    const m = re && visible.match(re);
    if (m) reasons.push(`the parenthetical appears ("${m[0]}")`);
  }
  return reasons;
}

export function derive(terms) {
  const eligible = [];
  const excluded = { several: [], flagged: [] };
  for (const term of terms) {
    const c = candidate(term);
    if (!c) continue;
    if (term.nopuzzle) { excluded.flagged.push(term.term); continue; }
    if (c.several) { excluded.several.push(term.term); continue; }
    const slug = slugify(term.term);
    const clue = makeClue(term.playful, c.answer);
    const hint = makeHint(term.real, c);
    const reasons = [
      ...leaks(clue, c).map((r) => `Pitch clue: ${r}`),
      ...leaks(hint, c).map((r) => `Hint 2: ${r}`),
      ...(HOLD[slug] ? [`Held by hand: ${HOLD[slug]}`] : []),
    ];
    const notes = c.expansions.flatMap((e) => [['Pitch clue', clue], ['Hint 2', hint]]
      .filter(([, text]) => wordsGiven(text.split(REDACT).join(' | '), e))
      .map(([where]) => `${where}: every word of "${e}" appears, scattered`));
    eligible.push({ id: puzzleId(slug), slug, name: term.term, answer: c.answer, clue, hint, shelf: term.category, reasons, notes });
  }
  return { eligible, excluded };
}

// ---------- Build ----------
function build() {
  const terms = JSON.parse(readFileSync(path('data/terms.json'), 'utf8'));
  const { eligible, excluded } = derive(terms);
  const approved = new Set(APPROVED);
  for (const slug of approved) {
    if (!eligible.some((p) => p.slug === slug)) throw new Error(`APPROVED lists "${slug}", which is not an eligible term.`);
  }
  for (const slug of Object.keys(HOLD)) {
    if (!eligible.some((p) => p.slug === slug)) throw new Error(`HOLD lists "${slug}", which is not an eligible term.`);
  }
  const held = eligible.filter((p) => p.reasons.length && !approved.has(p.slug));
  const usable = eligible.filter((p) => !p.reasons.length || approved.has(p.slug));
  const byId = new Map(usable.map((p) => [p.id, p]));

  const orderFile = path('data/puzzle-order.json');
  const previous = existsSync(orderFile) ? JSON.parse(readFileSync(orderFile, 'utf8')) : { seed: PUZZLE_SEED, order: [] };
  if (previous.seed !== PUZZLE_SEED) throw new Error('PUZZLE_SEED differs from the seed in data/puzzle-order.json.');
  const gone = previous.order.map((id, i) => [id, i + 1]).filter(([id]) => !byId.has(id));
  if (gone.length) {
    const why = gone.map(([id, n]) => {
      const p = eligible.find((x) => x.id === id);
      return `  #${n} ${p ? `${p.name}: now held (${p.reasons.join('; ')})` : `${id}: its term was renamed, removed or flagged`}`;
    }).join('\n');
    throw new Error(`Published puzzles can no longer be built, and dropping them would renumber the rest:\n${why}\n`
      + 'Restore the wording, or add the slug to APPROVED in scripts/puzzle-config.mjs. To drop a puzzle that has not been played yet, '
      + 'move the last id in data/puzzle-order.json into its slot. For a renamed term, '
      + 'put its new id in the old slot (the id is "r" plus the first ten hex digits of the SHA-256 of the term slug).');
  }
  const known = new Set(previous.order);
  const fresh = usable.map((p) => p.id).filter((id) => !known.has(id)).sort();
  const order = [...previous.order, ...core.seededShuffle(fresh, PUZZLE_SEED)];

  const puzzles = order.map((id, i) => {
    const p = byId.get(id);
    return { id, number: i + 1, answer: encode(p.answer), termId: encode(p.slug), clue: p.clue, hint: p.hint, shelf: p.shelf };
  });
  writeFileSync(path('data/puzzles.json'), `{"epoch":"${PUZZLE_EPOCH}","puzzles":[\n${puzzles.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`);
  writeFileSync(orderFile, `${JSON.stringify({ seed: PUZZLE_SEED, order }, null, 1)}\n`);

  const lengths = [3, 4, 5, 6, 7, 8];
  const count = (list, n) => list.filter((p) => p.answer.length === n).length;
  const last = new Date(`${PUZZLE_EPOCH}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() + order.length - 1);
  const short = order.length < MIN_POOL;
  writeFileSync(path('puzzle_candidates.md'), [
    '# Redacted puzzle pool',
    '',
    'Written by `scripts/build-puzzles.mjs`. Do not edit by hand.',
    '',
    `- Terms in the dictionary: ${terms.length}`,
    `- Eligible (3 to 8 letter short name, one term): ${eligible.length}`,
    `- Held for review: ${held.length}`,
    `- **Usable pool: ${order.length}**`,
    short ? `- **Below the ${MIN_POOL} target.** Nothing weaker was added to fill it.` : `- Meets the ${MIN_POOL} target.`,
    `- Schedule: #1 on ${PUZZLE_EPOCH} to #${order.length} on ${last.toISOString().slice(0, 10)}`,
    `- Left out because the name holds several terms: ${excluded.several.length}`,
    `- Left out by a \`nopuzzle\` flag: ${excluded.flagged.length}`,
    '',
    '## Length distribution',
    '',
    '| Letters | Eligible | Held | Usable |',
    '|---|---|---|---|',
    ...lengths.map((n) => `| ${n} | ${count(eligible, n)} | ${count(held, n)} | ${count(usable, n)} |`),
    '',
    '## Left out: several terms in one name',
    '',
    ...excluded.several.map((n) => `- ${n}`),
    '',
  ].join('\n'));

  const mark = (s) => s.split(REDACT).join('▮▮▮');
  const entry = (p, status, why) => [
    `### ${p.answer} (${status})`,
    '',
    `- Term: ${p.name}`,
    `- Slug: \`${p.slug}\``,
    ...why.map((r) => `- ${r}`),
    '',
    `> Clue: ${mark(p.clue)}`,
    '',
    `> Hint 2: ${mark(p.hint)}`,
    '',
  ];
  const byAnswer = (list) => list.slice().sort((a, b) => a.answer.localeCompare(b.answer));
  const advised = usable.filter((p) => p.notes.length);
  writeFileSync(path('puzzle_review.md'), [
    '# Redacted puzzle review',
    '',
    'Written by `scripts/build-puzzles.mjs`. Do not edit by hand.',
    '',
    'To publish a held puzzle after reading it, add its slug to `APPROVED` in `scripts/puzzle-config.mjs` and run `npm run build`. It joins the end of the schedule. To leave a term out for good, give it `"nopuzzle": true` in `data/terms.json`. To hold one the checks missed, add it to `HOLD` in the config (an already published puzzle cannot be dropped without choosing its replacement: the build says how).',
    '',
    `## Held, not published (${held.length})`,
    '',
    ...byAnswer(held).flatMap((p) => entry(p, 'held', p.reasons)),
    `## Published, worth a look (${advised.length})`,
    '',
    'Not flagged by the hold rules, but the words of the expansion all appear somewhere in the text.',
    '',
    ...byAnswer(advised).flatMap((p) => entry(p, 'published', p.notes)),
  ].join('\n'));

  console.log(`Redacted: ${eligible.length} eligible, ${held.length} held, ${order.length} usable (${lengths.map((n) => `${n}:${count(usable, n)}`).join(' ')})${short ? `; BELOW the ${MIN_POOL} target` : ''}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) build();
