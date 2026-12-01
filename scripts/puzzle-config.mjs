// Redacted's schedule settings. Changing either of the first two after launch changes which puzzle
// players see: leave them alone.

// Puzzle #1 is this date, on the player's own calendar.
export const PUZZLE_EPOCH = '2026-12-01';

// Orders the puzzles the first time they are built (and any batch added later).
export const PUZZLE_SEED = 'rxplained-redacted-v1';

// Term slugs from private/puzzle_review.md that a person has read and cleared for publication.
export const APPROVED = [];

// Initials matches a person has read and judged to be ordinary wording. slug: [phrases]. Only the
// initials check ignores them; every other rule still applies.
export const ALLOWED = {
  'pbm-pharmacy-benefit-manager': ['prices between manufacturers'],
};

// Held by a person: leaks the automatic checks cannot see. slug: reason (shown in private/puzzle_review.md).
export const HOLD = {
  phrma: 'Hint 2 gives the full organization name, whose letters make up the answer in a way the initials check cannot see.',
  'rwe-real-world-evidence': 'Hint 2 contains every word of the expansion.',
  'tps-tumor-proportion-score': 'The Pitch clue spells the answer once its leading "The" is counted.',
  'kol-key-opinion-leader': 'The Pitch clue spells out most of the expansion and two of the three letters.',
};
