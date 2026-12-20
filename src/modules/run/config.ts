// Starting values for the running rules (kravspec för löpdelen). Rules of thumb, not research results –
// tune them here, not in the code.
export const RUN = {
  /** Krav 1: no session more than this × the most running minutes in one session in 30 days. */
  spike: 1.1,
  spikeDays: 30,
  /** Krav 1: back after 30+ days without running – half the last known longest run, within these limits. */
  restart: { share: 0.5, min: 15, max: 30 },
  /** Krav 1: the race may be at most this × the longest run; above `warn` the app advises against it. */
  race: { max: 1.2, warn: 1.3 },
  /** Krav 2: easy runs are this share of the level (the planned long run), at least `easyMin` minutes. */
  easyShare: 0.7,
  easyMin: 20,
  /** Krav 2 and 3: each drop (break, illness, pain, lowered by you) lowers the level this much. */
  drop: 0.8,
  /** Krav 2: a break this long lowers the level. */
  breakDays: 10,
  /** Krav 2: Underhåll's easy run, minutes. */
  maintain: { min: 20, max: 60 },
  /** The 5 km programme's long run stops here (running minutes). */
  long5k: 40,
};

/** Krav 3: pain limits (0–10). Up to `ok` is fine; from `bike` cycling instead; from `none` no running. */
export const RUN_PAIN = { ok: 3, bike: 4, none: 6, careDays: 14 };

/** Krav 8: walk-run. At most `stepsPerWeek` steps up per 7 days; a step needs effort ≤ maxEffort and pain ≤ maxPain. */
export const RUN_WALK = { stepsPerWeek: 3, maxEffort: 6, maxPain: 3, backDays: 14 };

/** Krav 4: zones in share slower than 5 km pace; GPS filter; the voice. */
export const PACE = { easy: 0.28, tempo: [0.05, 0.09] as [number, number], glitch: 0.15, windowSec: 60, uphill: 0.04 };
