// Deals the unplayed part of Redacted's schedule so the short answers are spread out. Pure and
// seeded: the same kept puzzles, queues and seed always give the same order.
import core from '../js/play-core.js';

export const WINDOW = 7;            // days
export const LONG_FROM = 5;         // letters: 5 to 8 is a "long" answer
export const LONG_PER_WINDOW = 2;
export const MAX_THREES = 3;        // three-letter answers in a row

const trailingThrees = (list) => {
  let n = 0;
  while (n < list.length && list[list.length - 1 - n].letters === 3) n += 1;
  return n;
};

// kept: puzzles whose numbers are fixed. rest: everything after them, in the saved order, which is
// the order each length is drawn in. Both are lists of { id, letters }.
export function deal(kept, rest, seed) {
  const random = core.seededRandom(`${seed}:deal`);
  const total = kept.length + rest.length;
  const longs = rest.filter((p) => p.letters >= LONG_FROM);
  const fours = rest.filter((p) => p.letters === 4);
  const threes = rest.filter((p) => p.letters === 3);

  // 1. Long answers three or four days apart, never leaving seven days with fewer than two.
  const at = kept.flatMap((p, i) => (p.letters >= LONG_FROM ? [i + 1] : []));
  const longDays = new Set();
  while (longDays.size < longs.length) {
    const last = at.length ? at[at.length - 1] : 0;
    const limit = at.length >= 2 ? at[at.length - 2] + WINDOW : WINDOW;
    const wanted = last + (random() < 0.75 ? 4 : 3);
    const next = Math.max(kept.length + 1, Math.min(wanted, limit));
    if (next > total) break;
    at.push(next);
    longDays.add(next);
  }

  // 2. Four-letter answers (and any long ones left over) break up the three-letter ones.
  const breakers = [...fours, ...longs.slice(longDays.size)];
  const lastLong = at.length ? at[at.length - 1] : 0;
  const tailAfter = Math.max(lastLong, kept.length);
  const head = [];                  // open days between long answers: already no run over three
  const tail = [];                  // days after the last long answer
  for (let day = kept.length + 1; day <= total; day++) {
    if (!longDays.has(day)) (day > tailAfter ? tail : head).push(day);
  }
  const carried = lastLong > kept.length ? 0 : trailingThrees(kept);
  const need = Math.max(0, Math.ceil((tail.length - MAX_THREES + carried) / (MAX_THREES + 1)));
  const share = head.length + tail.length ? Math.round((breakers.length * tail.length) / (head.length + tail.length)) : 0;
  let inTail = Math.min(breakers.length, tail.length, Math.max(need, share));
  const inHead = Math.min(breakers.length - inTail, head.length);
  inTail = breakers.length - inHead;

  const breakerDays = new Set();
  for (let j = 0; j < inHead; j++) breakerDays.add(head[Math.floor(((j + 0.5) * head.length) / inHead)]);

  // The tail: three-letter answers in even groups around the breakers. If there are too many for
  // that, the surplus goes to the very end, so the rule only gives way in the last days of the run.
  const groups = inTail + 1;
  const short = tail.length - inTail;
  const sizes = Array.from({ length: groups }, (_, i) => Math.floor(((i + 1) * short) / groups) - Math.floor((i * short) / groups));
  const cap = (i) => (i === 0 ? Math.max(0, MAX_THREES - carried) : MAX_THREES);
  let surplus = 0;
  sizes.forEach((n, i) => { if (n > cap(i)) { surplus += n - cap(i); sizes[i] = cap(i); } });
  for (let i = 0; i < groups && surplus; i++) {
    const room = Math.min(cap(i) - sizes[i], surplus);
    sizes[i] += room;
    surplus -= room;
  }
  sizes[groups - 1] += surplus;
  let index = 0;
  for (let g = 0; g < groups - 1; g++) {
    index += sizes[g];
    breakerDays.add(tail[index]);
    index += 1;
  }

  // 3. Fill each day from its queue. Every length is drawn in order, so any long answers that are
  // acting as breakers take the later breaker days from the same queue as the rest.
  const spares = longs.length - longDays.size;
  const spareDays = new Set([...breakerDays].sort((a, b) => a - b).slice(breakerDays.size - spares));
  const queues = { long: longs.slice(), four: fours.slice(), three: threes.slice() };
  const out = [];
  for (let day = kept.length + 1; day <= total; day++) {
    const queue = longDays.has(day) || spareDays.has(day) ? 'long' : breakerDays.has(day) ? 'four' : 'three';
    const next = queues[queue].shift();
    if (!next) throw new Error(`Schedule deal ran out of ${queue} answers on day ${day}.`);
    out.push(next);
  }
  return out;
}

// How a finished schedule measures up. letters: one number per day, from puzzle #1.
export function measure(letters) {
  const longDays = letters.flatMap((n, i) => (n >= LONG_FROM ? [i + 1] : []));
  const thinWindows = [];          // first day of each seven-day window with too few long answers
  for (let start = 1; start + WINDOW - 1 <= letters.length; start++) {
    if (longDays.filter((d) => d >= start && d < start + WINDOW).length < LONG_PER_WINDOW) thinWindows.push(start);
  }
  const longRuns = [];             // [first day, last day] of each run of more than three 3s
  let start = null;
  for (let i = 0; i <= letters.length; i++) {
    if (letters[i] === 3) { if (start === null) start = i + 1; continue; }
    if (start !== null && i + 1 - start > MAX_THREES) longRuns.push([start, i]);
    start = null;
  }
  const weeks = [];
  for (let i = 0; i < letters.length; i += WINDOW) {
    const week = letters.slice(i, i + WINDOW);
    weeks.push({
      from: i + 1, to: i + week.length,
      three: week.filter((n) => n === 3).length,
      four: week.filter((n) => n === 4).length,
      long: week.filter((n) => n >= LONG_FROM).length,
    });
  }
  return { longDays, thinWindows, longRuns, weeks };
}
