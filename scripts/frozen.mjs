// Which Redacted puzzles can no longer be changed: every number someone, somewhere, can already
// see. A new puzzle arrives at the player's own midnight, so the first to see it are in the
// earliest time zone on Earth, UTC+14.
import core from '../js/play-core.js';

const AHEAD_MS = 14 * 60 * 60 * 1000;

// The calendar date at UTC+14 for an instant, as YYYY-MM-DD.
export function earliestDate(now) {
  return new Date(now.getTime() + AHEAD_MS).toISOString().slice(0, 10);
}

// The highest frozen puzzle number: today's number on that calendar. 0 before the first puzzle
// has reached anyone.
export function frozenThrough(epoch, now) {
  const [y, m, d] = earliestDate(now).split('-').map(Number);
  return Math.max(0, core.puzzleNumber(epoch, new Date(y, m - 1, d, 12)));
}
