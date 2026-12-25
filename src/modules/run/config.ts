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
/**
 * Krav 6: load = effort (1–10) × minutes – running minutes for runs, the whole session for gym. Without an
 * answer the defaults below. A run is hard at effort 6+ or load 300+. Per 100 units, running gives fatigue
 * like this many gym sets per muscle, with the gym sets' decay (startvärden).
 */
export const RUN_LOAD = {
  effort: { easy: 3, walkrun: 3, strides: 3, long: 4, tempo: 6, intervals: 7, test: 8 } as Record<string, number>,
  gym: 6, hardEffort: 6, hardLoad: 300,
  sets: { calves: 1.5, quads: 1.0, hamstrings: 0.5, glutes: 0.5 },
  /** The coach's leg load from a run: load / this, at most 1 (300 → 0.8). */
  legsDivisor: 375,
};
export const RUN_PAIN = { ok: 3, bike: 4, none: 6, careDays: 14 };

/** Krav 8: walk-run. At most `stepsPerWeek` steps up per 7 days; a step needs effort ≤ maxEffort and pain ≤ maxPain. */
export const RUN_WALK = { stepsPerWeek: 3, maxEffort: 6, maxPain: 3, backDays: 14 };

/** Krav 4: zones in share slower than 5 km pace; GPS filter; the voice. */
export const PACE = { easy: 0.28, tempo: [0.05, 0.09] as [number, number], glitch: 0.15, windowSec: 60, uphill: 0.04 };
/**
 * The live pace (seconds). Easy running keeps the calm 60 s average (krav 4); tempo and long hard parts 30 s;
 * intervals and the rests between them 12 s. `quick`: the newest seconds – when they differ more than `change`
 * from the average the speed really changed, and the average starts over from there. `settle`: how long you get
 * to reach speed in a new part before the voice and the time in the zone count. `distance`: the shortest
 * average when the phone gives no speed and it has to come from the points.
 */
export const LIVE = { easy: PACE.windowSec, steady: 30, steadyFrom: 480, interval: 12, quick: 5, change: 0.15, settle: 10, distance: 15 };
