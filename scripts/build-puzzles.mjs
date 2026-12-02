// Builds the Redacted puzzles from data/terms.json.
//
//   data/puzzles.json       what the game loads (answers base64: a casual-spoiler deterrent only)
//   data/puzzle-order.json  the published order
//   private/puzzle_candidates.md   pool report (not committed, not served)
//   private/puzzle_review.md       held and redacted puzzles (not committed, not served)
//
// Frozen puzzles (see frozen.mjs) are copied from the existing data/puzzles.json untouched: their
// position and wording never change, whatever happens to the rules or the dictionary.
//
// Same input, same output, with no unseeded randomness. The clock is read only to find the frozen
// numbers; it changes nothing unless the input has changed.
//   node scripts/build-puzzles.mjs        (or: npm run build:puzzles)
//   node scripts/build-puzzles.mjs --redeal
//       deals every puzzle that is not frozen again (see deal.mjs).
//   node scripts/build-puzzles.mjs --redeal-after=N
//       the same, keeping #1 to #N. N cannot be below the frozen number.
//   --as-of=<ISO time>  treat this as the current time (tests).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import core from '../js/play-core.js';
import { deal, measure } from './deal.mjs';
import { pairs, spread } from './leakguard.mjs';
import { earliestDate, frozenThrough } from './frozen.mjs';
import { ALLOWED, APPROVED, HOLD, PUZZLE_EPOCH, PUZZLE_SEED } from './puzzle-config.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const path = (p) => join(ROOT, p);
const { REDACT } = core;
const MIN_POOL = 120;
// A hint with expansion words hidden is only published if it still reads as a sentence.
const MAX_BARS = 3;
const MIN_READABLE = 6;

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
  out = hideWords(out, (w) => (stem && w.toLowerCase().includes(stem)) || w.includes(c.answer));
  return tidy(out);
}

const hideWords = (text, test) => text.split(REDACT).map((part) => part.replace(WORD, (w) => (test(w) ? REDACT : w))).join(REDACT);

// Bars that touch read as one.
function tidy(text) {
  const bar = escapeRegex(REDACT);
  return text
    .replace(new RegExp(`${bar}\\s*\\(\\s*${bar}\\s*\\)`, 'g'), REDACT)
    .replace(new RegExp(`${bar}(?:[ -]+${bar})+`, 'g'), REDACT);
}

// ---------- The words of the parenthetical, wherever they turn up ----------
const STOPWORDS = new Set(['a', 'an', 'and', 'of', 'the', 'for', 'to', 'in', 'on', 'per', 'vs', 'with']);
const STEM = 5;
const bare = (w) => w.toLowerCase().replace(/['’]s$/, '');
const visibleWords = (text) => text.split(REDACT).join(' | ').match(WORD) || [];
export const contentWords = (expansion) => (expansion.match(WORD) || []).filter((w) => !STOPWORDS.has(bare(w)));

// Same first five letters. A shorter word has no five letters to share, so it must be the same
// word, give or take a plural.
export function sameStem(word, target) {
  const a = bare(word);
  const b = bare(target);
  if (a.length >= STEM && b.length >= STEM) return a.slice(0, STEM) === b.slice(0, STEM);
  const forms = (x) => [x, `${x}s`, `${x}es`];
  return forms(a).includes(b) || forms(b).includes(a);
}

// How many content words give a parenthetical away: all of one or two, two thirds of three or more.
export const wordsNeeded = (count) => (count >= 3 ? Math.ceil((2 * count) / 3) : count);

// The content words of one parenthetical that are on show, in any order.
export function wordsShown(text, expansion) {
  const seen = visibleWords(text);
  return contentWords(expansion).filter((t) => seen.some((w) => sameStem(w, t)));
}

// The parentheticals with enough of their words on show to give them away.
export function expansionsShown(text, expansions) {
  return expansions.filter((e) => {
    const count = contentWords(e).length;
    return count > 0 && wordsShown(text, e).length >= wordsNeeded(count);
  });
}

export function hideExpansion(hint, expansions) {
  const shown = expansionsShown(hint, expansions);
  if (!shown.length) return { hint, shown, problem: null };
  const targets = shown.flatMap(contentWords);
  const out = tidy(hideWords(hint, (w) => targets.some((t) => sameStem(w, t))));
  const bars = out.split(REDACT).length - 1;
  const readable = visibleWords(out).length;
  const problem = bars > MAX_BARS || readable < MIN_READABLE
    ? `hiding the words of "${shown.join('" and "')}" would leave ${bars} ${bars === 1 ? 'bar' : 'bars'} and ${readable} readable ${readable === 1 ? 'word' : 'words'}`
    : null;
  return { hint: out, shown, problem };
}

// ---------- Abbreviations spelled out beside their words ----------
// "OL (Opinion Leader)" or "Opinion Leader (OL)": an abbreviation with words in the brackets
// beside it, either way round. Used by the build (a hit holds the puzzle) and by the reading list.
const ABBREVIATION = '[A-Z][A-Za-z0-9&/+-]*[A-Z0-9][A-Za-z0-9&/+-]*';
export function abbreviations(text) {
  const found = [];
  const before = new RegExp(`(?<![A-Za-z0-9])(${ABBREVIATION})\\s*\\(([^()]*[a-z]{2}[^()]*)\\)`, 'g');
  const after = new RegExp(`((?:[A-Z][A-Za-z-]*[ -](?:(?:of|for|and|the|to|in|&)[ -])*){1,5}[A-Za-z-]*)\\s*\\((${ABBREVIATION})s?\\b[^()]*\\)`, 'g');
  for (const m of text.matchAll(before)) found.push({ text: m[0], short: m[1], long: m[2] });
  for (const m of text.matchAll(after)) found.push({ text: m[0], short: m[2], long: m[1] });
  return found;
}

// ---------- Leak checks on what a player can see ----------
const MINOR = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);

// Neighbouring words whose first letters spell the answer, read two ways:
//   1. the words exactly as written, so "The percentage score" spells TPS;
//   2. with little words free to be skipped, leading articles among them, as long as the first
//      and last letters come from words that carry meaning.
export function spelledOut(text, answer) {
  const runs = text.split(REDACT).map((run) => run.match(/[A-Za-z]+(?:['’][A-Za-z]+)?/g) || []);
  for (const words of runs) {
    const at = words.map((w) => w[0].toUpperCase()).join('').indexOf(answer);
    if (at !== -1) return words.slice(at, at + answer.length).join(' ');
  }
  for (const words of runs) {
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

// allowed: phrases a person has read and judged to be ordinary wording, for the initials check only.
export function leaks(text, c, allowed = []) {
  const reasons = [];
  const visible = text.split(REDACT).join(' | ');
  const spelled = spelledOut(allowed.reduce((t, phrase) => t.split(phrase).join(REDACT), text), c.answer);
  if (spelled) reasons.push(`initials spell out ("${spelled}")`);
  if (c.answer.length >= 4) {
    const stem = c.answer.slice(0, 4).toLowerCase();
    const hit = (visible.match(WORD) || []).find((w) => w.toLowerCase().includes(stem));
    if (hit) reasons.push(`stem "${stem}" survives (in "${hit}")`);
  }
  const inside = (visible.match(WORD) || []).find((w) => w.includes(c.answer) || answerWord(c.answer).test(w));
  if (inside) reasons.push(`answer survives (in "${inside}")`);
  // Another abbreviation spelled out beside its words (from a different term, or the same one under
  // another name). Where the words overlap the answer's own, hiding them can make it read like the answer.
  const spelledAbbreviation = abbreviations(text.split(REDACT).join('####'))[0];
  if (spelledAbbreviation) reasons.push(`another abbreviation is spelled out ("${spelledAbbreviation.text}")`);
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
    const plain = makeHint(term.real, c);
    const { hint, shown, problem } = hideExpansion(plain, c.expansions);
    const reasons = [
      ...leaks(clue, c, ALLOWED[slug]).map((r) => `Pitch clue: ${r}`),
      ...expansionsShown(clue, c.expansions).map((e) => `Pitch clue: ${wordsShown(clue, e).length} of the ${contentWords(e).length} words of "${e}" appear`),
      // Read before and after hiding: hiding words never releases a puzzle the checks would hold.
      ...[...new Set([...leaks(plain, c, ALLOWED[slug]), ...leaks(hint, c, ALLOWED[slug])])].map((r) => `Hint 2: ${r}`),
      ...(problem ? [`Hint 2: ${problem}`] : []),
      ...(HOLD[slug] ? [`Held by hand: ${HOLD[slug]}`] : []),
    ];
    eligible.push({ id: puzzleId(slug), slug, name: term.term, answer: c.answer, clue, hint, plain, shown, shelf: term.category, reasons });
  }
  return { eligible, excluded };
}

// ---------- Build ----------
function build({ redeal = false, redealAfter = null, asOf = null } = {}) {
  const terms = JSON.parse(readFileSync(path('data/terms.json'), 'utf8'));
  const { eligible, excluded } = derive(terms);
  const approved = new Set(APPROVED);
  for (const slug of approved) {
    if (!eligible.some((p) => p.slug === slug)) throw new Error(`APPROVED lists "${slug}", which is not an eligible term.`);
  }
  for (const slug of Object.keys(HOLD)) {
    if (!eligible.some((p) => p.slug === slug)) throw new Error(`HOLD lists "${slug}", which is not an eligible term.`);
  }
  for (const [slug, phrases] of Object.entries(ALLOWED)) {
    const p = eligible.find((x) => x.slug === slug);
    if (!p) throw new Error(`ALLOWED lists "${slug}", which is not an eligible term.`);
    for (const phrase of phrases) {
      if (![p.clue, p.plain].some((t) => t.includes(phrase))) throw new Error(`ALLOWED phrase "${phrase}" is no longer in "${slug}".`);
    }
  }
  const held = eligible.filter((p) => p.reasons.length && !approved.has(p.slug));
  const usable = eligible.filter((p) => !p.reasons.length || approved.has(p.slug));
  const byId = new Map(usable.map((p) => [p.id, p]));

  const orderFile = path('data/puzzle-order.json');
  const puzzlesFile = path('data/puzzles.json');
  const previous = existsSync(orderFile) ? JSON.parse(readFileSync(orderFile, 'utf8')) : { seed: PUZZLE_SEED, order: [] };
  if (previous.seed !== PUZZLE_SEED) throw new Error('PUZZLE_SEED differs from the seed in data/puzzle-order.json.');
  const published = existsSync(puzzlesFile) ? JSON.parse(readFileSync(puzzlesFile, 'utf8')).puzzles : [];
  const now = asOf ? new Date(asOf) : new Date();
  if (Number.isNaN(now.getTime())) throw new Error(`--as-of is not a time: ${asOf}`);
  const frozen = Math.min(frozenThrough(PUZZLE_EPOCH, now), published.length);
  const slugs = new Set(terms.map((t) => slugify(t.term)));
  for (const p of published.slice(0, frozen)) {
    const slug = Buffer.from(p.termId, 'base64').toString('utf8');
    if (!slugs.has(slug)) throw new Error(`Frozen puzzle #${p.number} points to "${slug}", which is no longer in terms.json. Restore the term's name.`);
  }

  const keep = redeal ? frozen : redealAfter;
  if (keep !== null && !(keep >= frozen && keep <= previous.order.length)) {
    throw new Error(`--redeal-after takes a puzzle number from ${frozen} (frozen at UTC+14) to ${previous.order.length}.`);
  }
  // Numbers up to here keep their puzzle: all of them, unless the rest is being dealt again.
  const fixed = keep === null ? previous.order : previous.order.slice(0, keep);
  const moved = published.slice(0, frozen).filter((p) => fixed[p.number - 1] !== p.id);
  if (moved.length) {
    throw new Error(`data/puzzle-order.json would change frozen puzzle${moved.length > 1 ? 's' : ''} ${moved.map((p) => `#${p.number}`).join(', ')}. `
      + `Everything up to #${frozen} is already visible somewhere (UTC+14) and cannot move.`);
  }
  const gone = fixed.map((id, i) => [id, i + 1]).filter(([id, n]) => n > frozen && !byId.has(id));
  if (gone.length) {
    const why = gone.map(([id, n]) => {
      const p = eligible.find((x) => x.id === id);
      return `  #${n} ${p ? `${p.name}: now held (${p.reasons.join('; ')})` : `${id}: its term was renamed, removed or flagged`}`;
    }).join('\n');
    throw new Error(`Numbered puzzles can no longer be built, and dropping them would renumber the rest:\n${why}\n`
      + 'None of these is frozen yet. Run: node scripts/build-puzzles.mjs --redeal. Or restore the wording, or add the slug to '
      + 'APPROVED in scripts/puzzle-config.mjs. For a renamed term, put its new id in the old slot (the id is "r" plus the first '
      + 'ten hex digits of the SHA-256 of the term slug).');
  }
  const numbered = new Set(previous.order);
  const kept = new Set(fixed);
  const fresh = core.seededShuffle(usable.map((p) => p.id).filter((id) => !numbered.has(id) && !kept.has(id)).sort(), PUZZLE_SEED);
  // A frozen puzzle's length comes from what was published; the term may have changed since.
  const letters = (id) => {
    const old = published.slice(0, frozen).find((p) => p.id === id);
    return old ? Buffer.from(old.answer, 'base64').toString('utf8').length : byId.get(id).answer.length;
  };
  // What a player can see of each puzzle, for the checks between puzzles. Frozen ones as published.
  const describe = (id) => {
    const old = published.slice(0, frozen).find((p) => p.id === id);
    if (old) return { answer: Buffer.from(old.answer, 'base64').toString('utf8'), text: `${old.clue} ${old.hint}` };
    const p = byId.get(id);
    return { answer: p.answer, text: `${p.clue} ${p.hint}` };
  };
  let order;
  if (keep === null) order = [...previous.order, ...fresh];
  else {
    const item = (id) => ({ id, letters: letters(id) });
    const rest = [...previous.order.slice(keep).filter((id) => byId.has(id)), ...fresh];
    order = [...fixed, ...deal(fixed.map(item), rest.map(item), PUZZLE_SEED).map((p) => p.id)];
    // Then swap puzzles of the same length class, after the fixed ones, so that no answer shows in
    // the fortnight of clues before it and answers sharing a stem are two weeks apart.
    const info = Object.fromEntries(order.map((id) => [id, describe(id)]));
    order = spread(order, info, fixed.length).order;
  }
  const between = pairs(order, Object.fromEntries(order.map((id) => [id, describe(id)])));

  const puzzles = order.map((id, i) => {
    if (i < frozen) return published[i];
    const p = byId.get(id);
    return { id, number: i + 1, answer: encode(p.answer), termId: encode(p.slug), clue: p.clue, hint: p.hint, shelf: p.shelf };
  });
  writeFileSync(puzzlesFile, `{"epoch":"${PUZZLE_EPOCH}","puzzles":[\n${puzzles.map((p) => JSON.stringify(p)).join(',\n')}\n]}\n`);
  writeFileSync(orderFile, `${JSON.stringify({ seed: PUZZLE_SEED, order }, null, 1)}\n`);

  const lengths = [3, 4, 5, 6, 7, 8];
  const count = (list, n) => list.filter((p) => p.answer.length === n).length;
  const last = new Date(`${PUZZLE_EPOCH}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() + order.length - 1);
  const short = order.length < MIN_POOL;
  const day = (number) => {
    const d = new Date(`${PUZZLE_EPOCH}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + number - 1);
    return d.toISOString().slice(0, 10);
  };
  const m = measure(order.map(letters));
  mkdirSync(path('private'), { recursive: true });
  writeFileSync(path('private/puzzle_candidates.md'), [
    '# Redacted puzzle pool',
    '',
    'Written by `scripts/build-puzzles.mjs`. Do not edit by hand. Not for publication.',
    '',
    `- Terms in the dictionary: ${terms.length}`,
    `- Eligible (3 to 8 letter short name, one term): ${eligible.length}`,
    `- Held for review: ${held.length}`,
    `- **Usable pool: ${order.length}**`,
    short ? `- **Below the ${MIN_POOL} target.** Nothing weaker was added to fill it.` : `- Meets the ${MIN_POOL} target.`,
    `- Schedule: #1 on ${PUZZLE_EPOCH} to #${order.length} on ${day(order.length)}`,
    `- Left out because the name holds several terms: ${excluded.several.length}`,
    `- Left out by a \`nopuzzle\` flag: ${excluded.flagged.length}`,
    '',
    '## Length distribution',
    '',
    '| Letters | Eligible | Held | Usable |',
    '|---|---|---|---|',
    ...lengths.map((n) => `| ${n} | ${count(eligible, n)} | ${count(held, n)} | ${count(usable, n)} |`),
    '',
    '## Spread across the calendar',
    '',
    `- Runs of more than three 3-letter answers: ${m.longRuns.map(([a, b]) => `#${a} to #${b}`).join(', ') || 'none'}`,
    `- Seven-day windows with fewer than two answers of 5 to 8 letters: ${m.thinWindows.length ? `${m.thinWindows.length}, the first starting at #${m.thinWindows[0]} (${day(m.thinWindows[0])})` : 'none'}`,
    `- Last answer of 5 to 8 letters: ${m.longDays.length ? `#${m.longDays.at(-1)} (${day(m.longDays.at(-1))})` : 'none'}`,
    '',
    '| Week | Puzzles | From | 3 letters | 4 letters | 5 to 8 letters |',
    '|---|---|---|---|---|---|',
    ...m.weeks.map((w, i) => `| ${i + 1} | #${w.from} to #${w.to} | ${day(w.from)} | ${w.three} | ${w.four} | ${w.long} |`),
    '',
    '## Between puzzles',
    '',
    'No answer shows as a word in the clue or hint of a puzzle in the 14 days before it, and answers that share their first four letters are at least 14 days apart. Pairs that could not be separated by swapping puzzles after the fixed ones (frozen or kept) are listed here.',
    '',
    ...(between.length ? between.map((b) => `- ${b.kind === 'shows' ? `#${b.from}'s clue or hint shows the answer of #${b.to}` : `#${b.from} and #${b.to} share a stem`}, ${b.gap} ${b.gap === 1 ? 'day' : 'days'} apart (${day(b.from)}, ${day(b.to)})`) : ['- none']),
    '',
    '## Left out: several terms in one name',
    '',
    ...excluded.several.map((n) => `- ${n}`),
    '',
  ].join('\n'));

  const mark = (s) => s.split(REDACT).join('▮▮▮');
  const entry = (p, status, why, before) => [
    `### ${p.answer} (${status})`,
    '',
    `- Term: ${p.name}`,
    `- Slug: \`${p.slug}\``,
    ...why.map((r) => `- ${r}`),
    '',
    `> Clue: ${mark(p.clue)}`,
    '',
    ...(before ? [`> Hint 2 before: ${mark(p.plain)}`, ''] : []),
    `> Hint 2: ${mark(p.hint)}`,
    '',
  ];
  const byAnswer = (list) => list.slice().sort((a, b) => a.answer.localeCompare(b.answer));
  const hidden = usable.filter((p) => p.shown.length);
  writeFileSync(path('private/puzzle_review.md'), [
    '# Redacted puzzle review',
    '',
    'Written by `scripts/build-puzzles.mjs`. Do not edit by hand. Not for publication.',
    '',
    'To publish a held puzzle after reading it, add its slug to `APPROVED` in `scripts/puzzle-config.mjs` and run `npm run build`. It joins the end of the schedule. To leave a term out for good, give it `"nopuzzle": true` in `data/terms.json`. To hold one the checks missed, add it to `HOLD` in the config, then re-deal the unseen part of the schedule (see the README).',
    '',
    `## Held, not published (${held.length})`,
    '',
    ...byAnswer(held).flatMap((p) => entry(p, 'held', p.reasons)),
    `## Published with expansion words hidden in Hint 2 (${hidden.length})`,
    '',
    ...byAnswer(hidden).flatMap((p) => entry(p, `published, #${order.indexOf(p.id) + 1}`, [`Hidden: "${p.shown.join('", "')}"`], true)),
  ].join('\n'));

  console.log(`Frozen through #${frozen} (date at UTC+14: ${earliestDate(now)})`);
  console.log(`Redacted: ${eligible.length} eligible, ${held.length} held, ${order.length} usable (${lengths.map((n) => `${n}:${count(usable, n)}`).join(' ')})${short ? `; BELOW the ${MIN_POOL} target` : ''}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = {};
  for (const arg of process.argv.slice(2)) {
    let m;
    if (arg === '--redeal') options.redeal = true;
    else if ((m = arg.match(/^--redeal-after=(\d+)$/))) options.redealAfter = Number(m[1]);
    else if ((m = arg.match(/^--as-of=(.+)$/))) [, options.asOf] = m;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (options.redeal && options.redealAfter !== undefined) throw new Error('Use --redeal or --redeal-after=N, not both.');
  build(options);
}
