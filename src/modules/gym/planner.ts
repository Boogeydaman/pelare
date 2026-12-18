// Gym planner: picks exercises for the place, sets loads with double progression,
// climbs bodyweight ladders and tracks weekly volume per muscle.
import { fmtDate, isSameDay, weekStart } from '../../core/format';
import type { ExerciseResult, Goals, PlannedSession, Profile, SessionLog, StrengthItem } from '../../core/types';
import type { ModuleCtx } from '../types';
import { gymDaysOf, isMinWeek, pausedWeeks } from '../common';
import { plannedFor } from '../../core/plan';
import { hipTemplate } from './hip';
import { EX, MUSCLES, MUSCLE_NAME, loadUnit, type Exercise, type Muscle, type Need } from './exercises';
import { PROGRAMS, PROGRAM_BY_ID, type GymProgram, type SessionTemplate, type Slot } from './programs';

import { canDo, equipmentAt } from './equipment';
export { canDo, equipmentAt };

// ---------------------------------------------------------------- Rules used here (see docs/SPEC.md section 6)

/**
 * strength.weekly_sets: 10–20 hard sets per muscle and week [1][2]; minimum dose 4–6 [11].
 * The goal sets the ceiling, the number of gym days what is realistic: about 3 hard sets per muscle
 * and session, so 2 sessions aim for the minimum dose (6) instead of a target that can't be reached.
 */
export function weeklyTarget(goal: Goals['gym'], gymDays = 4): number {
  const byGoal = goal === 'muscle' ? 14 : goal === 'stronger' ? 10 : 6;
  return Math.max(4, Math.min(byGoal, gymDays * 3));
}
/** strength.session_cap: about 10 hard sets per muscle and session (H, [14]; Dr Mike: 10–12). */
export const SESSION_CAP = 10;
/** strength.progression: double progression, drop 7.5 % after two failed sessions (H). */
const DROP_PCT = 0.075;
/** Hours a muscle needs after a hard session before it is trained hard again (H; Dr Mike: never train sore muscles). */
const RECOVERY_H = 44;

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
    if (HEAVY_LOWER.has(ex.id)) return [heavy ? 300 : 240, 180];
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

const failed = (r: ExerciseResult, lo: number) => r.feel === 3 || r.sets.some((s) => s.reps < lo);
const round = (v: number, step: number) => Math.max(step, Math.round(v / step) * step);

export interface Target { ex: Exercise; kg: number | null; reps: number; note?: string; progressed?: boolean; plateau?: string; load?: string }

/** Estimated one-rep max (Epley). */
export const e1rm = (kg: number, reps: number) => (reps <= 1 ? kg : kg * (1 + reps / 30));
const bestE1rm = (r: ExerciseResult) => Math.max(0, ...r.sets.map((s) => e1rm(s.kg, s.reps)));

// ---------------------------------------------------------------- Changing rep range or load target

/** Reps in reserve from how the last set felt: easy = 4+ left, moderate = 1–3, hard = none. */
const RIR_OF_FEEL: Record<number, number> = { 1: 4, 2: 2, 3: 0 };
/** Estimated 1RM from one session of one exercise, counting the reps that were left in reserve. */
export function estMax(r: ExerciseResult): number {
  const rir = r.rir ?? (r.feel ? RIR_OF_FEEL[r.feel] : 2);
  return Math.max(0, ...r.sets.filter((s) => s.kg > 0).map((s) => e1rm(s.kg, Math.min(15, s.reps + rir))));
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

/** The best estimated max of the last 2–3 sessions within six weeks – steadier than one session (a bad day). */
export function recentMax(hist: { date: string; result: ExerciseResult }[]): number {
  const newest = hist[0] ? new Date(hist[0].date).getTime() : 0;
  return Math.max(0, ...hist.slice(0, 3).filter((h) => newest - new Date(h.date).getTime() <= 42 * 864e5).map((h) => estMax(h.result)));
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
 * Plateau: the last three sessions with no progress in estimated max. Tips follow common practice for
 * breaking plateaus: a short deload, a rep-range change or a similar exercise for a while (H).
 */
export function plateauTip(hist: Done[], ex: Exercise): string | undefined {
  if (hist.length < 3 || ex.step === 0) return undefined;
  const [a, b, c] = hist.slice(0, 3).map((h) => bestE1rm(h.result));
  if (!a || a > Math.max(b, c) * 1.01) return undefined;
  const kg = Math.max(...hist[0].result.sets.map((s) => s.kg));
  const alt = ex.alt?.[0] && EX[ex.alt[0]] ? EX[ex.alt[0]].name.toLowerCase() : null;
  return `Platå: samma nivå tre pass i rad. Prova ett av: sänk till ${fmtKg(round(kg * 0.9, ex.step))} kg och bygg upp igen i två veckor, byt till 3–5 reps tyngre ett tag${alt ? `, eller kör ${alt} i några veckor` : ''}. Sov och ät tillräckligt – det är ofta där det sitter.`;
}

/** Double progression for loaded exercises; ladder steps for bodyweight. */
export function target(base: Exercise, logs: SessionLog[], range?: [number, number], load?: { pct?: { of: number; base: '1rm' | 'tm' }; rir?: number }): Target {
  const ex = currentVariant(base, logs);
  const [lo, hi] = range ?? ex.reps;
  const hist = history(logs, ex.id);

  // Stepped up but could not reach the bottom of the range – go back one step.
  if (ex !== base && hist[0] && hist[0].result.sets.every((s) => s.reps < lo) && ex.easier) {
    const back = EX[ex.easier];
    return { ex: back, kg: 0, reps: (range ?? back.reps)[1], note: `Tillbaka till ${back.name.toLowerCase()} en vecka till.` };
  }

  if (!hist.length) {
    const bodyweight = ex.step === 0 || ex.needs.length === 0 || ex.needs.every((n) => n === 'pullup_bar' || n === 'dip_bars');
    return {
      ex, kg: bodyweight ? 0 : null, reps: lo,
      note: bodyweight ? 'Första gången: hitta en nivå där du har 2–3 reps kvar.' : `Första gången: välj en vikt du klarar ungefär ${hi} gånger med 2–3 reps kvar.`,
    };
  }

  const last = hist[0].result;
  const plateau = plateauTip(hist, ex);
  const kg = Math.max(...last.sets.map((s) => s.kg));

  // A new rep range or load target (new programme, other session): start from this exercise's estimated
  // max instead of just adding a step – a percentage from the programme first, otherwise the weight that
  // leaves about 2 reps in reserve at the new target. Rounded down. The usual progression continues after.
  if (kg > 0 && ex.step > 0 && ex.id === hist[0].result.id && rangeChanged(last, lo, hi)) {
    const max = recentMax(hist);
    if (max > 0) {
      if (load?.pct) {
        const baseKg = load.pct.base === 'tm' ? max * 0.9 : max;
        const w = Math.max(ex.step, floorTo(baseKg * load.pct.of, ex.step));
        const of = `${Math.round(load.pct.of * 100)} % av ${load.pct.base === 'tm' ? `träningsmax (90 % av beräknat max, ${kgTxt(baseKg)} kg)` : `beräknat max (${kgTxt(max)} kg)`}`;
        return { ex, kg: w, reps: lo, load: of, note: `Nytt repintervall: ${of}, från ${kgTxt(kg)} kg × ${last.sets.map((s) => s.reps).join(', ')} förra gången.`, plateau };
      }
      const rir = load?.rir ?? 2;
      const w = Math.max(ex.step, floorTo(kgFor(max, lo, rir), ex.step));
      const txt = `cirka ${rir}–${rir + 1} reps kvar vid ${lo} reps, från beräknat max ${kgTxt(max)} kg`;
      return { ex, kg: w, reps: lo, load: txt, note: `Nytt repintervall: ${txt}.`, plateau };
    }
  }
  const minReps = Math.min(...last.sets.map((s) => s.reps));
  const allTop = last.sets.every((s) => s.reps >= hi) && last.feel !== 3;

  if (allTop) {
    if (ex.harder && kg === 0) {
      const h = EX[ex.harder];
      return { ex: h, kg: 0, reps: (range ?? h.reps)[0], note: `Nästa steg: ${h.name.toLowerCase()}. Du klarade ${hi} reps i alla set.`, progressed: true };
    }
    if (ex.step > 0) {
      return { ex, kg: kg + ex.step, reps: lo, note: kg === 0 ? `Lägg på ${String(ex.step).replace('.', ',')} kg extra.` : `+${String(ex.step).replace('.', ',')} kg – alla set nådde ${hi} reps.`, progressed: true };
    }
    return { ex, kg: 0, reps: hi, note: 'Toppen nådd – gör det svårare med långsammare tempo eller paus i botten.' };
  }
  if (failed(last, lo) && hist[1] && failed(hist[1].result, lo) && ex.step > 0 && kg > 0) {
    return { ex, kg: round(kg * (1 - DROP_PCT), ex.step), reps: lo, note: 'Två tunga pass i rad – vikten sänks lite så att du kan bygga upp igen.' };
  }
  if (failed(last, lo)) return { ex, kg, reps: Math.max(lo, minReps), note: 'Samma vikt som förra gången.', plateau };
  return { ex, kg, reps: Math.min(hi, minReps + 1), note: `Sikta på ${Math.min(hi, minReps + 1)} reps.`, plateau };
}

// ---------------------------------------------------------------- Volume and recovery

/** Hard sets per muscle (primary 1, secondary 0.5) since `from`. */
export function volume(logs: SessionLog[], from: Date): Record<Muscle, number> {
  const v = Object.fromEntries(MUSCLES.map((m) => [m, 0])) as Record<Muscle, number>;
  for (const l of logs) {
    if (l.data?.kind !== 'strength' || new Date(l.startedAt) < from) continue;
    for (const r of l.data.exercises) {
      const ex = EX[r.id];
      if (!ex) continue;
      ex.primary.forEach((m) => { if (m in v) v[m] += r.sets.length; });
      ex.secondary.forEach((m) => { if (m in v) v[m] += r.sets.length * 0.5; });
    }
  }
  return v;
}

export const weekVolume = (ctx: ModuleCtx) => volume(ctx.logs, weekStart(ctx.now));

/** Muscles trained with at least 3 sets in the last RECOVERY_H hours. */
export function notRecovered(ctx: ModuleCtx): Muscle[] {
  const v = volume(ctx.logs, new Date(ctx.now.getTime() - RECOVERY_H * 3600_000));
  return MUSCLES.filter((m) => v[m] >= 3);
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
  if (program.id === 'rolling') return gymToday(ctx) ? rollingNext({ ...ctx, now: trainingTime(ctx, ctx.now) }, program) : rollingAhead(ctx, program);
  if (program.id === 'hip_rehab') return hipTemplate(ctx);
  const started = new Date(ctx.profile.enrollments.gym?.startedAt ?? 0);
  const types = new Set(program.sessions.map((s) => s.type));
  const done = ctx.logs.filter((l) => l.module === 'gym' && new Date(l.startedAt) >= started && types.has(l.type)).length;
  return { tpl: program.sessions[done % program.sessions.length], index: done };
}

const fmtKg = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

export function estimateMinutes(items: StrengthItem[], pairs: [number, number][] = []): number {
  const work = (i: StrengthItem) => (i.unit === 'sek' ? i.reps[0] : 40);
  const paired = new Set(pairs.flat());
  const single = items.reduce((a, i, k) => a + (paired.has(k) ? 0 : i.sets * (work(i) + i.restSec)), 0);
  // A superset: both exercises back to back (15 s to switch), then the longer of the two rests.
  const ss = pairs.reduce((a, [x, y]) => a + Math.max(items[x].sets, items[y].sets) * (work(items[x]) + work(items[y]) + 15 + Math.max(items[x].restSec, items[y].restSec)), 0);
  return Math.round(5 + (single + ss) / 60);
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
export const DELOAD_EVERY = 6;
export function deloadWeek(ctx: ModuleCtx): { week: number; on: boolean } {
  const id = ctx.profile.enrollments.gym?.programId;
  const started = new Date(ctx.profile.enrollments.gym?.startedAt ?? ctx.now);
  // Minimum weeks pause the programme: they are not counted, and a minimum week is never a deload.
  const week = Math.max(1, Math.floor((weekStart(ctx.now).getTime() - weekStart(started).getTime()) / (7 * 864e5)) + 1 - pausedWeeks(ctx.profile, started, ctx.now));
  return { week, on: id !== 'hip_rehab' && week % DELOAD_EVERY === 0 && !isMinWeek(ctx.profile, ctx.now) };
}

export function build(ctx: ModuleCtx, tpl: SessionTemplate, opts: { minutes?: number; reasons?: string[] } = {}): PlannedSession {
  const place = ctx.checkin.place;
  const eq = equipmentAt(ctx.profile, place);
  const swapped: string[] = [];
  const items: StrengthItem[] = [];
  const progress: string[] = [];

  // Rolling: your own exercises per role, so the same lifts come back and can progress.
  const rolling = programOf(ctx.profile).id === 'rolling' && !tpl.type.startsWith('hip') && !tpl.type.startsWith('core');
  const special0 = tpl.type.startsWith('hip') || tpl.type.startsWith('core');
  const yours = special0 ? null : exerciseBank(ctx.logs, ctx.now, eq);
  const bank = rolling ? yours : null;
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
      // The session's rep range stays (heavy fives stay fives); its notes and % loads belonged to the other exercise.
      const sameUnit = (r.slot.unit ?? 'reps') === (EX[pick].unit ?? 'reps');
      r.base = EX[pick]; r.slot = { ex: pick, sets: r.slot.sets, rir: r.slot.rir, ...(r.slot.reps && sameUnit ? { reps: r.slot.reps } : {}) };
    }
  }
  for (const { slot, base } of resolved) {
    if (base.id !== slot.ex) swapped.push(base.name);
    const t = target(base, ctx.logs, slot.reps, { pct: slot.ex === base.id ? slot.pct : undefined, rir: slot.rir });
    if (t.progressed && progress.length < 1) progress.push(`${t.ex.name}: ${t.note?.replace(/\.$/, '')}.`);
    items.push(toItem(t, slot, history(ctx.logs, t.ex.id)[0]));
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
  if (deload) for (const it of items) { it.sets = Math.max(1, Math.ceil(it.sets / 2)); it.target = it.reps[0]; it.warmup = it.warmup?.slice(-1); }

  // Fit the time: first shorten the rests toward their lower end, then trim sets on the last exercises,
  // then drop exercises (keep at least 3).
  // Rolling: isolation sets on muscles that already have their week go to muscles that lag behind.
  const moved = rolling && !deload ? rebalance(ctx, items, eq, bank!) : [];

  // Not enough time: (1) rests to the lower end of their range, (2) shorter still, down to the floor (the main
  // lift keeps its rest when the goal is strength), (3) opposite-muscle supersets – about the same result in
  // far less time [11]; only then (4) fewer sets on the last exercises and (5) fewer exercises.
  const limit = opts.minutes ?? ctx.checkin.minutes;
  const special = tpl.type.startsWith('hip') || tpl.type.startsWith('core');
  let pairs: [number, number][] = [];
  const est = () => estimateMinutes(items, pairs);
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
  if (est() > limit && !special) {
    const pos = items.map((_, k) => k).filter((k) => !HEAVY_LOWER.has(items[k].id) && items[k].unit !== 'sek' && !(k === 0 && ctx.profile.goals.gym === 'stronger'));
    pairs = supersetPairs(items, pos);
    if (pairs.length) fitted.push(`Superset för att hinna: ${pairs.map(([a, b]) => `${items[a].name} + ${items[b].name}`).join(', ')}. Olika muskler direkt efter varandra och vilan efter paret – ungefär samma resultat på kortare tid.`);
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
    ? finishers(ctx, items, eq, yours, roomFor) : [];
  if (finish.length && lowRest) finish.push('Vilan ligger i nedre delen av sitt spann i dag för att avslutningen ska få plats – fler set ger mer än några sekunders längre vila.');

  const week = weekVolume(ctx);
  const goal = weeklyTarget(ctx.profile.goals.gym, gymDaysOf(ctx.profile));

  // Time left over and the week behind: a 4th set on the big lifts (3–4 sets on the main compound lifts is
  // the usual hypertrophy prescription, e.g. Nippard, Israetel), as long as the muscle is still under the
  // weekly target after this session and under the per-session cap. Not when tired, back after a break,
  // in a deload week or in the hip rehab. More time now gives more work, not only less.
  const extra: string[] = [];
  // Never when the rests were already cut to fit: then the time is not left over.
  if (!deload && !fitted.length && gymGap < 10 && ctx.checkin.feeling !== 'trott' && ctx.checkin.feeling !== 'sjuk' && !tpl.type.startsWith('hip') && !tpl.type.startsWith('core')) {
    const session = (m: Muscle) => items.reduce((a, i) => a + ((EX[i.id]?.primary ?? []).includes(m) ? i.sets : 0), 0);
    for (const it of items) {
      const ex = EX[it.id];
      if (!ex?.compound || it.unit === 'sek' || it.sets >= 4 || it.sets < 3) continue;
      const behind = ex.primary.some((m) => week[m] !== undefined && week[m] + session(m) < goal);
      if (!behind || ex.primary.some((m) => session(m) + 1 > SESSION_CAP)) continue;
      it.sets++;
      if (est() > limit) { it.sets--; continue; }
      extra.push(it.name);
    }
  }

  const hit = [...new Set(items.flatMap((i) => EX[i.id]?.primary ?? []))];
  const low = hit.filter((m) => week[m] < goal).sort((a, b) => week[a] - week[b]).slice(0, 2);
  const tired = notRecovered(ctx).filter((m) => hit.includes(m));

  const reasons = [
    ...(deload ? [`Deloadvecka (vecka ${deloadWeek(ctx).week}): halva seten, samma vikt och 3–4 reps kvar. Tröttheten hinner släppa – nästa vecka är du starkare.`] : []),
    ...(opts.reasons ?? []),
    ...fitted,
    ...(low.length ? [`${low.map((m) => MUSCLE_NAME[m]).join(' och ')}: ${low.map((m) => fmtKg(week[m])).join(' och ')} av ${goal} set den här veckan.`] : []),
    ...progress,
    ...(extra.length ? [`4 set på ${extra.slice(0, 2).join(' och ').toLowerCase()}: tiden räcker och veckans set ligger efter målet.`] : []),
    ...moved,
    ...finish,
    ...(own.length ? [`Dina övningar: ${own.slice(0, 2).join(', ')}. Samma övningar vecka efter vecka gör att du kan öka vikten.`] : []),
    ...(swapped.length ? [`Anpassat ${place === 'travel' ? 'utan utrustning' : place === 'home' ? 'för hemma' : 'för gymmet'}: ${swapped.slice(0, 3).join(', ').toLowerCase()} i stället för programmets övningar. Passet räknas i programmet som vanligt.`] : []),
    ...(tired.length >= 2 ? [`${tired.slice(0, 2).map((m) => MUSCLE_NAME[m]).join(' och ')} tränades hårt nyss – vänta gärna en dag.`] : []),
  ];

  return {
    id: `gym:${tpl.type}`, module: 'gym', type: tpl.type, title: tpl.title + (swapped.length ? (place === 'travel' ? ' utan utrustning' : place === 'home' ? ' hemma' : '') : ''),
    minutes: est(), effort: 'hårt',
    summary: `${items.length} övningar · ${items.reduce((a, i) => a + i.sets, 0)} set${pairs.length ? ` · ${pairs.length} superset` : ''}`,
    reasons: reasons.map((text) => ({ text })),
    content: { kind: 'strength', items, ...(pairs.length ? { pairs } : {}) },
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

function toItem(t: Target, slot: Slot, last?: Done): StrengthItem {
  const range = slot.reps ?? t.ex.reps;
  const bodyweight = t.kg === 0;
  return {
    id: t.ex.id, name: t.ex.name, sets: slot.sets, reps: range, kg: t.kg, step: t.ex.step || 2.5,
    restSec: slot.rest ?? restFor(t.ex, range)[0], restMin: slot.rest ?? restFor(t.ex, range)[1], cue: t.ex.cue, bodyweight, unit: slot.unit ?? t.ex.unit,
    // "Sikta på …" / "Samma vikt …" are shown in the aim box instead.
    note: [slot.note, last && t.note && /^(Sikta på|Samma vikt)/.test(t.note) ? undefined : t.note].filter(Boolean).join(' '),
    target: t.reps,
    last: lastText(last),
    aim: last ? (t.kg ? `${fmtKg(t.kg)} ${loadUnit(t.ex).short} × ${t.reps}${range[1] > t.reps ? `–${range[1]}` : ''}` : `${t.reps}${range[1] > t.reps ? `–${range[1]}` : ''} ${(slot.unit ?? t.ex.unit) === 'sek' ? 's' : 'reps'}`) : undefined,
    plateau: t.plateau,
    load: t.load,
  };
}

/** Swap an exercise in a running session for another one, with its own target from the history. */
export function swapItem(item: StrengthItem, id: string, logs: SessionLog[]): StrengthItem | null {
  const ex = EX[id];
  if (!ex) return null;
  const t = target(ex, logs);
  return toItem(t, { ex: id, sets: item.sets }, history(logs, t.ex.id)[0]);
}

/** Similar exercises for a swap: same main muscle, usable with today's equipment, most overlap first. */
export function similar(id: string, eq: Set<Need>): Exercise[] {
  const ex = EX[id];
  if (!ex) return [];
  const main = new Set(ex.primary);
  const can = (e: Exercise) => e.needs.every((n) => eq.has(n));
  const score = (e: Exercise) => e.primary.filter((m) => main.has(m)).length * 3 + e.secondary.filter((m) => main.has(m)).length + (ex.alt?.includes(e.id) ? 4 : 0) + (e.compound === ex.compound ? 1 : 0) + (e.needs.length && eq.has('barbell') ? 2 : 0);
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

/** How much each muscle weighs when choosing the next session: big muscles first; small ones get work from the compound lifts too. */
const PICK_WEIGHT: Record<Muscle, number> = {
  chest: 1, lats: 1, upper_back: 1, quads: 1, hamstrings: 1, glutes: 0.8, side_delt: 0.7,
  triceps: 0.6, biceps: 0.6, calves: 0.6, rear_delt: 0.5, front_delt: 0.4, abs: 0.4, traps: 0.3, forearms: 0.3,
};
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
  const goal = weeklyTarget(ctx.profile.goals.gym, days);
  const week = weekVolume(ctx);
  const tired = new Set(notRecovered(ctx));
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
    const give: Partial<Record<Muscle, number>> = {}; // primary + half the secondary sets
    for (const slot of tpl.slots) {
      const ex = EX[slot.ex];
      if (!ex) continue;
      for (const m of ex.primary) { give[m] = (give[m] ?? 0) + slot.sets; if (tired.has(m)) sore += (PICK_WEIGHT[m] ?? 0.3) * slot.sets; }
      for (const m of ex.secondary) give[m] = (give[m] ?? 0) + slot.sets * 0.5;
    }
    // Fair share: what a muscle still lacks this week, split over the sessions left. Sets up to the share
    // count fully, sets beyond it (up to what is lacking) a third – so sessions that fill many muscles a
    // fair amount win over sessions that fill one muscle far more than this session needs to.
    for (const [m, sets] of Object.entries(give) as [Muscle, number][]) {
      if (!(m in week)) continue;
      const lack = Math.max(0, goal - week[m]);
      const share = lack / left;
      need += (PICK_WEIGHT[m] ?? 0.3) * (Math.min(sets, share) + Math.max(0, Math.min(sets, lack) - share) / 3);
      // Past ~20 hard sets a week more does little: sessions that would push a muscle beyond it lose points.
      need -= (PICK_WEIGHT[m] ?? 0.3) * Math.max(0, week[m] + sets - 20);
    }
    const f = famSets((m) => give[m] ?? 0);
    let freq = 0, covers = 0;
    for (const k of Object.keys(f) as (keyof typeof FAMILY)[]) {
      if (f[k] >= 3) { covers++; if (exposures[k] < 2) freq += 6 * (2 - exposures[k]) / left; }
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
  const goal = weeklyTarget(ctx.profile.goals.gym, gymDaysOf(ctx.profile));
  const week = weekVolume(ctx);
  const trainedToday = new Set<Muscle>();
  for (const r of today) {
    const ex = EX[r.id];
    if (!ex || !r.sets.length) continue;
    ex.primary.forEach((m) => { week[m] += r.sets.length; trainedToday.add(m); });
    ex.secondary.forEach((m) => { week[m] += r.sets.length * 0.5; });
  }
  const tired = new Set(notRecovered(ctx));
  const off = (m: Muscle): 'i dag' | 'trött' | null => (trainedToday.has(m) ? 'i dag' : tired.has(m) ? 'trött' : null);
  return { goal, week, off, muscles: EXTRA_MUSCLES.map((m) => ({ m, done: week[m], off: off(m) })) };
}

export function extraExercises(ctx: ModuleCtx, today: ExerciseResult[], minutes: number, focus?: Muscle, superset = false): Extra {
  const { goal, week, off: offWhy } = muscleWeek(ctx, today);
  const off = (m: Muscle) => offWhy(m) !== null;
  let behind = EXTRA_MUSCLES.filter((m) => !off(m) && week[m] < goal)
    .sort((a, b) => (goal - week[b]) * (PICK_WEIGHT[b] ?? 0.3) - (goal - week[a]) * (PICK_WEIGHT[a] ?? 0.3));
  // A chosen focus goes first (also when it is on target); in a superset its opposite muscle comes next.
  const lead = focus ?? behind[0];
  if (lead) behind = [lead, ...behind.filter((m) => m !== lead)];
  const anta = lead ? ANTAGONIST[lead] : undefined;
  if (superset && anta && !off(anta)) behind = [lead!, anta, ...behind.filter((m) => m !== lead && m !== anta)];
  const eq = equipmentAt(ctx.profile, ctx.checkin.place);
  const pool = [...new Set(PROGRAMS.filter((p) => p.id !== 'hip_rehab').flatMap((p) => p.sessions.flatMap((s) => s.slots.map((x) => x.ex))))]
    .map((id) => EX[id]).filter((ex): ex is Exercise => !!ex && canDo(ex, eq) && ex.group !== 'Höftrehab' && ex.group !== 'Mage' && ex.unit !== 'sek');
  const doneIds = new Set(today.map((r) => r.id));
  const count = minutes >= 20 ? 2 : 1;
  const items: StrengthItem[] = [];
  const why: string[] = [];
  const used = new Set<Muscle>();
  for (const m of behind) {
    if (items.length >= count) break;
    if (used.has(m)) continue;
    // An exercise for this muscle that loads nothing trained today or still tired; done before first, then
    // the simplest (fewest main muscles – at the end of a session an isolation exercise costs the least).
    const options = pool.filter((ex) => ex.primary[0] === m && !doneIds.has(ex.id) && !ex.primary.some((x) => off(x) && x !== focus) && !(items[0] && superset && ex.primary.some((x) => EX[items[0].id].primary.includes(x))))
      .sort((a, b) => history(ctx.logs, b.id).length - history(ctx.logs, a.id).length || a.primary.length - b.primary.length);
    const ex = options[0];
    if (!ex) continue;
    const t = target(ex, ctx.logs);
    const item = toItem(t, { ex: ex.id, sets: 3 }, history(ctx.logs, ex.id)[0]);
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
export function supersetMinutes(items: StrengthItem[], positions: number[], pairs: [number, number][]): { before: number; after: number } {
  const set = (i: StrengthItem) => (i.unit === 'sek' ? i.reps[0] : 40);
  const single = (i: StrengthItem) => i.sets * (set(i) + i.restSec);
  const before = positions.reduce((a, p) => a + single(items[p]), 0);
  const paired = new Set(pairs.flat());
  const after = pairs.reduce((a, [x, y]) => {
    const A = items[x], B = items[y];
    const rest = Math.max(A.restMin ?? A.restSec, B.restMin ?? B.restSec);
    return a + Math.max(A.sets, B.sets) * (set(A) + set(B) + 15 + rest);
  }, 0) + positions.filter((p) => !paired.has(p)).reduce((a, p) => a + single(items[p]), 0);
  return { before: Math.round(before / 60), after: Math.round(after / 60) };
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
  const soreAt = (t: Date) => {
    const c = { ...ctx, now: t };
    const tired = new Set(notRecovered(c));
    const { tpl } = nextTemplate(c, program);
    const hit = new Map<Muscle, number>();
    for (const sl of tpl.slots) for (const m of EX[sl.ex]?.primary ?? []) if (tired.has(m)) hit.set(m, (hit.get(m) ?? 0) + (PICK_WEIGHT[m] ?? 0.3) * sl.sets);
    const total = [...hit.values()].reduce((a, b) => a + b, 0);
    return { total, title: tpl.title, muscles: [...hit.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m) };
  };
  const first = trainingTime(ctx, ctx.now);
  const now = soreAt(first);
  if (now.total <= 3) return null;
  for (let d = 1; d <= 4; d++) {
    const t = new Date(ctx.now.getFullYear(), ctx.now.getMonth(), ctx.now.getDate() + d, h);
    if (soreAt(t).total <= 3) return { until: new Date(t.getFullYear(), t.getMonth(), t.getDate()), title: now.title, muscles: now.muscles };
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

/** An isolation exercise for a muscle: one of yours for it first, else one from the programmes you can do here. */
function isolationFor(m: Muscle, eq: Set<Need>, bank: Map<string, string[]>, logs: SessionLog[], skip: Set<string>): Exercise | null {
  const mine = [...bank.entries()].filter(([r]) => r.split(':')[1].startsWith('i') && r.split(':')[0].split('+')[0] === m).flatMap(([, ids]) => ids).find((id) => !skip.has(id) && EX[id].unit !== 'sek');
  if (mine) return EX[mine];
  const pool = [...new Set(PROGRAMS.filter((p) => p.id !== 'hip_rehab').flatMap((p) => p.sessions.flatMap((x) => x.slots.map((y) => y.ex))))]
    .map((id) => EX[id]).filter((ex): ex is Exercise => !!ex && !ex.compound && ex.primary[0] === m && canDo(ex, eq) && ex.unit !== 'sek' && !skip.has(ex.id));
  return pool.sort((a, b) => history(logs, b.id).length - history(logs, a.id).length || a.primary.length - b.primary.length)[0] ?? null;
}

/**
 * A balanced week in Rolling: the sessions are fixed templates, so some muscles get far more than the
 * weekly target (glutes from every squat and lunge) and small ones far less (side and rear delts, calves).
 * An isolation exercise whose muscles already reach the target over the last 7 days – this session
 * included – is swapped for one that trains a muscle under it: same sets, same time. Weekly sets per
 * muscle drive growth (Schoenfeld 2017 [2]); sets past the target add little.
 */
function rebalance(ctx: ModuleCtx, items: StrengthItem[], eq: Set<Need>, bank: Map<string, string[]>): string[] {
  const goal = weeklyTarget(ctx.profile.goals.gym, gymDaysOf(ctx.profile));
  const recent = volume(ctx.logs.filter((l) => new Date(l.startedAt) < ctx.now), new Date(ctx.now.getTime() - 6 * 864e5));
  const tired = new Set(notRecovered(ctx));
  const sess = (m: Muscle) => items.reduce((a, i) => a + (EX[i.id]?.primary.includes(m) ? i.sets : EX[i.id]?.secondary.includes(m) ? i.sets * 0.5 : 0), 0);
  const notes: string[] = [];
  for (let k = items.length - 1; k >= 0; k--) {
    const d = items[k], ex = EX[d.id];
    if (!ex || ex.compound || d.unit === 'sek' || ex.primary.includes('abs')) continue;
    if (!ex.primary.every((m) => recent[m] + sess(m) - d.sets >= goal)) continue;
    const inSession = new Set(items.flatMap((i) => EX[i.id]?.primary ?? []));
    const want = REBALANCE.filter((m) => !tired.has(m) && !inSession.has(m) && recent[m] + sess(m) < goal - 2)
      .sort((a, b) => (goal - recent[b] - sess(b)) * (PICK_WEIGHT[b] ?? 0.3) - (goal - recent[a] - sess(a)) * (PICK_WEIGHT[a] ?? 0.3));
    for (const m of want) {
      const n = isolationFor(m, eq, bank, ctx.logs, new Set(items.map((i) => i.id)));
      if (!n) continue;
      notes.push(`${n.name} i stället för ${d.name.toLowerCase()}: ${MUSCLE_NAME[ex.primary[0]].toLowerCase()} har redan ${fmtKg(recent[ex.primary[0]] + sess(ex.primary[0]) - d.sets)} set senaste veckan, ${MUSCLE_NAME[m].toLowerCase()} ${fmtKg(recent[m] + sess(m))} av ${goal}.`);
      items[k] = toItem(target(n, ctx.logs), { ex: n.id, sets: d.sets }, history(ctx.logs, n.id)[0]);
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
function finishers(ctx: ModuleCtx, items: StrengthItem[], eq: Set<Need>, bank: Map<string, string[]>, fits: () => boolean): string[] {
  const goal = weeklyTarget(ctx.profile.goals.gym, gymDaysOf(ctx.profile));
  const recent = volume(ctx.logs.filter((l) => new Date(l.startedAt) < ctx.now), new Date(ctx.now.getTime() - 6 * 864e5));
  const tired = new Set(notRecovered(ctx));
  const sess = (m: Muscle) => items.reduce((a, i) => a + (EX[i.id]?.primary.includes(m) ? i.sets : EX[i.id]?.secondary.includes(m) ? i.sets * 0.5 : 0), 0);
  const inSession = new Set(items.flatMap((i) => EX[i.id]?.primary ?? []));
  const want = FINISH.filter((m) => !tired.has(m) && !inSession.has(m) && goal - recent[m] - sess(m) >= 3)
    .sort((a, b) => (goal - recent[b] - sess(b)) * (PICK_WEIGHT[b] ?? 0.3) - (goal - recent[a] - sess(a)) * (PICK_WEIGHT[a] ?? 0.3));
  const added: string[] = [];
  for (const m of want) {
    if (added.length >= 2) break;
    const n = isolationFor(m, eq, bank, ctx.logs, new Set(items.map((i) => i.id)));
    if (!n || n.primary.some((x) => inSession.has(x))) continue;
    const it = toItem(target(n, ctx.logs), { ex: n.id, sets: Math.min(3, Math.floor(goal - recent[m] - sess(m))) }, history(ctx.logs, n.id)[0]);
    it.note = [`Avslutning: ${MUSCLE_NAME[m].toLowerCase()} har ${fmtKg(recent[m] + sess(m))} av ${goal} set senaste veckan.`, it.note].filter(Boolean).join(' ');
    items.push(it);
    while (!fits() && it.sets > 2) it.sets--;
    if (!fits()) { items.pop(); break; }
    const sets = it.sets;
    n.primary.forEach((x) => inSession.add(x));
    added.push(`${n.name} (${sets} set)`);
  }
  return added.length ? [`Avslutning för det som ligger efter i veckan: ${added.join(' och ')}. Tiden räcker, och de musklerna får minst av passens basövningar.`] : [];
}
