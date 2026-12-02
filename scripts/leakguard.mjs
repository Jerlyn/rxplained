// Two soft constraints on the order of the unplayed puzzles, applied after the stratified deal by
// swapping puzzles of the same length class (so the spacing the deal built is never disturbed):
//
//   1. Nobody's answer shows as a whole word (a plural or possessive counts) in the visible clue or
//      hint of a puzzle scheduled in the WINDOW days before it.
//   2. Answers that share a stem (the first four letters) are at least STEM_GAP days apart. Two
//      weeks apart is also never adjacent weeks, whichever day the week starts on.
//
// Pure and deterministic. A pair that no swap can fix is relaxed and listed, not hidden.
import core from '../js/play-core.js';

export const WINDOW = 14;
export const STEM_GAP = 14;
const STEM = 4;

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Is the answer on show in this clue or hint? As a word of its own (a plural or possessive counts),
// or, for answers of five letters or more, as the start of a longer word ("copayments" for COPAY).
// Bars are not words.
export function mentions(text, answer) {
  const visible = text.split(core.REDACT).join(' | ');
  const tail = answer.length >= 5 ? '[A-Za-z]*' : "(?:['’]s|s|es)?(?![A-Za-z0-9])";
  return new RegExp(`(?<![A-Za-z0-9])${escape(answer)}${tail}`, 'i').test(visible);
}

export const stemOf = (answer) => (answer.length >= STEM ? answer.slice(0, STEM) : null);

// info: id -> { answer (upper case), text (clue and hint, bars kept) }. order: ids, index 0 is #1.
// Every pair that breaks a constraint, as { kind, from, to, gap } with 1-based numbers and gap in days.
export function pairs(order, info, { window = WINDOW, stemGap = STEM_GAP } = {}) {
  const found = [];
  const cache = new Map();
  const shows = (a, b) => {
    const key = `${a}>${b}`;
    if (!cache.has(key)) cache.set(key, mentions(info[a].text, info[b].answer));
    return cache.get(key);
  };
  for (let i = 0; i < order.length; i++) {
    for (let j = i + 1; j < order.length && j - i <= Math.max(window, stemGap); j++) {
      const gap = j - i;
      if (gap <= window && shows(order[i], order[j])) found.push({ kind: 'shows', from: i + 1, to: j + 1, gap });
      const a = stemOf(info[order[i]].answer);
      if (gap < stemGap && a && a === stemOf(info[order[j]].answer)) found.push({ kind: 'stem', from: i + 1, to: j + 1, gap });
    }
  }
  return found;
}

const lengthClass = (answer) => (answer.length <= 4 ? answer.length : 5);

// Swaps puzzles after number `fixed` until nothing improves. Returns the new order and what is left.
export function spread(order, info, fixed, options = {}) {
  const out = order.slice();
  const cost = () => pairs(out, info, options).length;
  let best = cost();
  for (let pass = 0; best > 0 && pass < 200; pass++) {
    const bad = pairs(out, info, options);
    let move = null;
    for (const pair of bad) {
      for (const at of [pair.to - 1, pair.from - 1]) {
        if (at < fixed) continue;
        const cls = lengthClass(info[out[at]].answer);
        for (let k = fixed; k < out.length; k++) {
          if (k === at || lengthClass(info[out[k]].answer) !== cls) continue;
          [out[at], out[k]] = [out[k], out[at]];
          const c = cost();
          [out[at], out[k]] = [out[k], out[at]];
          if (c < best && (!move || c < move.c || (c === move.c && Math.abs(k - at) < Math.abs(move.k - move.at)))) move = { at, k, c };
        }
      }
      if (move) break;
    }
    if (!move) break;
    [out[move.at], out[move.k]] = [out[move.k], out[move.at]];
    best = move.c;
  }
  return { order: out, left: pairs(out, info, options) };
}
