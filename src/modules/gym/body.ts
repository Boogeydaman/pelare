// Krav 9 and 7b: the weekly check-in's numbers (body weight, protein, sleep), the key figures (estimated max
// per core lift, weight change per month), the diet message and the signals that suggest a deload.
import type { Profile, TestResult, WeeklyCheck } from '../../core/types';
import type { ModuleCtx } from '../types';
import { weekKey } from '../common';
import { DELOAD, GAIN_PER_MONTH, PROTEIN_G_PER_KG } from './config';
import { EX } from './exercises';
import { abcMode, coreBlock, estMax, history, plateauAt, programOf, target } from './planner';

const DAY = 864e5;
export const WEIGHT = 'bodyweight';
/** The standing broad jump, cm (best of three) – the explosive start's test. */
export const JUMP = 'broad_jump';
/** Your broad jumps, oldest first. */
export const jumpSeries = (tests: TestResult[]) => tests.filter((x) => x.testId === JUMP).sort((a, b) => a.date.localeCompare(b.date));

/** The mean of your weigh-ins over the 7 days up to `at` (daily weighing evens out water and food). */
export function weightMean(tests: TestResult[], at: Date): number | null {
  const t = at.getTime();
  const w = tests.filter((x) => x.testId === WEIGHT && new Date(x.date).getTime() <= t && new Date(x.date).getTime() > t - 7 * DAY).map((x) => x.value);
  return w.length ? w.reduce((a, b) => a + b, 0) / w.length : null;
}
/** The latest weight, for grams of protein. */
export const lastWeight = (tests: TestResult[]) => [...tests].filter((x) => x.testId === WEIGHT).sort((a, b) => b.date.localeCompare(a.date))[0]?.value ?? null;
/** Grams of protein a day for 1.6 g per kg body weight, rounded to 5 g. */
export const proteinGrams = (kg: number) => Math.round((kg * PROTEIN_G_PER_KG) / 5) * 5;

/** Weight change in % per month, from the 7-day means now and four weeks ago. Null without both. */
export function weightPerMonth(tests: TestResult[], now: Date): number | null {
  const a = weightMean(tests, now), b = weightMean(tests, new Date(now.getTime() - 28 * DAY));
  if (a === null || b === null) return null;
  return ((a - b) / b) * 100 * (30 / 28);
}

/** The compound lifts that measure progress: your core list's, else the compound lifts of the last six weeks. */
export function keyLifts(ctx: ModuleCtx): string[] {
  if (abcMode(ctx.profile)) return [...new Set(Object.values(coreBlock(ctx.profile).days).flat().map((s) => s.ex))].filter((id) => EX[id]?.compound && EX[id].step > 0);
  const from = ctx.now.getTime() - 42 * DAY;
  const ids = new Set<string>();
  for (const l of ctx.logs) if (l.module === 'gym' && l.data?.kind === 'strength' && new Date(l.startedAt).getTime() >= from) for (const e of l.data.exercises) if (EX[e.id]?.compound && EX[e.id].step > 0) ids.add(e.id);
  return [...ids];
}

/** Krav 9: estimated max per session, as the median of three sessions – the trend, not one day's form. */
export function maxTrend(ctx: ModuleCtx, id: string): number[] {
  const h = history(ctx.logs, id).reverse().map((x) => estMax(x.result)).filter((v) => v > 0);
  return h.map((_, k) => { const w = h.slice(Math.max(0, k - 2), k + 1).sort((a, b) => a - b); return w[Math.floor(w.length / 2)]; });
}

/** Share of the key lifts on a plateau (no more than 1 % in three sessions in a row). */
export function plateauShare(ctx: ModuleCtx): number {
  const ids = keyLifts(ctx).filter((id) => history(ctx.logs, id).length >= 4);
  return ids.length ? ids.filter((id) => plateauAt(history(ctx.logs, id))).length / ids.length : 0;
}

/**
 * Krav 9: when the weight has stood still for four weeks and half the compound lifts are on a plateau, the
 * likely limit is food – building muscle goes best on a small surplus (+0.5–1 % body weight a month).
 * No calorie counting: one change, and the weight shows whether it worked.
 */
export function dietMessage(ctx: ModuleCtx): string | null {
  if (ctx.profile.goals.gym !== 'muscle') return null;
  const now = weightMean(ctx.tests, ctx.now), before = weightMean(ctx.tests, new Date(ctx.now.getTime() - 28 * DAY));
  if (now === null || before === null || Math.abs(now - before) / before > 0.005) return null;
  if (plateauShare(ctx) < 0.5) return null;
  const add = Math.round(now * 0.005 * 10) / 10;
  return `Vikten har stått still i fyra veckor och hälften av basövningarna står still. Musklerna behöver byggmaterial: ät lite mer – till exempel ett extra mellanmål om dagen – så att vikten går upp ungefär ${GAIN_PER_MONTH[0]}–${GAIN_PER_MONTH[1]} % i månaden (${String(add).replace('.', ',')}–${String(add * 2).replace('.', ',')} kg för dig). Inget kalorieräknande – vågen visar om det räcker.`;
}

/** This week's check-in, done or skipped. */
export const weeklyDone = (weekly: WeeklyCheck[] | undefined, now: Date) => (weekly ?? []).some((w) => w.week === weekKey(now));

// ---------------------------------------------------------------- Krav 7b: deload on signals

export interface DeloadSignal { why: string }
/**
 * A deload is suggested – never forced – when the body says so: 30 % of the key lifts have had fewer reps two
 * sessions in a row, you felt tired three gym sessions in a row, slept badly three weeks in a row, or twelve
 * weeks have passed since the last one (the reserve). Declined: not again for a week.
 */
export function deloadSignal(ctx: ModuleCtx): DeloadSignal | null {
  const p = ctx.profile;
  const id = programOf(p).id;
  if (id === 'hip_rehab' || !p.enrollments.gym) return null;
  const d = p.deload ?? {};
  if (d.declined && ctx.now.getTime() - new Date(d.declined).getTime() < DELOAD.declineDays * DAY) return null;
  if (d.last && ctx.now.getTime() - new Date(d.last).getTime() < 21 * DAY) return null; // never two close together
  const lifts = keyLifts(ctx).filter((x) => history(ctx.logs, x).length >= 3);
  if (lifts.length >= 3) {
    const dropped = lifts.filter((x) => target(EX[x], ctx.logs, undefined, undefined, { own: id === 'rolling', profile: p, place: ctx.checkin.place }).dropped).length;
    if (dropped / lifts.length >= DELOAD.dropShare) return { why: `${dropped} av ${lifts.length} basövningar har gått bakåt två pass i rad.` };
  }
  const gym = ctx.logs.filter((l) => l.module === 'gym' && l.data?.kind === 'strength' && !l.type.startsWith('core')).slice(0, DELOAD.tiredSessions);
  if (gym.length === DELOAD.tiredSessions && gym.every((l) => l.form === 'trott')) return { why: `Du har känt dig trött de ${DELOAD.tiredSessions} senaste gympassen.` };
  const w = (ctx.weekly ?? []).filter((x) => !x.skipped && x.sleep).slice(0, DELOAD.badSleepWeeks);
  if (w.length === DELOAD.badSleepWeeks && w.every((x) => x.sleep === 'dålig')) return { why: `Du har sovit dåligt ${DELOAD.badSleepWeeks} veckor i rad.` };
  const since = Math.max(new Date(p.enrollments.gym.startedAt).getTime(), d.last ? new Date(d.last).getTime() : 0);
  if (ctx.now.getTime() - since >= DELOAD.maxWeeks * 7 * DAY) return { why: `Det har gått ${DELOAD.maxWeeks} veckor utan en lättare vecka.` };
  return null;
}
/** Take the deload this week, or decline it (asked again in a week at the earliest). */
export const acceptDeload = (p: Profile, now: Date): Profile => ({ ...p, deload: { ...p.deload, last: now.toISOString(), declined: undefined } });
export const declineDeload = (p: Profile, now: Date): Profile => ({ ...p, deload: { ...p.deload, declined: now.toISOString() } });
