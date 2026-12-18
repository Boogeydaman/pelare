// Rules of thumb for the gym logic in one place (kravspec 18 Dec 2026). Values marked "startvärde" in the
// spec are rules of thumb, not research results – they live here so they can be tuned without touching
// the logic. Research-backed values carry their source.
import type { Muscle } from './exercises';

/** Krav 1: weight steps when every set reached the top, by reps in reserve on the last set (startvärde). */
export const STEPS_BY_RIR = (rir: number): number | 'max' => (rir >= 4 ? 'max' : rir === 3 ? 2 : 1);
/** Krav 1: two performance drops in a row lower the weight this much (startvärde). */
export const DROP_PCT = 0.075;
/** Until RIR is asked directly: easy = 4, moderate = 2, hard = 0 reps in reserve. */
export const RIR_OF_FEEL: Record<number, number> = { 1: 4, 2: 2, 3: 0 };

/** Krav 4: weekly fractional sets per muscle for "Bygga muskler" – [min, mål] (startvärden). */
export const MUSCLE_TARGET: Partial<Record<Muscle, [number, number]>> = {
  chest: [9, 12], lats: [9, 12], upper_back: [9, 12], quads: [9, 12], hamstrings: [8, 10],
  side_delt: [8, 12], triceps: [6, 10], biceps: [6, 10], calves: [6, 9], rear_delt: [4, 8], abs: [3, 6],
};
/** Krav 4: the gym goal scales the targets (startvärde). */
export const GOAL_SCALE = { muscle: 1, stronger: 0.7, maintain: 0.4 } as const;
/** Krav 4: priority per muscle – focus 1.3, maintenance 0.4 (a third of the dose kept muscle in young adults, Bickel 2011). */
export const PRIORITY_SCALE = { normal: 1, fokus: 1.3, underhåll: 0.4 } as const;
export type Priority = keyof typeof PRIORITY_SCALE;
/** Krav 4: at most 10 fractional sets per muscle and session (Remmert 2025: ~11 sets), 20 a week. */
export const SESSION_CAP = 10;
export const WEEK_CAP = 20;
/**
 * Krav 4: the time budget. A set in a superset session takes about 150 s all in (work, rest, change-over –
 * the standard A/B/C: 60 sets in about 150 min), and the core list's 60 sets a week reach the targets.
 * Fewer sets than that scale the targets down.
 */
export const SEC_PER_SET = 150;
export const REFERENCE_SETS = 60;

/**
 * Krav 4: coefficient per exercise and muscle, 0–1. The library's primary = 1 and secondary = 0.5 is the
 * start; these change it. Squats and lunges do not grow the hamstrings (Kubo 2019); the rest are rules of
 * thumb. Warm-ups and carries are not hard sets for any muscle.
 */
export const COEF_OVERRIDE: Record<string, Partial<Record<Muscle, number>> | 'none'> = {
  squat: { hamstrings: 0 }, bb_reverse_lunge: { hamstrings: 0 },
  deadlift: { hamstrings: 0.5 },
  chinup: { biceps: 0.5 },
  multi_lunge: 'none', band_walk: 'none', farmer_carry: 'none', oh_carry: 'none',
};
/** Krav 7: sets in an exercise whose last set had 4+ reps in reserve count this much (startvärde). */
export const EASY_SET_FACTOR = 0.5;

/** Krav 6: fatigue per set by reps in reserve (startvärden); sets without an answer 0.8. */
export const RIR_FATIGUE = (rir: number | undefined): number => (rir === undefined ? 0.8 : rir <= 1 ? 1 : rir === 2 ? 0.8 : rir === 3 ? 0.6 : 0.3);
/** Krav 6: hours for fatigue to fall to 37 % – 36 h for the big muscles, 24 h for the rest (startvärden). */
export const TAU_BIG = 36;
export const TAU_SMALL = 24;
export const BIG_MUSCLES: Muscle[] = ['chest', 'lats', 'upper_back', 'quads', 'hamstrings', 'glutes'];
/** Krav 6: a muscle is tired when its fatigue is over this (3 hard sets ≈ 24 h, 6 sets ≈ 48 h at τ 36 h). */
export const TIRED_AT = 1.5;
/** Krav 6: the coach's body-part fatigue = the highest big-muscle fatigue of the part divided by this, max 1. */
export const COACH_DIVISOR = 6;

/** Krav 7: deload signals (startvärden). */
export const DELOAD = { dropShare: 0.3, tiredSessions: 3, badSleepWeeks: 3, maxWeeks: 12, declineDays: 7 };
/** Krav 9: protein target per kg body weight and day (Morton 2018: little more past ~1.6 g/kg). */
export const PROTEIN_G_PER_KG = 1.6;
/** Krav 9: weight gain per month that suits building muscle, % of body weight (tumregel). */
export const GAIN_PER_MONTH: [number, number] = [0.5, 1];

/** Krav 3: weeks in a block with the same core list (8–12; startvärde). */
export const BLOCK_WEEKS = 10;

/**
 * Krav 3: the standard core list for Rullande with 2–3 gym days and "Bygga muskler". Same number = superset
 * (krav 5). Rep ranges come from the exercises themselves.
 */
export interface CoreSlot { ex: string; sets: number; pair?: number }
export type CoreDay = 'A' | 'B' | 'C';
export const CORE_DAYS: CoreDay[] = ['A', 'B', 'C'];
export const STANDARD_CORE: Record<CoreDay, CoreSlot[]> = {
  A: [{ ex: 'squat', sets: 3 }, { ex: 'bench', sets: 3, pair: 1 }, { ex: 'cs_row', sets: 3, pair: 1 }, { ex: 'leg_curl', sets: 3, pair: 2 }, { ex: 'lateral_cable', sets: 3, pair: 2 }, { ex: 'oh_triceps', sets: 2, pair: 3 }, { ex: 'calf', sets: 2, pair: 3 }],
  B: [{ ex: 'rdl', sets: 3 }, { ex: 'incline_bench', sets: 3, pair: 1 }, { ex: 'lat_pulldown', sets: 3, pair: 1 }, { ex: 'bulgarian', sets: 2, pair: 2 }, { ex: 'rev_pec_deck', sets: 2, pair: 2 }, { ex: 'lateral_cable', sets: 3, pair: 3 }, { ex: 'bayesian_curl', sets: 3, pair: 3 }, { ex: 'calf', sets: 2 }],
  C: [{ ex: 'hack_squat', sets: 3 }, { ex: 'dips', sets: 3, pair: 1 }, { ex: 'cable_row', sets: 3, pair: 1 }, { ex: 'leg_curl', sets: 3, pair: 2 }, { ex: 'leg_ext', sets: 2, pair: 2 }, { ex: 'lateral_cable', sets: 2, pair: 3 }, { ex: 'rev_pec_deck', sets: 2, pair: 3 }, { ex: 'calf', sets: 2 }],
};

/** Krav 5: exercises done one side at a time – twice the working time. */
export const UNILATERAL = new Set(['bulgarian', 'bulgarian_bw', 'split_squat', 'step_up', 'sl_leg_press', 'high_cable_row', 'sl_rdl', 'glute_bridge', 'sl_hip_thrust', 'pistol', 'assisted_pistol', 'lp_calf', 'db_row', 'bayesian_curl', 'reverse_lunge', 'bb_reverse_lunge', 'cossack', 'cable_chop']);
/** Krav 5: default working time per set, seconds, and the default switch-over for a whole session, minutes. */
export const WORK_SEC = 40;
export const TRANSITION_MIN = 5;

/** Krav 8: strength or conditioning content – never suggested automatically for "Bygga muskler". */
export const STRENGTH_TAG = new Set(['deadlift', 'farmer_carry', 'oh_carry', 'lsit', 'tuck_lsit', 'multi_lunge', 'band_walk', 'shrug', 'incline_shrug']);
/** Krav 8: loads the muscle most when it is long – decides only between otherwise equal choices (mixed evidence). */
export const STRETCH_TAG = new Set(['oh_triceps', 'leg_curl', 'bayesian_curl', 'incline_curl', 'rdl', 'bulgarian', 'cable_crossover', 'kneeling_pullover']);
/** Krav 6/8: barbell lifts that load the lower back. */
export const LOW_BACK = new Set(['deadlift', 'rdl', 'barbell_row', 'squat', 'front_squat', 'high_pull', 'back_ext', 'bb_reverse_lunge', 'lunge_bar']);
/** Krav 6: barbell hip hinges – at most one per session, and no deadlifts two sessions in a row. */
export const BARBELL_HINGE = new Set(['deadlift', 'rdl']);

/**
 * Explosivstart: a few minutes of jumps with full intent first in a gym session. Power falls earlier and
 * faster than strength with age and predicts everyday function better (Reid & Fielding 2012 [76]); running
 * and lifting together hold back explosive strength but not muscle or max strength (Schumann 2022 [77]);
 * jump training builds jump height (Markovic 2007 [79]) and running economy (Balsalobre-Fernández 2016 [80]).
 * The doses are rules of thumb (startvärden): few contacts, full rest, never to fatigue.
 */
export const PRIMER = {
  /** The full start (three drills) from this many minutes in the session, two drills from `shortFrom` –
   *  under that the lifting gets all the time (the warm-up sets are still lifted fast). */
  fullFrom: 45, shortFrom: 35,
  /** Sessions with the start done before the dose steps up. */
  stepAt: [6, 18] as [number, number],
  /** Minutes per set all in (the jumps, walking back, rest) until your own times are known. */
  minPerSet: 0.65,
};
/** The two drill sets, in turn: a fast in-place drill, a maximal jump and one more (one leg or upper body). */
export const PRIMER_DRILLS: [string[], string[]] = [['pogo', 'cmj', 'skater'], ['pogo', 'broad_jump', 'plyo_pushup']];
/** Sets × reps per drill at each dose step (reps per side for one-leg drills). */
export const PRIMER_DOSE: Record<string, [number, number][]> = {
  pogo: [[2, 10], [2, 15], [2, 20]],
  cmj: [[2, 3], [3, 3], [3, 4]],
  broad_jump: [[2, 3], [3, 3], [3, 4]],
  skater: [[2, 3], [2, 4], [3, 4]],
  plyo_pushup: [[2, 4], [2, 5], [3, 5]],
};
