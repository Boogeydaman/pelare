// Gym planner: picks exercises for the place, sets loads with double progression,
// climbs bodyweight ladders and tracks weekly volume per muscle.
import { fmtDate, isSameDay, weekStart } from '../../core/format';
import { LOWER_BODY } from '../run/pain';
import { RUN_LOAD } from '../run/config';
import { sessionLoad } from '../run/planner';
import type { ExerciseResult, GymBlock, PlannedSession, Profile, SessionLog, StrengthItem, Where } from '../../core/types';
import { type CoreDay, type Priority, BLOCK_WEEKS, CORE_DAYS, STANDARD_CORE, LOW_BACK, STRENGTH_TAG, STRETCH_TAG, TRANSITION_MIN, UNILATERAL, WORK_SEC, BARBELL_HINGE, BIG_MUSCLES, COACH_DIVISOR, COEF_OVERRIDE, DROP_PCT, EASY_SET_FACTOR, GOAL_SCALE, MUSCLE_TARGET, PRIORITY_SCALE, REFERENCE_SETS, SEC_PER_SET, SESSION_CAP, WEEK_CAP, RIR_FATIGUE, RIR_OF_FEEL, STEPS_BY_RIR, TAU_BIG, TAU_SMALL, TIRED_AT } from './config';
import type { ModuleCtx } from '../types';
import { RUN_GOAL, gymDaysOf, isMinWeek, mainGoal, pausedWeeks, runningActive } from '../common';
import { distanceWeek } from '../run/planner';
import { plannedFor } from '../../core/plan';
import { hipTemplate } from './hip';
import { EX, MUSCLES, MUSCLE_NAME, loadUnit, type Exercise, type Muscle, type Need } from './exercises';
import { PROGRAMS, PROGRAM_BY_ID, type GymProgram, type SessionTemplate, type Slot } from './programs';

import { canDo, equipmentAt } from './equipment';
import { primerBudget, primerFor, primerSpan } from './primer';
export { canDo, equipmentAt };

// ---------------------------------------------------------------- Rules used here (see docs/SPEC.md section 6)

/** Krav 4: a muscle's weekly target in fractional sets – at least `min`, aim for `goal`. */
export interface MuscleGoal { min: number; goal: number }
export interface Targets {
  per: Partial<Record<Muscle, MuscleGoal>>;
  /** Share of the full targets the time allows, 0–1. */
  share: number;
  budget: number;
  minutes: number;
  days: number;
  /** Said when the time does not reach the full targets. */
  note?: string;
}
type TargetCtx = Pick<ModuleCtx, 'profile' | 'checkin'> & { recentCheckins?: ModuleCtx['recentCheckins']; now?: Date };

/** The time you usually have for a session: the median of recent check-ins, today's included. */
export function usualMinutes(ctx: TargetCtx): number {
  const m = [...(ctx.recentCheckins ?? []).map((c) => c.minutes), ctx.checkin.minutes].filter((x): x is number => typeof x === 'number' && x > 0).sort((a, b) => a - b);
  return m.length ? m[Math.floor(m.length / 2)] : 60;
}
export const priorityOf = (profile: Profile, m: Muscle): Priority => profile.musclePriority?.[m] ?? 'normal';
const half = (x: number) => Math.round(x * 2) / 2;

/**
 * Krav 4: weekly targets per muscle – the spec's [min, mål] × the goal (muscle 1, stronger 0.7, maintain 0.4)
 * × your priority (focus 1.3, maintenance 0.4). The number of days does not change them, but the time does:
 * the budget is days × the sets that fit in your usual session, and when it is under the 60 sets the core
 * list needs, every target scales down – a target the time cannot reach is never shown.
 */
export function muscleTargets(ctx: TargetCtx): Targets {
  const days = gymDaysOf(ctx.profile);
  const minutes = usualMinutes(ctx);
  // The explosive start's minutes are not lifting time.
  const budget = days * Math.floor(Math.max(0, minutes - 5 - primerBudget(ctx.profile, minutes, ctx.now ?? new Date())) * 60 / SEC_PER_SET);
  const share = Math.min(1, budget / REFERENCE_SETS);
  const g = GOAL_SCALE[ctx.profile.goals.gym] ?? 1;
  const per: Targets['per'] = {};
  // Running krav 7: with the main goal Löpning, the leg muscles' week targets × 0.6.
  const runGoal = runningActive(ctx.profile) && mainGoal(ctx.profile) === 'run';
  for (const [m, [lo, hi]] of Object.entries(MUSCLE_TARGET) as [Muscle, [number, number]][]) {
    const k = g * PRIORITY_SCALE[priorityOf(ctx.profile, m)] * share * (runGoal && LEG_MUSCLES.includes(m) ? RUN_GOAL.legShare : 1);
    per[m] = { min: half(Math.min(WEEK_CAP, lo * k)), goal: half(Math.min(WEEK_CAP, hi * k)) };
  }
  const note = share < 0.95 ? `Med ${days} pass à ${minutes} min räcker tiden till ungefär ${Math.round(share * 10) * 10} % av målet.` : undefined;
  return { per, share, budget, minutes, days, note };
}
/** Krav 4: how much a muscle counts when choosing what to fill – its priority, 0 without a target. */
export const weightOf = (profile: Profile, m: Muscle) => (MUSCLE_TARGET[m] ? PRIORITY_SCALE[priorityOf(profile, m)] : 0);
/** The aim for a muscle this week, 0 without a target. */
export const aimOf = (t: Targets, m: Muscle) => t.per[m]?.goal ?? 0;
/** Fractional sets a list of planned items gives a muscle. */
export const itemSets = (items: { id: string; sets: number }[], m: Muscle) => items.reduce((a, i) => a + setsFor(i.id, m, i.sets), 0);

const LEG_MUSCLES: Muscle[] = ['quads', 'hamstrings', 'glutes', 'calves'];

/**
 * Running krav 7: light legs today? The main goal is Löpning, this week's long run is not done yet and is the
 * next run (the week's runs go easy → quality → long), and a run is planned within 48 hours.
 */
export function lightLegs(ctx: ModuleCtx): boolean {
  if (!runningActive(ctx.profile) || mainGoal(ctx.profile) !== 'run') return false;
  const d = distanceWeek(ctx);
  if (!d || d.left[0] !== 'long') return false;
  // A plan saved for the coming days: a run within two days. Without a saved plan: assume so.
  const days = [0, 1, 2].map((k) => plannedFor(new Date(ctx.now.getTime() + k * 864e5)));
  return days.every((p) => p === null) || days.some((p) => p?.includes('run'));
}

// ---------------------------------------------------------------- Rest between sets

/** Heavy lower-body lifts with a high recovery cost – they get the longest rest. */
const HEAVY_LOWER = new Set(['squat', 'front_squat', 'deadlift', 'hack_squat', 'rdl', 'leg_press', 'sl_leg_press', 'bb_reverse_lunge', 'lunge_bar']);

/**
 * strength.rest (Schoenfeld 2016: 3 min gave more growth and strength than 1 min; Grgic 2017: more than
 * 1 min beats less): rest long enough to repeat the performance, short enough to keep the session moving.
 * Heavy compound lifts 3–5 min (squats and deadlifts longest, ≤5 reps up to 5 min), other compounds ~3 min,
 * bodyweight compounds ~2 min, isolation 1–2 min. Never under a minute – except timed home circuits (the
 * slot sets its own rest) and the hip rehab's light exercises. Returns [preferred, shortest] in seconds.
 */
export function restFor(ex: Exercise, reps: [number, number]): [number, number] {
  if (ex.group === 'Höftrehab') return [ex.rest, ex.rest];
  const heavy = reps[1] <= 5;
  if (ex.compound && ex.needs.length) {
    // Krav 5: a heavy leg lift done for 12+ reps rests like other compound lifts.
    if (HEAVY_LOWER.has(ex.id) && reps[1] < 12) return [heavy ? 300 : 240, 180];
    return [heavy ? 240 : 180, 150];
  }
  if (ex.compound) return [120, 90];
  if (ex.primary.includes('abs') || ex.unit === 'sek') return [60, 60];
  return [90, 60];
}

// ---------------------------------------------------------------- Equipment


/** The exercise itself if possible, otherwise the first substitute that fits the equipment. */
export function resolve(id: string, eq: Set<Need>, seen = new Set<string>()): Exercise | null {
  const ex = EX[id];
  if (!ex || seen.has(id)) return null;
  seen.add(id);
  if (canDo(ex, eq)) return ex;
  for (const a of ex.alt ?? []) {
    const r = resolve(a, eq, seen);
    if (r) return r;
  }
  if (ex.easier) return resolve(ex.easier, eq, seen);
  return null;
}

// ---------------------------------------------------------------- History

export interface Done { date: string; result: ExerciseResult }

/** Logged results for an exercise, newest first. */
export function history(logs: SessionLog[], id: string): Done[] {
  return logs.flatMap((l) => {
    if (l.data?.kind !== 'strength') return [];
    const r = l.data.exercises.find((e) => e.id === id);
    return r && r.sets.length ? [{ date: l.startedAt, result: r }] : [];
  });
}

/** Walk up a bodyweight ladder to the hardest variant that has been done before. */
export function currentVariant(base: Exercise, logs: SessionLog[]): Exercise {
  let cur = base;
  let guard = 0;
  while (cur.harder && guard++ < 6) {
    const h = EX[cur.harder];
    if (!h || history(logs, h.id).length === 0) break;
    cur = h;
  }
  return cur;
}

const round = (v: number, step: number) => Math.max(step, Math.round(v / step) * step);

export interface Target {
  ex: Exercise; kg: number | null; reps: number; note?: string; progressed?: boolean; plateau?: string; load?: string;
  /** The least reps per set today (a floor). */
  targets?: number[];
  /** The weight was lowered after two performance drops in a row. */
  dropped?: boolean;
  firstTime?: boolean;
}

/** How a target is set: the range and load the session asks for, and whose history counts. */
export interface TargetOpts {
  /** The range is the exercise's own (Rullande, A/B/C): any change since last time is a new range – your change or the migration. */
  own?: boolean;
  /** A heavy track with its own history, e.g. "Knäböj (tung)" (krav 2). */
  track?: 'tung';
  /** Where you train: machines keep their history per place. */
  place?: Where;
  /** The plateau tip shows at most once per exercise and block (ms). */
  blockStart?: number;
  /** Your settings per exercise (own rep range, weight step per place). */
  profile?: Profile;
}

/** Krav 2: your rep range for an exercise – your own setting, else the library's. */
export const ownRange = (ex: Exercise, profile?: Profile): [number, number] => profile?.exerciseSettings?.[ex.id]?.reps ?? ex.reps;
/** Krav 2: your weight step for an exercise at a place – gyms have different plates and dumbbells. */
export const stepAt = (ex: Exercise, profile: Profile | undefined, place: Where = 'gym'): number => profile?.exerciseSettings?.[ex.id]?.step?.[place] ?? ex.step;

/** Estimated one-rep max (Epley). */
export const e1rm = (kg: number, reps: number) => (reps <= 1 ? kg : kg * (1 + reps / 30));

// ---------------------------------------------------------------- Changing rep range or load target

/** Reps in reserve on the last set: the answer, else from how it felt (easy 4, moderate 2, hard 0). */
export const rirOf = (r: ExerciseResult): number => r.rir ?? (r.feel ? RIR_OF_FEEL[r.feel] : 2);
/**
 * Estimated 1RM from one session of one exercise, counting the reps that were left in reserve. Capped at 15
 * reps for weights (the formula overshoots beyond); `cap` 30 to compare sessions of a high-rep exercise.
 */
export function estMax(r: ExerciseResult, cap = 15): number {
  const rir = Math.min(4, rirOf(r));
  return Math.max(0, ...r.sets.filter((s) => s.kg > 0).map((s) => e1rm(s.kg, Math.min(cap, s.reps + rir))));
}
/** The weight you can lift `reps` times with `rir` left in reserve (inverse Epley), not rounded. */
export const kgFor = (max: number, reps: number, rir: number) => max / (1 + (reps + rir) / 30);
const floorTo = (kg: number, step: number) => Math.floor(kg / step + 1e-9) * step;
/**
 * Did the rep range change since last time? With the planned range in the log: the middle moved 3 reps or
 * more, or the ranges don't overlap. Older logs without it: what was done lies well outside the new range.
 */
export function rangeChanged(last: ExerciseResult, lo: number, hi: number): boolean {
  if (last.range) {
    const [a, b] = last.range;
    return Math.abs((a + b) / 2 - (lo + hi) / 2) >= 3 || b < lo || a > hi;
  }
  const avg = last.sets.reduce((x, s) => x + s.reps, 0) / Math.max(1, last.sets.length);
  return avg > hi + 2 || avg < lo - 2;
}
const kgTxt = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

/** Krav 7: the median estimated max of the last three sessions within six weeks – one good or bad day does not decide. */
export function recentMax(hist: { date: string; result: ExerciseResult }[]): number {
  const newest = hist[0] ? new Date(hist[0].date).getTime() : 0;
  const v = hist.slice(0, 3).filter((h) => newest - new Date(h.date).getTime() <= 42 * 864e5).map((h) => estMax(h.result)).filter((x) => x > 0).sort((a, b) => a - b);
  if (!v.length) return 0;
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/**
 * In-session check after the first set: from the weight, the reps done and the reps you had left, the weight
 * for the next sets so that about `rir` are left at the target. Changes only when it is off by at least one
 * step and 4 %, and never more than 15 % at a time. Returns null when the weight is about right.
 */
export function adjustKg(kg: number, repsDone: number, left: number, targetReps: number, step: number, rir = 2): number | null {
  if (kg <= 0 || step <= 0) return null;
  const want = floorTo(kgFor(e1rm(kg, Math.min(15, repsDone + left)), targetReps, rir), step);
  const capped = Math.min(kg * 1.15, Math.max(kg * 0.85, want));
  const w = floorTo(capped, step);
  return Math.abs(w - kg) >= step && Math.abs(w - kg) / kg >= 0.04 ? w : null;
}

/**
 * Krav 7: a plateau – the estimated max has not risen more than 1 % three sessions in a row. Counted on every
 * rep (no 15-rep cap): 16, 17, 18 reps on the same weight is progress, not a plateau.
 */
export function plateauAt(hist: Done[]): boolean {
  if (hist.length < 4) return false;
  // A session rose when its estimated max is more than 1 % higher – or, as in krav 1, it did more reps on the
  // same weight (the reps-left answer is coarse: 16 reps with 2 left and 17 with 1 left look alike).
  const rose = (a: ExerciseResult, b: ExerciseResult) => {
    if (estMax(a, 30) > estMax(b, 30) * 1.01) return true;
    const n = Math.min(a.sets.length, b.sets.length);
    return topKg(a) === topKg(b) && repsOver(a, n) > repsOver(b, n);
  };
  const r = hist.slice(0, 4).map((h) => h.result);
  return estMax(r[0], 30) > 0 && !rose(r[0], r[1]) && !rose(r[1], r[2]) && !rose(r[2], r[3]);
}

/**
 * Plateau tip, at most once per exercise and block: tips follow common practice for breaking plateaus –
 * a short deload, a rep-range change or a similar exercise for a while (H).
 */
export function plateauTip(hist: Done[], ex: Exercise, blockStart = 0, done: Done[] = hist): string | undefined {
  if (ex.step === 0 || !plateauAt(hist)) return undefined;
  // Shown already this block: a session done since the block started (not a deload – no tips then) was
  // planned from a history that was a plateau too.
  for (const s of done) {
    const t = new Date(s.date).getTime();
    if (t < blockStart) break;
    if (!s.result.deload && plateauAt(hist.filter((h) => new Date(h.date).getTime() < t))) return undefined;
  }
  const kg = Math.max(...hist[0].result.sets.map((s) => s.kg));
  const alt = ex.alt?.[0] && EX[ex.alt[0]] ? EX[ex.alt[0]].name.toLowerCase() : null;
  return `Platå: beräknat max har stått still tre pass i rad. Prova ett av: sänk till ${fmtKg(round(kg * 0.9, ex.step))} kg och bygg upp igen i två veckor, byt till 3–5 reps tyngre ett tag${alt ? `, eller kör ${alt} i några veckor` : ''}. Sov och ät tillräckligt – det är ofta där det sitter.`;
}

const topKg = (r: ExerciseResult) => Math.max(0, ...r.sets.map((s) => s.kg));
const repsOver = (r: ExerciseResult, n: number) => r.sets.slice(0, n).reduce((a, s) => a + s.reps, 0);
/**
 * Krav 1: a performance drop – fewer reps in total than last time on the same weight (over the sets both
 * sessions have), or a set under the bottom of the range unless the total still went up. How hard the last set
 * felt never makes a drop on its own: training close to failure is what builds muscle (Robinson 2024 [3]).
 */
export function perfDrop(hist: Done[], i: number, lo: number): boolean {
  const r = hist[i]?.result;
  if (!r) return false;
  const p = hist[i + 1]?.result;
  const same = !!p && topKg(p) === topKg(r);
  const n = same ? Math.min(p!.sets.length, r.sets.length) : 0;
  if (same && repsOver(r, n) < repsOver(p!, n)) return true;
  return r.sets.some((s) => s.reps < lo) && !(same && repsOver(r, n) > repsOver(p!, n));
}
/** The hip rehab keeps its own rule: the last set hard or a set under the bottom. */
const failedRehab = (r: ExerciseResult, lo: number) => r.feel === 3 || r.sets.some((s) => s.reps < lo);

/** The sessions that judge progress: this track, machines at this place, no deload sessions. */
function progressHistory(logs: SessionLog[], ex: Exercise, o: TargetOpts): Done[] {
  const machine = ex.needs.includes('machine') || ex.needs.includes('cable');
  return history(logs, ex.id).filter((h) => (h.result.track ?? '') === (o.track ?? '') && !h.result.deload
    && (!machine || !o.place || (h.result.place ?? 'gym') === o.place));
}

/** Double progression for loaded exercises; ladder steps for bodyweight. */
export function target(base: Exercise, logs: SessionLog[], range?: [number, number], load?: { pct?: { of: number; base: '1rm' | 'tm' }; rir?: number }, o: TargetOpts = {}): Target {
  const ex = currentVariant(base, logs);
  const [lo, hi] = range ?? ownRange(ex, o.profile);
  const step = stepAt(ex, o.profile, o.place);
  const all = history(logs, ex.id);

  // Stepped up but could not reach the bottom of the range – go back one step.
  if (ex !== base && all[0] && all[0].result.sets.every((s) => s.reps < lo) && ex.easier) {
    const back = EX[ex.easier];
    return { ex: back, kg: 0, reps: (range ?? back.reps)[1], note: `Tillbaka till ${back.name.toLowerCase()} en vecka till.` };
  }

  if (!all.length) {
    const bodyweight = ex.step === 0 || ex.needs.length === 0 || ex.needs.every((n) => n === 'pullup_bar' || n === 'dip_bars');
    return {
      ex, kg: bodyweight ? 0 : null, reps: lo, firstTime: true,
      note: bodyweight ? 'Första gången: hitta en nivå där du har 2–3 reps kvar.'
        : ex.unit === 'sek' ? 'Första gången: välj en vikt du orkar hålla hela tiden med lite marginal.'
          : `Första gången: välj en vikt du klarar ungefär ${lo + 2} gånger.`,
    };
  }

  const hist = progressHistory(logs, ex, o);
  const done = all.filter((h) => (h.result.track ?? '') === (o.track ?? ''));
  const last0 = hist[0]?.result;
  // A new rep range or load target: your own change, the move to the exercise's own range, another track,
  // another place's machine. Start from this exercise's estimated max instead of just adding a step – a
  // percentage from the programme first, otherwise the weight that leaves about 2 reps in reserve at the new
  // target. Rounded down. The usual progression continues after.
  const changed = !last0 || (o.own && last0.range ? last0.range[0] !== lo || last0.range[1] !== hi : rangeChanged(last0, lo, hi));
  if (step > 0 && ex.unit !== 'sek' && changed && Math.max(...(last0 ?? all[0].result).sets.map((s) => s.kg)) > 0) {
    const src = hist.length ? hist : all;
    const max = recentMax(src);
    const from = src[0].result;
    if (max > 0) {
      const what = !last0 ? (o.track ? 'Tungt spår' : 'Nytt spår') : 'Nytt repintervall';
      if (load?.pct) {
        const baseKg = load.pct.base === 'tm' ? max * 0.9 : max;
        const w = Math.max(step, floorTo(baseKg * load.pct.of, step));
        const of = `${Math.round(load.pct.of * 100)} % av ${load.pct.base === 'tm' ? `träningsmax (90 % av beräknat max, ${kgTxt(baseKg)} kg)` : `beräknat max (${kgTxt(max)} kg)`}`;
        return { ex, kg: w, reps: lo, load: of, note: `${what}: ${of}, från ${kgTxt(topKg(from))} kg × ${from.sets.map((s) => s.reps).join(', ')} förra gången.`, plateau: plateauTip(src, ex, o.blockStart, done) };
      }
      const rir = load?.rir ?? 2;
      const w = Math.max(step, floorTo(kgFor(max, lo, rir), step));
      const txt = `cirka ${rir}–${rir + 1} reps kvar vid ${lo} reps, från beräknat max ${kgTxt(max)} kg`;
      return { ex, kg: w, reps: lo, load: txt, note: `${what}: ${txt}.`, plateau: plateauTip(src, ex, o.blockStart, done) };
    }
  }
  const h = hist.length ? hist : all;
  const last = h[0].result;
  const plateau = plateauTip(h, ex, o.blockStart, done);
  const kg = topKg(last);
  const rehab = ex.group === 'Höftrehab';
  const allTop = last.sets.every((s) => s.reps >= hi) && (!rehab || last.feel !== 3);
  const n = last.sets.length;

  if (allTop) {
    if (ex.harder && kg === 0) {
      const hx = EX[ex.harder];
      return { ex: hx, kg: 0, reps: (range ?? hx.reps)[0], note: `Nästa steg: ${hx.name.toLowerCase()}. Du klarade ${hi} reps i alla set.`, progressed: true };
    }
    if (step > 0) {
      // Krav 1: the step follows the reps left in the last set – 0–2 one step, 3 two steps, 4+ from the estimated max.
      const rir = rirOf(last);
      const by = rehab ? 1 : STEPS_BY_RIR(rir);
      const w = by === 'max' ? Math.max(kg + step, floorTo(kgFor(estMax(last), lo, 2), step)) : kg + by * step;
      const note = kg === 0 ? `Lägg på ${kgTxt(step)} kg extra.`
        : by === 'max' ? `${kgTxt(w)} kg – alla set nådde ${hi} reps med 4 eller fler kvar, så vikten räknas från ditt beräknade max.`
          : by === 2 ? `+${kgTxt(w - kg)} kg – alla set nådde ${hi} reps med 3 kvar.` : `+${kgTxt(step)} kg – alla set nådde ${hi} reps.`;
      return { ex, kg: w, reps: lo, targets: Array(n).fill(lo), note, progressed: true };
    }
    return { ex, kg: 0, reps: hi, note: 'Toppen nådd – gör det svårare med långsammare tempo eller paus i botten.' };
  }
  const drop0 = rehab ? failedRehab(last, lo) : perfDrop(h, 0, lo);
  const drop1 = rehab ? !!h[1] && failedRehab(h[1].result, lo) : perfDrop(h, 1, lo);
  if (drop0 && drop1 && step > 0 && kg > 0) {
    return { ex, kg: round(kg * (1 - DROP_PCT), step), reps: lo, targets: Array(n).fill(lo), dropped: true, note: 'Två pass i rad med färre reps – vikten sänks lite så att du kan bygga upp igen.' };
  }
  if (drop0) {
    const targets = last.sets.map((s) => Math.min(hi, Math.max(lo, s.reps)));
    return { ex, kg, reps: targets[0], targets, note: 'Samma vikt som förra gången.', plateau };
  }
  // Same weight: each set aims one rep above what it did last time, up to the top.
  const targets = last.sets.map((s) => Math.min(hi, s.reps + 1));
  return { ex, kg, reps: targets[0], targets, note: `Sikta på minst ${targetText(targets)} reps.`, plateau };
}

/** "8" when every set aims the same, else "9, 9, 8". */
export const targetText = (t: number[]) => (t.every((x) => x === t[0]) ? String(t[0]) : t.join(', '));

// ---------------------------------------------------------------- Volume and recovery

/** Krav 4: how much one set counts for each muscle, 0–1 – primary 1 and secondary 0.5, with the spec's changes. */
export function coefOf(ex: Exercise): Partial<Record<Muscle, number>> {
  const o = COEF_OVERRIDE[ex.id];
  if (o === 'none') return {};
  const c: Partial<Record<Muscle, number>> = {};
  ex.secondary.forEach((m) => { c[m] = 0.5; });
  ex.primary.forEach((m) => { c[m] = 1; });
  return o ? { ...c, ...o } : c;
}
/** Fractional sets an exercise gives a muscle. */
export const setsFor = (id: string, m: Muscle, sets: number) => (EX[id] ? (coefOf(EX[id])[m] ?? 0) * sets : 0);
/** Krav 7: an exercise whose last set had 4+ reps left counts half – those sets were far from failure. */
const easyFactor = (r: ExerciseResult) => (r.unit !== 'sek' && (r.rir ?? (r.feel ? RIR_OF_FEEL[r.feel] : 2)) >= 4 ? EASY_SET_FACTOR : 1);

/** Fractional hard sets per muscle in [from, to). */
export function volume(logs: SessionLog[], from: Date, to?: Date): Record<Muscle, number> {
  const v = Object.fromEntries(MUSCLES.map((m) => [m, 0])) as Record<Muscle, number>;
  for (const l of logs) {
    if (l.data?.kind !== 'strength' || new Date(l.startedAt) < from || (to && new Date(l.startedAt) >= to)) continue;
    for (const r of l.data.exercises) {
      const ex = EX[r.id];
      if (!ex) continue;
      const f = easyFactor(r) * r.sets.length;
      for (const [m, c] of Object.entries(coefOf(ex)) as [Muscle, number][]) if (m in v) v[m] += c * f;
    }
  }
  return v;
}

/**
 * Krav 6: one window for all volume – the 7 days before the session (its planned start). The calendar week
 * is only used to count sessions in the week. So a session on Monday and one on Sunday with the same last
 * 7 days get the same 4th sets, finishers and extra time.
 */
export const weekVolume = (ctx: ModuleCtx) => volume(ctx.logs, new Date(ctx.now.getTime() - 7 * 864e5), ctx.now);

const tau = (m: Muscle) => (BIG_MUSCLES.includes(m) ? TAU_BIG : TAU_SMALL);
/**
 * Krav 6: fatigue per muscle at a moment – each set's coefficient × an RIR factor (1 at 0–1 left, 0.8 at 2,
 * 0.6 at 3, 0.3 at 4+, 0.8 without an answer), decaying with the muscle's time constant (36 h for the big
 * muscles, 24 h for the rest). Only the last set (and the first, when answered) has an RIR.
 * Running krav 6: each 100 units of running load (effort × running minutes) count like 1.5 sets for the
 * calves, 1.0 for the quads and 0.5 each for hamstrings and glutes, with the same decay. Running never counts
 * in the weekly volume for growth – only here.
 */
export function fatigue(logs: SessionLog[], at: Date): Record<Muscle, number> {
  const f = Object.fromEntries(MUSCLES.map((m) => [m, 0])) as Record<Muscle, number>;
  const t = at.getTime();
  for (const l of logs) {
    if (l.module === 'run') {
      const h = (t - new Date(l.startedAt).getTime() - l.minutes * 60e3) / 3600e3;
      if (h < 0 || h > 144) continue;
      const u = sessionLoad(l) / 100;
      for (const [m, sets] of Object.entries(RUN_LOAD.sets) as [Muscle, number][]) f[m] += sets * u * Math.exp(-h / tau(m));
      continue;
    }
    if (l.module !== 'gym' || l.data?.kind !== 'strength') continue;
    const start = new Date(l.startedAt).getTime();
    if (start >= t || t - start > 6 * 864e5) continue;
    for (const r of l.data.exercises) {
      const ex = EX[r.id];
      if (!ex) continue;
      const c = Object.entries(coefOf(ex)) as [Muscle, number][];
      r.sets.forEach((st, k) => {
        const h = (t - (st.t1 ?? start)) / 3600e3;
        if (h < 0) return;
        const rir = k === r.sets.length - 1 ? (r.rir ?? (r.feel ? RIR_OF_FEEL[r.feel] : undefined)) : k === 0 ? r.firstRir : undefined;
        const w = RIR_FATIGUE(rir);
        for (const [m, cv] of c) if (m in f) f[m] += cv * w * Math.exp(-h / tau(m));
      });
    }
  }
  return f;
}

/** Krav 6: muscles still tired now (fatigue over 1.5 – about 3 hard sets in the last day, 6 in the last two). */
export function notRecovered(ctx: ModuleCtx): Muscle[] {
  const f = fatigue(ctx.logs, ctx.now);
  return MUSCLES.filter((m) => f[m] > TIRED_AT);
}

/**
 * Krav 6: the coach's fatigue per body part from the same model – the part's most tired muscle / 6, at most 1.
 * Running krav 6: the legs include the calves, and running is in it – the coach takes the leg load from here.
 */
export function bodyPartFatigue(logs: SessionLog[], at: Date): { legs: number; upper: number } {
  const f = fatigue(logs, at);
  const part = (ms: Muscle[]) => Math.min(1, Math.max(...ms.map((m) => f[m])) / COACH_DIVISOR);
  return { legs: part(['quads', 'hamstrings', 'glutes', 'calves']), upper: part(['chest', 'lats', 'upper_back']) };
}

// ---------------------------------------------------------------- Programs and sessions

export function programOf(profile: Profile): GymProgram {
  return PROGRAM_BY_ID[profile.enrollments.gym?.programId] ?? PROGRAMS[0];
}

export function nextTemplate(ctx: ModuleCtx, program: GymProgram): { tpl: SessionTemplate; index: number } {
  // Today's session is chosen for the time you usually train, not the minute you look: otherwise the
  // suggestion could change between last night and this morning as a muscle's 44 hours run out.
  // Minimum week: the Minimalist sessions, taking turns; the programme's own order waits for next week.
  if (isMinWeek(ctx.profile, ctx.now) && program.id !== 'hip_rehab') {
    const min = PROGRAM_BY_ID.minimal.sessions;
    const last = ctx.logs.filter((l) => l.module === 'gym' && min.some((t) => t.type === l.type)).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
    const k = last ? (min.findIndex((t) => t.type === last.type) + 1) % min.length : 0;
    return { tpl: min[k], index: k };
  }
  if (program.id === 'rolling' && abcMode(ctx.profile)) return abcNext(ctx);
  if (program.id === 'rolling') return gymToday(ctx) ? rollingNext({ ...ctx, now: trainingTime(ctx, ctx.now) }, program) : rollingAhead(ctx, program);
  if (program.id === 'hip_rehab') return hipTemplate(ctx);
  const started = new Date(ctx.profile.enrollments.gym?.startedAt ?? 0);
  const types = new Set(program.sessions.map((s) => s.type));
  const done = ctx.logs.filter((l) => l.module === 'gym' && new Date(l.startedAt) >= started && types.has(l.type)).length;
  return { tpl: program.sessions[done % program.sessions.length], index: done };
}

const fmtKg = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

// ---------------------------------------------------------------- Time (krav 5)

/**
 * How long things take for you, learned from the start and end of every set: working time per exercise and
 * how your real rest compares with the planned one (the median of the last 10 sets once there are 5), the
 * switch inside a superset, and the minutes around the sets (warm-up, setting up). Until then: 40 s a set
 * (twice that one side at a time), the planned rest, 15 s to switch and 5 minutes.
 */
export interface TimeModel { work: (i: { id: string; unit?: string; reps: [number, number] }) => number; rest: (id: string, planned: number) => number; switchSec: number; overheadMin: number }
const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : NaN; };
export const DEFAULT_TIME: TimeModel = {
  work: (i) => (i.unit === 'sek' ? i.reps[0] : WORK_SEC * (UNILATERAL.has(i.id) ? 2 : 1)),
  rest: (_id, planned) => planned, switchSec: 15, overheadMin: TRANSITION_MIN,
};
export function timeModel(logs: SessionLog[]): TimeModel {
  const work = new Map<string, number[]>(), ratio = new Map<string, number[]>(), switches: number[] = [], over: number[] = [];
  for (const l of logs) {
    if (l.module !== 'gym' || l.data?.kind !== 'strength') continue;
    const sets = l.data.exercises.flatMap((e, ei) => e.sets.map((st, k) => ({ e, ei, k, st }))).filter((x) => x.st.t0 && x.st.t1).sort((a, b) => a.st.t0! - b.st.t0!);
    if (sets.length < 2) continue;
    for (const x of sets) { const w = (x.st.t1! - x.st.t0!) / 1000; if (w > 3 && w < 600) { const a = work.get(x.e.id) ?? []; if (a.length < 10) work.set(x.e.id, [...a, w]); } }
    for (let i = 0; i + 1 < sets.length; i++) {
      const a = sets[i], b = sets[i + 1];
      const gap = (b.st.t0! - a.st.t1!) / 1000;
      if (gap < 0 || gap > 900) continue;
      if (a.ei !== b.ei && a.e.paired && b.e.paired && a.k === b.k) { if (switches.length < 10) switches.push(gap); continue; }
      const plan = a.e.restPlan;
      if (plan && plan > 0) { const r = ratio.get(a.e.id) ?? []; if (r.length < 10) ratio.set(a.e.id, [...r, gap / plan]); }
    }
    const span = (sets[sets.length - 1].st.t1! - sets[0].st.t0!) / 60000;
    // The explosive start comes before the first set: its own minutes are not overhead.
    const around = l.minutes - primerSpan(l);
    if (over.length < 10 && around > span) over.push(around - span);
  }
  const enough = <T,>(a: T[] | undefined) => !!a && a.length >= 5;
  return {
    work: (i) => (i.unit !== 'sek' && enough(work.get(i.id)) ? median(work.get(i.id)!) : DEFAULT_TIME.work(i)),
    rest: (id, planned) => (enough(ratio.get(id)) ? planned * Math.min(2, Math.max(0.6, median(ratio.get(id)!))) : planned),
    switchSec: switches.length >= 5 ? median(switches) : DEFAULT_TIME.switchSec,
    overheadMin: over.length >= 5 ? Math.min(15, median(over)) : DEFAULT_TIME.overheadMin,
  };
}

/**
 * Minutes for a session: sets × (work + rest); a superset does both exercises, then the longer rest – and
 * the sets one of them has left after the other is done, alone with its own rest.
 */
export function estimateMinutes(items: StrengthItem[], pairs: [number, number][] = [], tm: TimeModel = DEFAULT_TIME): number {
  const paired = new Set(pairs.flat());
  const solo = (i: StrengthItem, n: number) => n * (tm.work(i) + tm.rest(i.id, i.restSec));
  const single = items.reduce((a, i, k) => a + (paired.has(k) ? 0 : solo(i, i.sets)), 0);
  const ss = pairs.reduce((a, [x, y]) => {
    const A = items[x], B = items[y];
    const both = Math.min(A.sets, B.sets);
    const rest = Math.max(tm.rest(A.id, A.restSec), tm.rest(B.id, B.restSec));
    return a + both * (tm.work(A) + tm.work(B) + tm.switchSec + rest) + solo(A, A.sets - both) + solo(B, B.sets - both);
  }, 0);
  return Math.round(tm.overheadMin + (single + ss) / 60);
}

/**
 * The shortest rest when time is short: about 2 min on barbell lifts and heavy legs, 1.5 min on other
 * compound lifts, 60 s on the rest – never under 60 s. Past ~60–90 s, longer rest adds little muscle
 * (Singer 2024 [5]); fewer reps per set costs less than dropping whole sets.
 */
function restFloor(it: StrengthItem): number {
  const ex = EX[it.id];
  if (!ex || ex.group === 'Höftrehab') return it.restSec;
  if (HEAVY_LOWER.has(ex.id) || (ex.compound && ex.needs.includes('barbell'))) return 120;
  if (ex.compound) return 90;
  return 60;
}

/** Builds a planned session from a template: substitutes for the place, sets loads, fits the time. */
/**
 * Deload: every sixth week of the gym programme is lighter – about half the sets, the same weights and
 * 3–4 reps in reserve – so tiredness can clear and the next block starts fresh (H; common practice in
 * block programmes, e.g. Nippard and Israetel). Not for the hip rehab, which has its own phases.
 */
export function deloadWeek(ctx: ModuleCtx): { week: number; on: boolean } {
  const id = ctx.profile.enrollments.gym?.programId;
  const started = new Date(ctx.profile.enrollments.gym?.startedAt ?? ctx.now);
  // Minimum weeks pause the programme: they are not counted, and a minimum week is never a deload.
  const week = Math.max(1, Math.floor((weekStart(ctx.now).getTime() - weekStart(started).getTime()) / (7 * 864e5)) + 1 - pausedWeeks(ctx.profile, started, ctx.now));
  // Krav 7b: a deload only when you took the suggestion (signals, or twelve weeks as a reserve) – the seven
  // days from then, whatever the weekday.
  const last = ctx.profile.deload?.last ? new Date(ctx.profile.deload.last).getTime() : NaN;
  const dt = ctx.now.getTime() - last;
  return { week, on: id !== 'hip_rehab' && dt >= -3600e3 && dt < 7 * 864e5 && !isMinWeek(ctx.profile, ctx.now) };
}

export function build(ctx: ModuleCtx, tpl: SessionTemplate, opts: { minutes?: number; reasons?: string[]; pairs?: [number, number][] } = {}): PlannedSession {
  const place = ctx.checkin.place;
  const eq = equipmentAt(ctx.profile, place);
  const swapped: string[] = [];
  const items: StrengthItem[] = [];
  const progress: string[] = [];

  // Rolling: your own exercises per role, so the same lifts come back and can progress.
  const rolling = programOf(ctx.profile).id === 'rolling' && !tpl.type.startsWith('hip') && !tpl.type.startsWith('core');
  // Krav 3: A/B/C runs your core list as it is – no swaps per role, no moving sets, finishers only from the list.
  const abc = tpl.type.startsWith('abc_');
  const special0 = tpl.type.startsWith('hip') || tpl.type.startsWith('core');
  const yours = special0 ? null : exerciseBank(ctx.logs, ctx.now, eq);
  const bank = rolling && !abc ? yours : null;
  const resolved = tpl.slots.map((slot) => ({ slot, base: resolve(slot.ex, eq) })).filter((r): r is { slot: Slot; base: Exercise } => !!r.base);
  const own: string[] = [];
  const taken = new Set<string>();
  for (const r of resolved) {
    const list = bank?.get(roleOf(r.base)) ?? [];
    // Your most used exercise for the role (the most recent on a tie) that is not already in the session;
    // a role you have not done yet keeps the session's own exercise, which then becomes yours.
    const pick = list.find((id) => !taken.has(id) && !resolved.some((x) => x !== r && x.base.id === id)) ?? r.base.id;
    taken.add(pick);
    if (pick !== r.base.id) {
      own.push(`${EX[pick].name} i stället för ${r.base.name.toLowerCase()}`);
      // The rep range is the exercise's own (krav 2); the template's notes and % loads belonged to the other exercise.
      r.base = EX[pick]; r.slot = { ex: pick, sets: r.slot.sets };
    }
  }
  // Krav 8: strength and conditioning exercises are not suggested in Rullande when the goal is muscle –
  // a deadlift becomes a Romanian deadlift (same muscles, trained longer), carries and warm-ups go.
  if (rolling && ctx.profile.goals.gym === 'muscle') {
    for (let k = resolved.length - 1; k >= 0; k--) {
      const r = resolved[k];
      if (!STRENGTH_TAG.has(r.base.id)) continue;
      const alt = r.base.id === 'deadlift' && !resolved.some((x) => x.base.id === 'rdl') ? resolve('rdl', eq) : null;
      if (alt) { r.base = alt; r.slot = { ex: alt.id, sets: r.slot.sets }; } else if (resolved.length > 3) resolved.splice(k, 1);
    }
  }
  // Krav 6: the lower back – at most one barbell hinge per session, and no deadlift two sessions in a row.
  const back: string[] = [];
  if (!special0) {
    const lastGym = ctx.logs.find((l) => l.module === 'gym' && l.data?.kind === 'strength' && new Date(l.startedAt) < ctx.now);
    const deadliftLast = lastGym?.data?.kind === 'strength' && lastGym.data.exercises.some((e) => e.id === 'deadlift');
    let hinged = false;
    for (const r of resolved) {
      if (!BARBELL_HINGE.has(r.base.id)) continue;
      if (!hinged && !(r.base.id === 'deadlift' && deadliftLast)) { hinged = true; continue; }
      const ids = new Set(resolved.map((x) => x.base.id));
      const alt = ['rdl', 'db_rdl', 'hip_thrust', 'sl_rdl', 'back_ext', 'leg_curl']
        .find((id) => !ids.has(id) && EX[id]?.needs.every((n) => eq.has(n)) && !(hinged && BARBELL_HINGE.has(id)));
      if (!alt) continue;
      back.push(`${EX[alt].name} i stället för ${r.base.name.toLowerCase()}`);
      if (BARBELL_HINGE.has(alt)) hinged = true;
      r.base = EX[alt]; r.slot = { ex: alt, sets: r.slot.sets };
    }
  }
  // Krav 2: in Rullande the rep range belongs to the exercise – templates only set sets and order. Fixed
  // programmes keep their ranges; a heavy day (≤6 reps on an exercise built for more) is its own track with
  // its own history, e.g. "Knäböj (tung)". Percentage loads only in Push/pull/ben 6×.
  const ownMode = programOf(ctx.profile).id === 'rolling' && !special0;
  const o: TargetOpts = { own: ownMode, place, profile: ctx.profile, blockStart: gymBlockStart(ctx) };
  for (const { slot, base } of resolved) {
    if (base.id !== slot.ex) swapped.push(base.name);
    const track = !ownMode && slot.reps && slot.reps[1] <= 6 && base.reps[1] > 6 ? 'tung' as const : undefined;
    const t = target(base, ctx.logs, ownMode ? undefined : slot.reps, ownMode ? undefined : { pct: slot.ex === base.id ? slot.pct : undefined, rir: slot.rir }, { ...o, track });
    if (t.progressed && progress.length < 1) progress.push(`${t.ex.name}: ${t.note?.replace(/\.$/, '')}.`);
    items.push(toItem(t, slot, lastDone(ctx.logs, t.ex.id, track), { ...o, track }));
  }

  // Back after a break (illness, holiday): 10 % lighter and one set fewer the first session (H).
  const lastGym = ctx.logs.filter((l) => l.module === 'gym').reduce((m, l) => Math.max(m, new Date(l.startedAt).getTime()), 0);
  const gymGap = lastGym ? Math.floor((ctx.now.getTime() - lastGym) / 864e5) : 0;
  if (gymGap >= 10) {
    for (const i of items) {
      if (i.kg && i.kg > 0) i.kg = round(i.kg * 0.9, i.step);
      i.sets = Math.max(2, i.sets - 1);
    }
    progress.splice(0, progress.length, `${gymGap} dagar sedan senaste gympasset: 10 % lättare och ett set färre i dag, så att kroppen hinner vänja sig igen.`);
  }

  // Warm-up ramp before the heavy lifts (SPEC 7.6): the first loaded compound lift gets 50 % × 8,
  // 70 % × 4 and 85 % × 2; the next one, if it trains other muscles, two shorter sets.
  let ramps = 0;
  const warmed = new Set<string>();
  for (const it of items) {
    if (ramps >= 2 || !it.kg || it.kg < 30 || it.bodyweight || !EX[it.id]?.compound) continue;
    const muscles = EX[it.id].primary;
    if (ramps === 1 && muscles.every((m) => warmed.has(m))) continue;
    const plan = ramps === 0 ? [[0.5, 8], [0.7, 4], [0.85, 2]] : [[0.6, 5], [0.8, 2]];
    it.warmup = plan.map(([pct, reps]) => ({ kg: Math.max(it.step, round(it.kg! * pct, it.step)), reps }))
      .filter((w, k, arr) => w.kg < it.kg! && (k === 0 || w.kg > arr[k - 1].kg));
    muscles.forEach((m) => warmed.add(m));
    ramps++;
  }

  // Deload week: half the sets (at least one), the same weight, the bottom of the rep range.
  const deload = deloadWeek(ctx).on && !tpl.type.startsWith('hip') && !tpl.type.startsWith('core');
  if (deload) for (const it of items) { it.sets = Math.max(1, Math.ceil(it.sets / 2)); it.target = it.reps[0]; it.targets = Array(it.sets).fill(it.reps[0]); it.deload = true; it.warmup = it.warmup?.slice(-1); it.plateau = undefined; }

  // Running krav 7: main goal Löpning – the gym session within 48 h before the long run gets light legs:
  // no heavy leg lift, at most 4 leg sets, at least 3 reps in reserve.
  const light = !special0 && !deload && lightLegs(ctx);
  if (light) {
    let left: number = RUN_GOAL.lightLegSets;
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      if (!EX[it.id]?.primary.some((m) => LEG_MUSCLES.includes(m))) continue;
      if (HEAVY_LOWER.has(it.id) || left <= 0) { items.splice(k--, 1); continue; }
      it.sets = Math.min(it.sets, left); left -= it.sets;
      it.targets = it.targets?.slice(0, it.sets);
      it.note = `Lätta ben inför långpasset: minst ${RUN_GOAL.lightLegRir} reps kvar i varje set.`;
    }
    progress.unshift(`Långpasset kommer inom två dygn och huvudmålet är löpning: lätta ben i dag – inget tungt benlyft och högst ${RUN_GOAL.lightLegSets} benset med minst ${RUN_GOAL.lightLegRir} reps kvar.`);
  }

  // Fit the time: first shorten the rests toward their lower end, then trim sets on the last exercises,
  // then drop exercises (keep at least 3).
  // Rolling: isolation sets on muscles that already have their week go to muscles that lag behind.
  const moved = rolling && !abc && !deload ? rebalance(ctx, items, eq, bank!) : [];

  // Not enough time: (1) rests to the lower end of their range, (2) shorter still, down to the floor (the main
  // lift keeps its rest when the goal is strength), (3) opposite-muscle supersets – about the same result in
  // far less time [11]; only then (4) fewer sets on the last exercises and (5) fewer exercises.
  const limit = opts.minutes ?? ctx.checkin.minutes;
  // The explosive start first: its minutes are part of the session, the lifting fits in the rest.
  const prim = primerFor(ctx, tpl.type, limit, { deload, comeback: gymGap >= 10 });
  const special = tpl.type.startsWith('hip') || tpl.type.startsWith('core') || items.some((i) => i.unit === 'sek' && i.restSec < 60);
  // Krav 5: supersets from the start – opposite muscles back to back, the longer rest after the pair. The
  // first heavy leg lift and timed exercises go alone (and the main lift when the goal is strength).
  const firstHeavy = items.findIndex((i) => HEAVY_LOWER.has(i.id));
  const pairable = (k: number) => k !== firstHeavy && items[k].unit !== 'sek' && !(k === 0 && ctx.profile.goals.gym === 'stronger');
  // A/B/C: the core list's own pairs (same number), when both exercises are there and go together.
  const byNumber = new Map<number, number[]>();
  resolved.forEach((r, k) => { if (r.slot.pair !== undefined && items[k]) byNumber.set(r.slot.pair, [...(byNumber.get(r.slot.pair) ?? []), k]); });
  const listed = [...byNumber.values()].filter((g): g is [number, number] => g.length === 2 && canPair(items[g[0]], items[g[1]]) && pairable(g[0]) && pairable(g[1]));
  let pairs: [number, number][] = special ? [] : opts.pairs ?? (abc ? listed : supersetPairs(items, items.map((_, k) => k).filter(pairable)));
  const tm = timeModel(ctx.logs.slice(0, 30));
  const est = () => estimateMinutes(items, pairs, tm) + prim.minutes;
  const fitted: string[] = [];
  if (est() > limit) for (const it of items) if (it.restMin !== undefined) it.restSec = it.restMin;
  if (est() > limit && !special) {
    // Halfway to the floor first, the floor only if that is not enough – no more rest cut than needed.
    for (const share of [0.5, 1]) {
      if (est() <= limit) break;
      items.forEach((it, k) => {
        if (k === 0 && ctx.profile.goals.gym === 'stronger') return;
        const low = it.restMin ?? it.restSec, f = Math.min(low, restFloor(it));
        it.restSec = Math.min(it.restSec, Math.round((low - (low - f) * share) / 15) * 15);
      });
    }
    fitted.push('Kortare vila än vanligt för att hinna alla set: cirka 2 min på stångövningar och tunga ben, 1,5 min på andra basövningar och 1 min på resten. Några färre reps per set kostar mindre än att stryka set.');
  }
  let guard = 0;
  while (est() > limit && guard++ < 40) {
    const trim = [...items].reverse().find((i) => i.sets > 2) ?? [...items].reverse().find((i) => i.sets > 1);
    if (trim && items.indexOf(trim) >= 2) { trim.sets--; continue; }
    if (items.length > 3) { items.pop(); pairs = pairs.filter((p) => !p.includes(items.length)); continue; }
    if (trim) { trim.sets--; continue; }
    break;
  }

  // Time left over: muscles far under the weekly target get a short finisher – when it fits as the session
  // stands, or with the rests at the lower end of their range (never shorter, no supersets, not in deload
  // or minimum weeks, not when tired). Sets past ~60–90 s of rest change little (Singer 2024 [5]).
  const fresh = ctx.checkin.feeling !== 'trott' && ctx.checkin.feeling !== 'sjuk';
  let lowRest = false;
  const roomFor = () => {
    if (est() <= limit) return true;
    const before = items.map((i) => i.restSec);
    for (const i of items) if (i.restMin !== undefined) i.restSec = Math.min(i.restSec, i.restMin);
    if (est() <= limit) { lowRest = true; return true; }
    items.forEach((i, k) => { i.restSec = before[k] ?? i.restSec; });
    return false;
  };
  const finish = yours && !deload && !fitted.length && fresh && gymGap < 10 && !isMinWeek(ctx.profile, ctx.now) && programOf(ctx.profile).id !== 'minimal'
    ? finishers(ctx, items, eq, yours, roomFor, abc ? coreIds(ctx.profile) : undefined) : [];
  if (finish.length && lowRest) finish.push('Vilan ligger i nedre delen av sitt spann i dag för att avslutningen ska få plats – fler set ger mer än några sekunders längre vila.');

  const week = weekVolume(ctx);
  const T = muscleTargets(ctx);

  // Time left over and the week behind: a 4th set on the big lifts (3–4 sets on the main compound lifts is
  // the usual hypertrophy prescription, e.g. Nippard, Israetel), as long as the muscle is still under the
  // weekly target after this session and under the per-session cap. Not when tired, back after a break,
  // in a deload week or in the hip rehab. More time now gives more work, not only less.
  const extra: string[] = [];
  // Never when the rests were already cut to fit: then the time is not left over.
  if (!deload && !fitted.length && gymGap < 10 && ctx.checkin.feeling !== 'trott' && ctx.checkin.feeling !== 'sjuk' && !tpl.type.startsWith('hip') && !tpl.type.startsWith('core')) {
    const session = (m: Muscle) => itemSets(items, m);
    for (const it of items) {
      const ex = EX[it.id];
      if (!ex?.compound || it.unit === 'sek' || it.sets >= 4 || it.sets < 3) continue;
      const behind = ex.primary.some((m) => week[m] + session(m) < aimOf(T, m));
      if (!behind || ex.primary.some((m) => session(m) + 1 > SESSION_CAP || week[m] + session(m) + 1 > WEEK_CAP)) continue;
      it.sets++;
      if (est() > limit) { it.sets--; continue; }
      extra.push(it.name);
    }
  }

  const hit = [...new Set(items.flatMap((i) => EX[i.id]?.primary ?? []))];
  const low = hit.filter((m) => T.per[m] && week[m] < T.per[m]!.min).sort((a, b) => week[a] / aimOf(T, a) - week[b] / aimOf(T, b)).slice(0, 2);
  const tired = notRecovered(ctx).filter((m) => hit.includes(m));

  const reasons = [
    ...(deload ? ['Deloadvecka: halva seten, samma vikt och reps i botten av intervallet. Tröttheten hinner släppa – nästa vecka är du starkare.'] : []),
    // Running, krav 3: pain in the lower body.
    ...(ctx.checkin.pain && ctx.checkin.pain.level > 0 && LOWER_BODY.includes(ctx.checkin.pain.spot) ? ['Byt eller hoppa över övningar som gör ondare än 3 av 10.'] : []),
    ...(opts.reasons ?? []),
    ...fitted,
    ...(low.length ? [`${low.map((m) => `${MUSCLE_NAME[m]} ${fmtKg(week[m])} av ${fmtKg(aimOf(T, m))}`).join(', ')} set de senaste sju dagarna.`] : []),
    ...progress,
    ...(prim.reason ? [prim.reason] : []),
    ...(extra.length ? [`4 set på ${extra.slice(0, 2).join(' och ').toLowerCase()}: tiden räcker och de senaste sju dagarnas set ligger efter målet.`] : []),
    ...moved,
    ...finish,
    ...(pairs.length ? [`Superset: ${pairs.map(([a, b]) => `${items[a].name} + ${items[b].name}`.toLowerCase()).slice(0, 3).join(', ')}. Olika muskler direkt efter varandra och vilan efter paret – samma resultat på kortare tid.`] : []),
    ...(back.length ? [`För ländryggen: ${back.join(', ')} – högst ett tungt höftlyft med skivstång per pass och aldrig marklyft två pass i rad.`] : []),
    ...(own.length ? [`Dina övningar: ${own.slice(0, 2).join(', ')}. Samma övningar vecka efter vecka gör att du kan öka vikten.`] : []),
    ...(swapped.length ? [`Anpassat ${place === 'travel' ? 'utan utrustning' : place === 'home' ? 'för hemma' : 'för gymmet'}: ${swapped.slice(0, 3).join(', ').toLowerCase()} i stället för programmets övningar. Passet räknas i programmet som vanligt.`] : []),
    ...(tired.length >= 2 ? [`${tired.slice(0, 2).map((m) => MUSCLE_NAME[m]).join(' och ')} tränades hårt nyss – vänta gärna en dag.`] : []),
  ];

  return {
    id: `gym:${tpl.type}`, module: 'gym', type: tpl.type, title: tpl.title + (swapped.length ? (place === 'travel' ? ' utan utrustning' : place === 'home' ? ' hemma' : '') : ''),
    minutes: est(), effort: 'hårt',
    summary: `${prim.items.length ? 'Hopp + ' : ''}${items.length} övningar · ${items.reduce((a, i) => a + i.sets, 0)} set${pairs.length ? ` · ${pairs.length} superset` : ''}`,
    reasons: reasons.map((text) => ({ text })),
    content: { kind: 'strength', items, ...(pairs.length ? { pairs } : {}), ...(prim.items.length ? { primer: prim.items, primerMin: prim.minutes } : {}) },
    penalty: tired.length >= 2 ? 0.6 : 0,
  };
}

export function lastText(d?: Done): string | undefined {
  if (!d) return undefined;
  const sets = d.result.sets;
  const kg = Math.max(...sets.map((x) => x.kg));
  const u = d.result.unit === 'sek' ? ' s' : '';
  return `${fmtDate(d.date)} · ${kg > 0 ? `${fmtKg(kg)} kg × ` : ''}${sets.map((x) => x.reps + u).join(', ')}`;
}

/** The last session of an exercise on a track (heavy days have their own). */
export const lastDone = (logs: SessionLog[], id: string, track?: 'tung') => history(logs, id).find((h) => (h.result.track ?? '') === (track ?? ''));

/** The start of the current block: the A/B/C block or the programme start, whichever is latest. */
export function gymBlockStart(ctx: ModuleCtx): number {
  const t = (s?: string) => (s ? new Date(s).getTime() : 0);
  return Math.max(t(ctx.profile.enrollments.gym?.startedAt), t(ctx.profile.gymBlock?.startedAt));
}

function toItem(t: Target, slot: Slot, last?: Done, o: TargetOpts = {}): StrengthItem {
  const range = o.own || !slot.reps ? ownRange(t.ex, o.profile) : slot.reps;
  const bodyweight = t.kg === 0;
  const targets = t.targets ? Array.from({ length: slot.sets }, (_, k) => t.targets![Math.min(k, t.targets!.length - 1)]) : undefined;
  const floor = targetText(targets ?? [t.reps]);
  return {
    id: t.ex.id, name: t.ex.name + (o.track ? ' (tung)' : ''), sets: slot.sets, reps: range, kg: t.kg, step: stepAt(t.ex, o.profile, o.place) || 2.5,
    restSec: slot.rest ?? restFor(t.ex, range)[0], restMin: slot.rest ?? restFor(t.ex, range)[1], cue: t.ex.cue, bodyweight, unit: slot.unit ?? t.ex.unit,
    // "Sikta på …" / "Samma vikt …" are shown in the aim box instead.
    note: [slot.note, last && t.note && /^(Sikta på|Samma vikt)/.test(t.note) ? undefined : t.note].filter(Boolean).join(' '),
    target: t.reps,
    targets,
    last: lastText(last),
    // Krav 1: the rep target is a floor – reps over it are saved and count fully.
    aim: last ? (t.kg ? `${fmtKg(t.kg)} ${loadUnit(t.ex).short} × minst ${floor}` : `minst ${floor} ${(slot.unit ?? t.ex.unit) === 'sek' ? 's' : 'reps'}`) : undefined,
    plateau: t.plateau,
    load: t.load,
    ...(o.track ? { track: o.track } : {}),
    ...(t.firstTime ? { firstTime: true } : {}),
  };
}

/** Swap an exercise in a running session for another one, with its own target from the history. */
export function swapItem(item: StrengthItem, id: string, logs: SessionLog[], profile?: Profile, place?: Where): StrengthItem | null {
  const ex = EX[id];
  if (!ex) return null;
  const o: TargetOpts = { own: true, profile, place };
  const t = target(ex, logs, undefined, undefined, o);
  return toItem(t, { ex: id, sets: item.sets }, lastDone(logs, t.ex.id), o);
}

/** What a session's log starts from for an item: its range, track and rest, before any set is done. */
export function resultOf(it: StrengthItem, place?: Where, paired = false): ExerciseResult {
  return {
    id: it.id, name: it.name.replace(/ \(tung\)$/, ''), sets: [], unit: it.unit === 'sek' ? 'sek' : undefined, range: it.reps,
    ...(it.track ? { track: it.track } : {}), ...(it.deload ? { deload: true } : {}), ...(place ? { place } : {}),
    restPlan: it.restSec, ...(paired ? { paired: true } : {}),
  };
}

/** Similar exercises for a swap: same main muscle, usable with today's equipment, most overlap first. */
export function similar(id: string, eq: Set<Need>): Exercise[] {
  const ex = EX[id];
  if (!ex) return [];
  const main = new Set(ex.primary);
  const can = (e: Exercise) => e.needs.every((n) => eq.has(n));
  // Krav 8 as tie-breaks: stretched first, machine or cable for isolation, less lower-back load.
  const tags = (e: Exercise) => (STRETCH_TAG.has(e.id) ? 0.5 : 0) + (!e.compound && (e.needs.includes('machine') || e.needs.includes('cable')) ? 0.25 : 0) - (LOW_BACK.has(e.id) ? 0.25 : 0);
  const score = (e: Exercise) => e.primary.filter((m) => main.has(m)).length * 3 + e.secondary.filter((m) => main.has(m)).length + (ex.alt?.includes(e.id) ? 4 : 0) + (e.compound === ex.compound ? 1 : 0) + (e.needs.length && eq.has('barbell') ? 2 : 0) + tags(e);
  return Object.values(EX).filter((e) => e.id !== id && can(e) && e.primary.some((m) => main.has(m)))
    .sort((a, b) => score(b) - score(a)).slice(0, 8);
}

/**
 * Rolling program: from every gym session, pick the one that best fills this week's gaps.
 * Score = sets on muscles still under the weekly target, minus muscles that are not recovered,
 * minus sessions done recently (so the mix keeps rotating), plus a little for the longest-unused.
 */
const gymDoneToday = (ctx: ModuleCtx) => ctx.logs.some((l) => l.module === 'gym' && !l.type.startsWith('core') && isSameDay(l.startedAt, ctx.now));
/** 17:00 on the next day the week plan has gym (up to a week ahead), otherwise tomorrow. */
/** The hour you usually start gym sessions: the median of the last ten, 17 without any. */
export function usualHour(ctx: ModuleCtx): number {
  const hours = ctx.logs.filter((l) => l.module === 'gym' && !l.type.startsWith('core')).slice(0, 10)
    .map((l) => { const d = new Date(l.startedAt); return d.getHours() + d.getMinutes() / 60; }).sort((a, b) => a - b);
  return hours.length ? Math.round(hours[Math.floor(hours.length / 2)]) : 17;
}
/** When today's gym session will be: your usual hour, or now if that has passed. */
export function trainingTime(ctx: ModuleCtx, now: Date): Date {
  const at = new Date(now.getFullYear(), now.getMonth(), now.getDate(), usualHour(ctx));
  return at > now ? at : now;
}

function nextGymDay(ctx: ModuleCtx, now: Date): Date {
  const h = usualHour(ctx);
  for (let d = 1; d <= 7; d++) {
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + d, h);
    if (plannedFor(day)?.includes('gym')) return day;
  }
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, h);
}

// ---------------------------------------------------------------- Krav 3: A/B/C with a core list

/** Rullande with 2–3 gym days and the goal "Bygga muskler": a fixed A/B/C rotation over a core list. */
export const abcMode = (profile: Profile) => programOf(profile).id === 'rolling' && profile.goals.gym === 'muscle' && [2, 3].includes(gymDaysOf(profile));
/** Your core list this block – the standard list until you change it. */
export function coreBlock(profile: Profile): GymBlock {
  return profile.gymBlock ?? { startedAt: profile.enrollments.gym?.startedAt ?? profile.createdAt, days: STANDARD_CORE };
}
/** The block's week, 1 = the first. A block is BLOCK_WEEKS weeks; after that a new one is suggested. */
export const blockWeek = (profile: Profile, now: Date) => Math.floor((now.getTime() - new Date(coreBlock(profile).startedAt).getTime()) / (7 * 864e5)) + 1;
export const blockOver = (profile: Profile, now: Date) => blockWeek(profile, now) > BLOCK_WEEKS;
export function abcTemplate(profile: Profile, d: CoreDay): SessionTemplate {
  // Running krav 7: with an active running programme, the seated calf raise replaces the standing one in C, so
  // the deep calf muscle (soleus) is trained too (practice, not a study result).
  const seated = d === 'C' && runningActive(profile);
  return { type: `abc_${d}`, title: `Pass ${d}`, slots: coreBlock(profile).days[d].map((x) => ({ ex: seated && x.ex === 'calf' ? 'seated_calf' : x.ex, sets: x.sets, pair: x.pair })) };
}
/** Big muscles the session trains (2+ sets as a main muscle) that are tired at a moment. */
function tiredIn(tpl: SessionTemplate, logs: SessionLog[], at: Date): Muscle[] {
  const f = fatigue(logs, at);
  const hit = new Map<Muscle, number>();
  for (const sl of tpl.slots) for (const m of EX[sl.ex]?.primary ?? []) if (BIG_MUSCLES.includes(m)) hit.set(m, (hit.get(m) ?? 0) + sl.sets);
  return [...hit.entries()].filter(([m, n]) => n >= 2 && f[m] > TIRED_AT).map(([m]) => m);
}
/**
 * The next A/B/C session: the one done longest ago, so the order stays A → B → C whatever the weekday. Once:
 * when it would hit a tired big muscle at the time you train and the one after would not, the two swap.
 */
export function abcNext(ctx: ModuleCtx): { tpl: SessionTemplate; index: number; swapped?: boolean } {
  const done = ctx.logs.filter((l) => l.module === 'gym' && l.type.startsWith('abc_') && new Date(l.startedAt) < ctx.now).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const ago = (d: CoreDay) => { const k = done.findIndex((l) => l.type === `abc_${d}`); return k === -1 ? 1e6 : k; };
  const order = [...CORE_DAYS].sort((a, b) => ago(b) - ago(a) || CORE_DAYS.indexOf(a) - CORE_DAYS.indexOf(b));
  const at = gymToday(ctx) ? trainingTime(ctx, ctx.now) : nextGymDay(ctx, ctx.now);
  const [first, second] = order.map((d) => abcTemplate(ctx.profile, d));
  if (tiredIn(first, ctx.logs, at).length && !tiredIn(second, ctx.logs, at).length) return { tpl: second, index: done.length, swapped: true };
  return { tpl: first, index: done.length };
}

/** The three movement families – each should come twice a week (strength.frequency). */
const FAMILY: Record<'press' | 'drag' | 'ben', Muscle[]> = {
  press: ['chest', 'triceps', 'front_delt', 'side_delt'], drag: ['lats', 'upper_back', 'biceps', 'rear_delt'], ben: ['quads', 'hamstrings', 'glutes', 'calves'],
};

/**
 * Rolling: of all the gym sessions, the one that best fills this week's gaps. Points for sets that big
 * muscles still need (weighted, primary and half for secondary), for families (press, drag, legs) that
 * have had fewer than two sessions this week, and when it is the week's last session, for covering
 * several families. Strong penalty for muscles that are not recovered (trained hard in the last ~44 h)
 * and for sessions done lately.
 */
/** The rolling programme's session for a gym session now (used when you train today). */
export function rollingNext(ctx: ModuleCtx, program: GymProgram): { tpl: SessionTemplate; index: number } {
  const p = rollingPick(ctx, program);
  return { tpl: p.tpl, index: p.index };
}

/** Will gym be trained today? Not when it is already done, the week plan has none today, or the last two days were both hard. */
export function gymToday(ctx: ModuleCtx): boolean {
  if (gymDoneToday(ctx)) return false;
  const planned = plannedFor(ctx.now);
  if (planned !== null && !planned.includes('gym')) return false;
  const hardOn = (d: number) => ctx.logs.some((l) => isSameDay(l.startedAt, new Date(ctx.now.getTime() - d * 864e5))
    && ((l.module === 'gym' && !l.type.startsWith('core')) || (l.module === 'run' && ['intervals', 'tempo', 'long', 'test'].includes(l.type))));
  return !(hardOn(1) && hardOn(2));
}

/**
 * The next rolling session when it is not for today: chosen for the next gym day in the week plan (or
 * tomorrow), and never for a moment when its big muscles are still tired – then the next day at 17, up to
 * three days ahead. So "next session" shows what you will do once recovered, not the least bad session tonight.
 */
export function rollingAhead(ctx: ModuleCtx, program: GymProgram): { tpl: SessionTemplate; index: number } {
  const h = usualHour(ctx);
  let at = gymDoneToday(ctx) || (plannedFor(ctx.now) !== null && !plannedFor(ctx.now)!.includes('gym')) ? nextGymDay(ctx, ctx.now) : new Date(ctx.now.getFullYear(), ctx.now.getMonth(), ctx.now.getDate() + 1, h);
  for (let k = 0; k < 4; k++) {
    const pick = rollingPick({ ...ctx, now: at }, program);
    if (pick.sore === 0 || k === 3) return { tpl: pick.tpl, index: pick.index };
    at = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1, h);
  }
  return { tpl: program.sessions[0], index: 0 };
}

function rollingPick(ctx: ModuleCtx, program: GymProgram): { tpl: SessionTemplate; index: number; sore: number } {
  const days = gymDaysOf(ctx.profile);
  const T = muscleTargets(ctx);
  const week = weekVolume(ctx);
  // Krav 6, the same fatigue model: choosing between sessions avoids muscles at half the "tired" level too,
  // so sessions on back-to-back days spread the work (tired itself, over 1.5, is for waiting and the texts).
  const fat = fatigue(ctx.logs, ctx.now);
  const tired = new Set(MUSCLES.filter((m) => fat[m] > TIRED_AT));
  const W = (m: Muscle) => weightOf(ctx.profile, m);
  const from = weekStart(ctx.now).getTime();
  const gym = ctx.logs.filter((l) => l.module === 'gym' && !l.type.startsWith('core')).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const recent = gym.slice(0, 4).map((l) => l.type);
  const lastIdx = (type: string) => { const k = gym.findIndex((l) => l.type === type); return k === -1 ? 99 : k; };
  // Sessions this week per family (a session counts when it gave the family at least 3 sets).
  const famSets = (sets: (m: Muscle) => number) => Object.fromEntries(Object.entries(FAMILY).map(([f, ms]) => [f, ms.reduce((a, m) => a + sets(m), 0)])) as Record<keyof typeof FAMILY, number>;
  const thisWeek = gym.filter((l) => new Date(l.startedAt).getTime() >= from);
  const exposures = { press: 0, drag: 0, ben: 0 };
  for (const l of thisWeek) {
    if (l.data?.kind !== 'strength') continue;
    const v: Partial<Record<Muscle, number>> = {};
    for (const e of l.data.exercises) for (const m of EX[e.id]?.primary ?? []) v[m] = (v[m] ?? 0) + e.sets.length;
    const f = famSets((m) => v[m] ?? 0);
    for (const k of Object.keys(f) as (keyof typeof FAMILY)[]) if (f[k] >= 3) exposures[k]++;
  }
  const left = Math.max(1, days - thisWeek.length);
  // Recovery is a requirement, not a trade-off: only sessions that put (close to) the least work on big
  // muscles that are not recovered are considered; among them, the week's gaps decide.
  const BIG: Muscle[] = ['chest', 'lats', 'upper_back', 'quads', 'hamstrings', 'glutes'];
  const soreBig = (tpl: SessionTemplate) => tpl.slots.reduce((a, sl) => a + (EX[sl.ex]?.primary ?? []).filter((m) => BIG.includes(m) && tired.has(m)).length * sl.sets, 0);
  const minSore = Math.min(...program.sessions.map(soreBig));
  const pool = program.sessions.filter((t) => soreBig(t) <= minSore + 2);
  let best = pool[0] ?? program.sessions[0], bestScore = -Infinity;
  for (const tpl of pool) {
    let need = 0, sore = 0;
    const give: Partial<Record<Muscle, number>> = {}; // fractional sets (krav 4)
    for (const slot of tpl.slots) {
      const ex = EX[slot.ex];
      if (!ex) continue;
      for (const [m, c] of Object.entries(coefOf(ex)) as [Muscle, number][]) give[m] = (give[m] ?? 0) + c * slot.sets;
      for (const m of ex.primary) if (tired.has(m)) sore += Math.max(W(m), 0.3) * slot.sets;
    }
    // Fair share: what a muscle still lacks this week, split over the sessions left. Sets up to the share
    // count fully, sets beyond it (up to what is lacking) a third – so sessions that fill many muscles a
    // fair amount win over sessions that fill one muscle far more than this session needs to.
    for (const [m, sets] of Object.entries(give) as [Muscle, number][]) {
      if (!(m in week)) continue;
      const lack = Math.max(0, aimOf(T, m) - week[m]);
      const share = lack / left;
      need += W(m) * (Math.min(sets, share) + Math.max(0, Math.min(sets, lack) - share) / 3);
      // Past 20 hard sets a week more does little (krav 4): sessions that would push a muscle beyond it lose points.
      need -= Math.max(W(m), 0.5) * Math.max(0, week[m] + sets - WEEK_CAP);
    }
    const f = famSets((m) => give[m] ?? 0);
    let freq = 0, covers = 0;
    for (const k of Object.keys(f) as (keyof typeof FAMILY)[]) {
      if (f[k] >= 3) { covers++; if (exposures[k] < 2) freq += 12 * (2 - exposures[k]) / left; }
    }
    const k = recent.indexOf(tpl.type);
    // The week's last session: cover the families that still lack their second session, not just one.
    const lacking = (Object.keys(f) as (keyof typeof FAMILY)[]).filter((k2) => exposures[k2] < 2 && f[k2] >= 3).length;
    // 4+ gym days: sessions often fall on consecutive days, so split sessions (one or two families) work
    // better – a full-body session leaves nothing recovered for tomorrow. 2–3 days: full body is best.
    const split = days >= 4 ? (covers >= 3 ? -12 : 0) : (covers >= 3 ? 3 : 0);
    const score = need + freq + split + (left === 1 ? 8 * lacking : 0) - 3 * sore - (k === 0 ? 12 : k === 1 ? 5 : 0) + Math.min(lastIdx(tpl.type), 20) * 0.1;
    if (score > bestScore) { bestScore = score; best = tpl; }
  }
  return { tpl: best, index: gym.length, sore: soreBig(best) };
}

// ---------------------------------------------------------------- Extra time at the end of a session

/** Muscles the extra exercises can fill (abs and front delts get plenty from other work). */
const EXTRA_MUSCLES: Muscle[] = ['chest', 'lats', 'upper_back', 'quads', 'hamstrings', 'glutes', 'side_delt', 'rear_delt', 'biceps', 'triceps', 'calves'];

export interface Extra { items: StrengthItem[]; why: string[] }

/**
 * "Har du extra tid?" at the end of a gym session: one exercise for about 10 minutes, two for 20. The
 * coach fills the muscles furthest below this week's target, counting the session just done – never a
 * muscle trained today or one still tired from the last 44 hours – with exercises from the programmes
 * that fit today's equipment, ones you have done before first. Three sets each, as in the programmes.
 */
/** Superset partner for a muscle: the opposite muscle (push–pull, biceps–triceps, front–back thigh). */
export const ANTAGONIST: Partial<Record<Muscle, Muscle>> = {
  chest: 'upper_back', upper_back: 'chest', lats: 'chest', biceps: 'triceps', triceps: 'biceps', quads: 'hamstrings',
  hamstrings: 'quads', glutes: 'quads', side_delt: 'rear_delt', rear_delt: 'side_delt', calves: 'biceps',
};

/** This week's sets per muscle, counting today's session, and whether it is off limits now (trained today or still tired). */
export function muscleWeek(ctx: ModuleCtx, today: ExerciseResult[]) {
  const T = muscleTargets(ctx);
  const week = weekVolume(ctx);
  const trainedToday = new Set<Muscle>();
  for (const r of today) {
    const ex = EX[r.id];
    if (!ex || !r.sets.length) continue;
    for (const [m, c] of Object.entries(coefOf(ex)) as [Muscle, number][]) { week[m] += c * r.sets.length; if (c >= 1) trainedToday.add(m); }
  }
  const tired = new Set(notRecovered(ctx));
  const off = (m: Muscle): 'i dag' | 'trött' | null => (trainedToday.has(m) ? 'i dag' : tired.has(m) ? 'trött' : null);
  const goal = (m: Muscle) => Math.max(1, aimOf(T, m));
  return { T, goal, week, off, muscles: EXTRA_MUSCLES.map((m) => ({ m, done: week[m], goal: goal(m), off: off(m) })) };
}

export function extraExercises(ctx: ModuleCtx, today: ExerciseResult[], minutes: number, focus?: Muscle, superset = false): Extra {
  const { goal, week, off: offWhy } = muscleWeek(ctx, today);
  const off = (m: Muscle) => offWhy(m) !== null;
  const W = (m: Muscle) => Math.max(weightOf(ctx.profile, m), 0.3);
  let behind = EXTRA_MUSCLES.filter((m) => !off(m) && week[m] < goal(m))
    .sort((a, b) => (goal(b) - week[b]) * W(b) - (goal(a) - week[a]) * W(a));
  // A chosen focus goes first (also when it is on target); in a superset its opposite muscle comes next.
  const lead = focus ?? behind[0];
  if (lead) behind = [lead, ...behind.filter((m) => m !== lead)];
  const anta = lead ? ANTAGONIST[lead] : undefined;
  if (superset && anta && !off(anta)) behind = [lead!, anta, ...behind.filter((m) => m !== lead && m !== anta)];
  const eq = equipmentAt(ctx.profile, ctx.checkin.place);
  const pool = [...new Set(PROGRAMS.filter((p) => p.id !== 'hip_rehab').flatMap((p) => p.sessions.flatMap((s) => s.slots.map((x) => x.ex))))]
    .map((id) => EX[id]).filter((ex): ex is Exercise => !!ex && canDo(ex, eq) && ex.group !== 'Höftrehab' && ex.group !== 'Mage' && ex.unit !== 'sek');
  const doneIds = new Set(today.map((r) => r.id));
  const core = coreIds(ctx.profile);
  const count = minutes >= 20 ? 2 : 1;
  const items: StrengthItem[] = [];
  const why: string[] = [];
  const used = new Set<Muscle>();
  for (const m of behind) {
    if (items.length >= count) break;
    if (used.has(m)) continue;
    // An exercise for this muscle that loads nothing trained today or still tired; done before first, then
    // the simplest (fewest main muscles – at the end of a session an isolation exercise costs the least).
    const options = pool.filter((ex) => ex.primary[0] === m && !doneIds.has(ex.id) && suggestable(ex, ctx.profile) && !ex.primary.some((x) => off(x) && x !== focus) && !(items[0] && superset && ex.primary.some((x) => EX[items[0].id].primary.includes(x))))
      .sort(suggestOrder(ctx.logs, core));
    const ex = options[0];
    if (!ex) continue;
    const o: TargetOpts = { own: true, profile: ctx.profile, place: ctx.checkin.place };
    const t = target(ex, ctx.logs, undefined, undefined, o);
    const item = toItem(t, { ex: ex.id, sets: 3 }, lastDone(ctx.logs, ex.id), o);
    item.restSec = item.restMin ?? item.restSec; // short on time: the lower end of the rest
    items.push(item);
    ex.primary.forEach((x) => used.add(x));
    why.push(`${MUSCLE_NAME[m]}: ${fmtKg(week[m])} av ${goal} set den här veckan.${superset && items.length === 2 ? ` Superset med ${items[0].name} – motsatt muskel, så ingen av dem tappar reps.` : ''}`);
  }
  return { items, why };
}

// ---------------------------------------------------------------- Supersets when time is short

const PUSH: Muscle[] = ['chest', 'front_delt', 'triceps', 'side_delt'];
const PULL: Muscle[] = ['lats', 'upper_back', 'biceps', 'rear_delt'];
/** Do two exercises go well together as a superset: no shared main muscle, and not two heavy leg lifts. */
export function canPair(a: StrengthItem, b: StrengthItem): boolean {
  const ea = EX[a.id], eb = EX[b.id];
  if (!ea || !eb) return false;
  if (ea.primary.some((m) => eb.primary.includes(m))) return false;
  if (HEAVY_LOWER.has(a.id) && HEAVY_LOWER.has(b.id)) return false;
  return true;
}
/** How well two exercises pair: opposite muscles (push–pull, biceps–triceps, front–back thigh) first. */
function pairScore(a: StrengthItem, b: StrengthItem): number {
  const pa = EX[a.id].primary, pb = EX[b.id].primary;
  const has = (l: Muscle[], g: Muscle[]) => l.some((m) => g.includes(m));
  const opposite = (has(pa, PUSH) && has(pb, PULL)) || (has(pa, PULL) && has(pb, PUSH))
    || (pa.includes('quads') && pb.includes('hamstrings')) || (pa.includes('hamstrings') && pb.includes('quads'));
  const legsAndUpper = has(pa, ['quads', 'hamstrings', 'glutes', 'calves']) !== has(pb, ['quads', 'hamstrings', 'glutes', 'calves']);
  return (opposite ? 3 : 0) + (legsAndUpper ? 2 : 0) + 1 - Math.abs(a.sets - b.sets) * 0.5;
}

/**
 * Supersets for the exercises at `positions` (not started or unfinished): pairs of exercises for different
 * muscles done back to back with the rest after the pair. Supersets of non-competing muscles take roughly
 * half the time with about the same strength and muscle gains (Robbins 2010, Weakley 2017; Zhang et al. 2025 meta-analysis) –
 * pairs for the same muscle cost reps and are not made. Exercises without a partner stay as they are.
 */
export function supersetPairs(items: StrengthItem[], positions: number[]): [number, number][] {
  const free = [...positions];
  const pairs: [number, number][] = [];
  while (free.length > 1) {
    const a = free.shift()!;
    let best = -1, score = -Infinity;
    for (const b of free) {
      if (!canPair(items[a], items[b])) continue;
      const s = pairScore(items[a], items[b]);
      if (s > score) { score = s; best = b; }
    }
    if (best >= 0) { pairs.push([a, best]); free.splice(free.indexOf(best), 1); }
  }
  return pairs;
}

/** Minutes for exercises done one by one vs. as these supersets (work ~40 s a set, rest after the pair). */
export function supersetMinutes(items: StrengthItem[], positions: number[], pairs: [number, number][], tm: TimeModel = DEFAULT_TIME): { before: number; after: number } {
  const sub = positions.map((p) => items[p]);
  const at = new Map(positions.map((p, k) => [p, k]));
  const before = estimateMinutes(sub, [], tm) - tm.overheadMin;
  const after = estimateMinutes(sub, pairs.map(([a, b]) => [at.get(a)!, at.get(b)!] as [number, number]), tm) - tm.overheadMin;
  return { before, after };
}

// ---------------------------------------------------------------- Is the next gym session ready?

/**
 * When the next gym session is ready: the muscles it trains should be recovered, not just the week's
 * count. Today's session at your usual hour, or else the first day (up to four days ahead) when the
 * session the programme would give then puts at most ~3 weighted sets on muscles trained hard in the
 * last ~44 h. Null when it is ready today. Fixed programmes keep their order, so this is how a push
 * session waits a day after an upper-body session with dips – the coach suggests running instead.
 */
export function gymRestUntil(ctx: ModuleCtx): { until: Date; title: string; muscles: Muscle[] } | null {
  const program = programOf(ctx.profile);
  if (program.id === 'hip_rehab') return null;
  const h = usualHour(ctx);
  // Krav 6: the session waits while a big muscle it trains (2+ sets as a main muscle) is still tired.
  const soreAt = (t: Date) => {
    const c = { ...ctx, now: t };
    const f = fatigue(c.logs, t);
    const { tpl } = nextTemplate(c, program);
    const hit = new Map<Muscle, number>();
    for (const sl of tpl.slots) for (const m of EX[sl.ex]?.primary ?? []) if (BIG_MUSCLES.includes(m)) hit.set(m, (hit.get(m) ?? 0) + sl.sets);
    const muscles = [...hit.entries()].filter(([m, n]) => n >= 2 && f[m] > TIRED_AT).sort((a, b) => f[b[0]] - f[a[0]]).map(([m]) => m);
    return { title: tpl.title, muscles };
  };
  const first = trainingTime(ctx, ctx.now);
  const now = soreAt(first);
  if (!now.muscles.length) return null;
  for (let d = 1; d <= 4; d++) {
    const t = new Date(ctx.now.getFullYear(), ctx.now.getMonth(), ctx.now.getDate() + d, h);
    if (!soreAt(t).muscles.length) return { until: new Date(t.getFullYear(), t.getMonth(), t.getDate()), title: now.title, muscles: now.muscles };
  }
  return null;
}
export const muscleList = (ms: Muscle[]) => {
  const n = ms.slice(0, 3).map((m) => MUSCLE_NAME[m].toLowerCase());
  return n.length > 1 ? `${n.slice(0, -1).join(', ')} och ${n[n.length - 1]}` : n[0] ?? '';
};

// ---------------------------------------------------------------- Rolling: your exercises and a balanced week

/**
 * An exercise's role: its main muscles, compound or isolation, a heavy leg lift or not, loaded or bodyweight.
 * Same role = can stand in for each other – a squat for a hack squat, never a warm-up lunge for a squat.
 */
export const roleOf = (ex: Exercise) => `${[...ex.primary].sort().join('+')}:${ex.compound ? 'c' : 'i'}${HEAVY_LOWER.has(ex.id) ? 'h' : ''}${ex.step === 0 ? 'b' : ''}`;

/**
 * Your exercises: per role, those done in the last 8 weeks that today's equipment allows – most often first,
 * then most recent. Rolling keeps to them, so the same lifts come back week after week and can progress:
 * double progression needs repeats, and frequent random rotation between many exercises may cost gains
 * (Baz-Valle 2019); a stable core with some variation works as well as fixed exercises (Kassiano 2022).
 */
export function exerciseBank(logs: SessionLog[], now: Date, eq: Set<Need>): Map<string, string[]> {
  const from = now.getTime() - 56 * 864e5;
  const stat = new Map<string, { n: number; last: number }>();
  for (const l of logs) {
    const t = new Date(l.startedAt).getTime();
    if (l.module !== 'gym' || l.data?.kind !== 'strength' || t < from || t >= now.getTime()) continue;
    for (const r of l.data.exercises) {
      if (!r.sets.length || !EX[r.id]) continue;
      const st = stat.get(r.id) ?? { n: 0, last: 0 };
      st.n++; st.last = Math.max(st.last, t); stat.set(r.id, st);
    }
  }
  const bank = new Map<string, string[]>();
  for (const [id] of [...stat.entries()].sort((a, b) => b[1].n - a[1].n || b[1].last - a[1].last)) {
    const ex = EX[id];
    if (!ex || ex.group === 'Höftrehab' || !canDo(ex, eq)) continue;
    bank.set(roleOf(ex), [...(bank.get(roleOf(ex)) ?? []), id]);
  }
  return bank;
}

/**
 * Muscles a finisher is for: the small ones the sessions' compound lifts reach least. The big ones get
 * their sets from the sessions themselves, so an upper-body day never ends with leg extensions.
 */
const FINISH: Muscle[] = ['side_delt', 'rear_delt', 'calves', 'hamstrings', 'biceps', 'triceps'];

/** Muscles that can take over isolation sets (front delts get plenty from pressing; abs have their own sessions). */
const REBALANCE: Muscle[] = ['side_delt', 'rear_delt', 'hamstrings', 'calves', 'biceps', 'triceps', 'chest', 'lats', 'upper_back', 'quads', 'glutes'];

/**
 * Krav 8: the order exercises are suggested in – your core choice first, then one trained at long muscle
 * length (stretched: overhead triceps, leg curls, Bayesian curls … grow more, Maeo 2021/2023, Pedrosa 2022),
 * machine or cable for isolation, less load on the lower back, and last the ones you have done most.
 */
export function suggestOrder(logs: SessionLog[], core: Set<string> = new Set()): (a: Exercise, b: Exercise) => number {
  const n = new Map<string, number>();
  const done = (id: string) => n.get(id) ?? (n.set(id, history(logs, id).length), n.get(id)!);
  const key = (ex: Exercise) => [core.has(ex.id) ? 0 : 1, STRETCH_TAG.has(ex.id) ? 0 : 1,
    !ex.compound && (ex.needs.includes('machine') || ex.needs.includes('cable')) ? 0 : 1, LOW_BACK.has(ex.id) ? 1 : 0, -done(ex.id), ex.primary.length];
  return (a, b) => { const x = key(a), y = key(b); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
}
/** Krav 3: the exercises on your core list this block. */
export const coreIds = (profile: Profile) => (abcMode(profile) ? new Set(Object.values(coreBlock(profile).days).flat().map((x) => x.ex)) : new Set<string>());
/** Krav 8: strength and conditioning exercises are never suggested on their own when the goal is muscle. */
export const suggestable = (ex: Exercise, profile: Profile) => !(profile.goals.gym === 'muscle' && STRENGTH_TAG.has(ex.id));

/** An isolation exercise for a muscle: one of yours for it first, else one from the programmes you can do here. */
function isolationFor(m: Muscle, eq: Set<Need>, bank: Map<string, string[]>, logs: SessionLog[], skip: Set<string>, profile?: Profile, only?: Set<string>): Exercise | null {
  const ok = (id: string) => !only || only.has(id);
  const mine = [...bank.entries()].filter(([r]) => r.split(':')[1].startsWith('i') && r.split(':')[0].split('+')[0] === m).flatMap(([, ids]) => ids).find((id) => !skip.has(id) && EX[id].unit !== 'sek' && ok(id));
  if (mine) return EX[mine];
  const pool = [...new Set([...(only ?? []), ...PROGRAMS.filter((p) => p.id !== 'hip_rehab').flatMap((p) => p.sessions.flatMap((x) => x.slots.map((y) => y.ex)))])]
    .map((id) => EX[id]).filter((ex): ex is Exercise => !!ex && ok(ex.id) && !ex.compound && ex.primary[0] === m && canDo(ex, eq) && ex.unit !== 'sek' && !skip.has(ex.id) && (!profile || suggestable(ex, profile)));
  return pool.sort(suggestOrder(logs))[0] ?? null;
}

/**
 * A balanced week in Rolling: the sessions are fixed templates, so some muscles get far more than the
 * weekly target (glutes from every squat and lunge) and small ones far less (side and rear delts, calves).
 * An isolation exercise whose muscles already reach the target over the last 7 days – this session
 * included – is swapped for one that trains a muscle under it: same sets, same time. Weekly sets per
 * muscle drive growth (Schoenfeld 2017 [2]); sets past the target add little.
 */
function rebalance(ctx: ModuleCtx, items: StrengthItem[], eq: Set<Need>, bank: Map<string, string[]>): string[] {
  const T = muscleTargets(ctx);
  const goal = (m: Muscle) => aimOf(T, m);
  const W = (m: Muscle) => weightOf(ctx.profile, m);
  const recent = weekVolume(ctx);
  const tired = new Set(notRecovered(ctx));
  const sess = (m: Muscle) => itemSets(items, m);
  const notes: string[] = [];
  for (let k = items.length - 1; k >= 0; k--) {
    const d = items[k], ex = EX[d.id];
    if (!ex || ex.compound || d.unit === 'sek' || ex.primary.includes('abs')) continue;
    if (!ex.primary.every((m) => recent[m] + sess(m) - d.sets >= goal(m))) continue;
    const inSession = new Set(items.flatMap((i) => EX[i.id]?.primary ?? []));
    const want = REBALANCE.filter((m) => W(m) > 0 && !tired.has(m) && !inSession.has(m) && recent[m] + sess(m) < goal(m) - 2)
      .sort((a, b) => (goal(b) - recent[b] - sess(b)) * W(b) - (goal(a) - recent[a] - sess(a)) * W(a));
    for (const m of want) {
      const n = isolationFor(m, eq, bank, ctx.logs, new Set(items.map((i) => i.id)), ctx.profile);
      if (!n) continue;
      notes.push(`${n.name} i stället för ${d.name.toLowerCase()}: ${MUSCLE_NAME[ex.primary[0]].toLowerCase()} har redan ${fmtKg(recent[ex.primary[0]] + sess(ex.primary[0]) - d.sets)} set senaste veckan, ${MUSCLE_NAME[m].toLowerCase()} ${fmtKg(recent[m] + sess(m))} av ${fmtKg(goal(m))}.`);
      const o: TargetOpts = { own: true, profile: ctx.profile, place: ctx.checkin.place };
      items[k] = toItem(target(n, ctx.logs, undefined, undefined, o), { ex: n.id, sets: d.sets }, lastDone(ctx.logs, n.id), o);
      break;
    }
  }
  return notes.slice(0, 2);
}

/**
 * Finishers: 2–3 sets at the end for the muscles furthest under the weekly target (last 7 days, this session
 * included) that are recovered and not trained today – most often side and rear delts, calves and
 * hamstrings, which the sessions' compound lifts reach least. Only with time left over as the session
 * stands: 3 sets, else 2, else none – the main session is never cut for them. Weekly sets per muscle
 * drive growth (Schoenfeld 2017 [2]).
 */
function finishers(ctx: ModuleCtx, items: StrengthItem[], eq: Set<Need>, bank: Map<string, string[]>, fits: () => boolean, only?: Set<string>): string[] {
  const T = muscleTargets(ctx);
  const goal = (m: Muscle) => aimOf(T, m);
  const W = (m: Muscle) => weightOf(ctx.profile, m);
  const recent = weekVolume(ctx);
  const tired = new Set(notRecovered(ctx));
  const sess = (m: Muscle) => itemSets(items, m);
  const inSession = new Set(items.flatMap((i) => EX[i.id]?.primary ?? []));
  const want = FINISH.filter((m) => W(m) > 0 && !tired.has(m) && !inSession.has(m) && goal(m) - recent[m] - sess(m) >= 3)
    .sort((a, b) => (goal(b) - recent[b] - sess(b)) * W(b) - (goal(a) - recent[a] - sess(a)) * W(a));
  const added: string[] = [];
  for (const m of want) {
    if (added.length >= 2) break;
    const n = isolationFor(m, eq, bank, ctx.logs, new Set(items.map((i) => i.id)), ctx.profile, only);
    if (!n || n.primary.some((x) => inSession.has(x))) continue;
    const o: TargetOpts = { own: true, profile: ctx.profile, place: ctx.checkin.place };
    const it = toItem(target(n, ctx.logs, undefined, undefined, o), { ex: n.id, sets: Math.min(3, Math.floor(goal(m) - recent[m] - sess(m))) }, lastDone(ctx.logs, n.id), o);
    it.note = [`Avslutning: ${MUSCLE_NAME[m].toLowerCase()} har ${fmtKg(recent[m] + sess(m))} av ${fmtKg(goal(m))} set de senaste sju dagarna.`, it.note].filter(Boolean).join(' ');
    items.push(it);
    while (!fits() && it.sets > 2) it.sets--;
    if (!fits()) { items.pop(); break; }
    const sets = it.sets;
    n.primary.forEach((x) => inSession.add(x));
    added.push(`${n.name} (${sets} set)`);
  }
  return added.length ? [`Avslutning för det som ligger efter i veckan: ${added.join(' och ')}. Tiden räcker, och de musklerna får minst av passens basövningar.`] : [];
}
