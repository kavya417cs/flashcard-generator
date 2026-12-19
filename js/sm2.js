/**
 * SM-2 Spaced Repetition Scheduler
 * Ratings:
 *  - 1: Again (reset learning)
 *  - 2: Hard
 *  - 3: Good
 *  - 4: Easy
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export function createInitialProgress() {
  return {
    repetitions: 0,
    intervalDays: 0,
    ease: 2.5,
    lapses: 0,
    dueAt: 0,
    lastReviewedAt: 0,
  };
}

export function normalizeProgress(raw) {
  if (!raw || typeof raw !== "object") {
    return createInitialProgress();
  }
  return {
    repetitions: Math.max(0, Number.isFinite(raw.repetitions) ? Math.floor(raw.repetitions) : 0),
    intervalDays: Math.max(0, Number.isFinite(raw.intervalDays) ? raw.intervalDays : 0),
    ease: Math.min(3.5, Math.max(1.3, Number.isFinite(raw.ease) ? raw.ease : 2.5)),
    lapses: Math.max(0, Number.isFinite(raw.lapses) ? Math.floor(raw.lapses) : 0),
    dueAt: Math.max(0, Number.isFinite(raw.dueAt) ? raw.dueAt : 0),
    lastReviewedAt: Math.max(0, Number.isFinite(raw.lastReviewedAt) ? raw.lastReviewedAt : 0),
  };
}

export function computeNextProgress(progress, rating, now = Date.now()) {
  const current = normalizeProgress(progress);
  let { repetitions, intervalDays, ease, lapses } = current;
  let dueAt = now;

  if (rating === 1) {
    // Again: retry in 10 minutes and reset streak
    repetitions = 0;
    intervalDays = 0;
    lapses += 1;
    ease = Math.max(1.3, Number((ease - 0.2).toFixed(2)));
    dueAt = now + 10 * MINUTE_MS;
  } else if (rating === 2) {
    // Hard
    if (repetitions === 0) {
      intervalDays = 1;
      repetitions = 1;
    } else {
      intervalDays = Math.max(1, Math.round(intervalDays * 1.2));
      repetitions += 1;
    }
    ease = Math.max(1.3, Number((ease - 0.15).toFixed(2)));
    dueAt = now + intervalDays * DAY_MS;
  } else if (rating === 3) {
    // Good
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 4;
    } else {
      intervalDays = Math.max(1, Math.round(intervalDays * ease));
    }
    repetitions += 1;
    dueAt = now + intervalDays * DAY_MS;
  } else if (rating === 4) {
    // Easy
    if (repetitions === 0) {
      intervalDays = 4;
    } else if (repetitions === 1) {
      intervalDays = 7;
    } else {
      intervalDays = Math.max(2, Math.round(intervalDays * ease * 1.3));
    }
    repetitions += 1;
    ease = Math.min(3.5, Number((ease + 0.15).toFixed(2)));
    dueAt = now + intervalDays * DAY_MS;
  }

  return {
    repetitions,
    intervalDays,
    ease,
    lapses,
    dueAt,
    lastReviewedAt: now,
  };
}

export function formatIntervalLabel(progress, rating) {
  const now = Date.now();
  const next = computeNextProgress(progress, rating, now);
  if (next.intervalDays === 0) {
    const mins = Math.max(1, Math.round((next.dueAt - now) / MINUTE_MS));
    return `${mins} min`;
  }
  if (next.intervalDays === 1) return "1 day";
  if (next.intervalDays < 30) return `${next.intervalDays} days`;
  if (next.intervalDays < 365) {
    const months = (next.intervalDays / 30).toFixed(1).replace(/\.0$/, "");
    return `${months} mo`;
  }
  const years = (next.intervalDays / 365).toFixed(1).replace(/\.0$/, "");
  return `${years} yr`;
}

export function getCardStatus(card, now = Date.now()) {
  const p = normalizeProgress(card?.progress);
  if (p.lastReviewedAt === 0 && p.repetitions === 0) {
    return "new";
  }
  if (p.intervalDays >= 14 && p.repetitions >= 3 && p.dueAt > now) {
    return "mastered";
  }
  if (p.dueAt <= now) {
    return "due";
  }
  return "learning";
}

export function isCardDue(card, now = Date.now()) {
  const p = normalizeProgress(card?.progress);
  return p.lastReviewedAt === 0 || p.dueAt <= now;
}
