// Running planner. Rules (docs/SPEC.md section 6): running.distribution 80/20 [17], running.intervals [18],
// running.spike_guard [19] (hard), walk-run progression (H), strength support [20].
import { weekStart } from '../../core/format';
import type { CheckIn, PlannedSession, Profile, RunSegment, SessionLog } from '../../core/types';
import { RUN, RUN_LOAD, RUN_WALK } from './config';
import { painState } from './pain';
import { sprintAhead, sprintOn, stepText, withSprint } from './sprint';
import { fiveKPace } from './pace';
import { plannedLongs, programProgress, raceFit, raceMinutes } from './race';
import type { ModuleCtx } from '../types';
import { MUSCLE_GOAL_RUNS, mainGoal, isDistanceProgram, isMinWeek, pausedWeeks, rehabPhase, runProgramId, weeksSinceSurgery } from '../common';

const DAY = 864e5;

/**
 * Walk-run stages: run minutes, walk minutes, repetitions. One step per session that did not feel heavy,
 * three sessions a week with a rest day between → about seven weeks to 30 minutes without a break.
 * Built from the 6-week Joggingguide [35] and NHS Couch to 5K (9 weeks) [34], with smaller steps at the end:
 * total running time grows gradually (novices: well under 30 % per two weeks [33]) and the longest continuous
 * run never jumps far past the last one [19].
 */
export const STAGES = [
  { run: 1, walk: 2, reps: 8 }, { run: 1.5, walk: 2, reps: 6 }, { run: 2, walk: 2, reps: 5 }, { run: 2, walk: 1.5, reps: 6 },
  { run: 3, walk: 2, reps: 4 }, { run: 3, walk: 1.5, reps: 5 }, { run: 4, walk: 2, reps: 4 }, { run: 5, walk: 2, reps: 3 },
  { run: 5, walk: 1.5, reps: 4 }, { run: 6, walk: 1.5, reps: 3 }, { run: 8, walk: 2, reps: 3 }, { run: 10, walk: 2, reps: 2 },
  { run: 12, walk: 2, reps: 2 }, { run: 15, walk: 2, reps: 2 }, { run: 18, walk: 0, reps: 1 }, { run: 20, walk: 0, reps: 1 },
  { run: 22, walk: 0, reps: 1 }, { run: 25, walk: 0, reps: 1 }, { run: 28, walk: 0, reps: 1 }, { run: 30, walk: 0, reps: 1 },
];
const minText = (m: number) => (Number.isInteger(m) ? String(m) : String(m).replace('.', ','));

export const runs = (logs: SessionLog[]) => logs.filter((l) => l.module === 'run');
export const km = (l: SessionLog) => (l.data?.kind === 'run' ? l.data.distanceKm ?? 0 : 0);

/**
 * Krav 1: running minutes (walking counts 0; warm-up jog, jog rest and cool-down count) and the longest
 * continuous easy running in a list of segments – what a session holds, or the part of it that was done.
 */
export function segStats(segs: RunSegment[]): { runMin: number; longestRun: number; hardMin: number } {
  let run = 0, longest = 0, cur = 0, hard = 0;
  for (const s of segs) {
    const m = s.seconds / 60;
    if (s.effort !== 'gå') run += m;
    if (s.effort === 'hårt') hard += m;
    if (s.effort === 'lugnt') { cur += m; longest = Math.max(longest, cur); } else cur = 0;
  }
  return { runMin: Math.round(run), longestRun: Math.round(longest), hardMin: Math.round(hard) };
}

/**
 * Krav 6: hard running minutes in a session – the hard segments (interval reps, tempo), and all of a test or
 * race. Warm-up, jog rest and cool-down are easy; walking does not count. Logs without segments: an estimate.
 */
export function hardMin(l: SessionLog): number {
  const rm = runMin(l);
  if (!rm) return 0;
  if (l.type === 'test') return rm;
  const d = l.data?.kind === 'run' ? l.data : undefined;
  if (d?.hardMin !== undefined) return Math.min(rm, d.hardMin);
  const est: Record<string, number> = { intervals: 16, tempo: 15, strides: 2 };
  return Math.min(rm, Math.max(0, est[l.type] ?? 0, l.type === 'tempo' ? rm - 15 : 0));
}

/** Running krav 7: is the programme week's long run hard (load at the default effort 300 or more)? */
export function longIsHard(id: DistanceId, index: number, logs: SessionLog[]): boolean {
  const l = plannedLongs(id, logs)[index];
  return l === 'test' || l * RUN_LOAD.effort.long >= RUN_LOAD.hardLoad;
}

/** Krav 6: the effort of a session, 1–10 – your answer, otherwise the default for its type. */
export const effortOf = (l: SessionLog): number => {
  const e = effortAnswer(l);
  // An easy run with sprints is an easy run: a few seconds near top speed never make it a hard session, so it
  // never takes a gym day.
  return l.data?.kind === 'run' && l.data.sprint ? Math.min(RUN_LOAD.hardEffort - 1, e) : e;
};
const effortAnswer = (l: SessionLog): number => l.effort ?? (l.module === 'gym' ? RUN_LOAD.gym : RUN_LOAD.effort[l.type] ?? 3);

/** Krav 6: load = effort × minutes (running minutes for runs, the whole session for gym). */
export const sessionLoad = (l: SessionLog): number => effortOf(l) * (l.module === 'run' ? runMin(l) : l.minutes);

/** Krav 6: a run is hard at effort 6+ or load 300+ (a long run of 60 min at effort 4 is easy, 80 min hard). */
export const runIsHard = (l: SessionLog): boolean => runMin(l) > 0 && (effortOf(l) >= RUN_LOAD.hardEffort || sessionLoad(l) >= RUN_LOAD.hardLoad);

/** Walking in and out of the app's sessions, for runs saved before running minutes were stored. */
const LEGACY_WALK: Record<string, number> = { easy: 5, long: 5, strides: 8, test: 5 };
const NOT_RUNNING = ['walk', 'bike'];
const fromWatch = (l: SessionLog) => l.data?.kind !== 'run' || l.data.segmentsDone === undefined;

/** Krav 1: running minutes in a logged session. Logged afterwards (from a watch) = all of it. */
export function runMin(l: SessionLog): number {
  if (l.module !== 'run' || NOT_RUNNING.includes(l.type)) return 0;
  const d = l.data?.kind === 'run' ? l.data : undefined;
  if (d?.runMin !== undefined) return d.runMin;
  if (fromWatch(l)) return l.minutes;
  return l.type === 'walkrun' ? Math.round(l.minutes * 0.5) : Math.max(0, l.minutes - (LEGACY_WALK[l.type] ?? 0));
}

/** Krav 1: the longest continuous easy running in a logged session; jog rest in intervals does not count. */
export function longestRun(l: SessionLog): number {
  if (l.module !== 'run' || NOT_RUNNING.includes(l.type)) return 0;
  const d = l.data?.kind === 'run' ? l.data : undefined;
  if (d?.longestRun !== undefined) return d.longestRun;
  const easyType = ['easy', 'long'].includes(l.type);
  if (fromWatch(l)) return easyType ? l.minutes : Math.min(l.minutes, 10);
  if (easyType) return Math.max(0, l.minutes - 5);
  return l.type === 'strides' ? 20 : l.type === 'walkrun' ? Math.round(l.minutes * 0.3) : 10;
}

/**
 * Walk-run stage (krav 8): one step up per walk-run session that went fine – not heavy, effort at most 6,
 * pain at most 3 and not worse the morning after – but at most 3 steps per 7 days, and no step for a session
 * the day after another run: breathing adapts faster than tendons and bone. After two weeks off one step
 * back; after 30 days, back to a step within the spike guard (krav 1). 'done' after the last stage.
 */
export function stage(profile: Profile, logs: SessionLog[], checkins: CheckIn[] = []): number | 'done' {
  if (runProgramId(profile) !== 'start') return 'done';
  const started = new Date(profile.enrollments.run?.startedAt ?? 0);
  const all = runs(logs).filter((l) => !NOT_RUNNING.includes(l.type)).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const steps: number[] = [];
  let st = 0, prev = 0;
  for (const l of all) {
    const t = new Date(l.startedAt).getTime();
    const gap = prev ? t - prev : 0;
    const dayAfterRun = prev && new Date(prev).toDateString() === new Date(t - DAY).toDateString();
    prev = t;
    if (l.type !== 'walkrun' || t < started.getTime()) continue;
    if (gap >= RUN.spikeDays * DAY) st = stageWithin(st - 1, Math.min(RUN.restart.max, Math.max(RUN.restart.min, STAGES[Math.max(0, st - 1)].run * RUN.restart.share)));
    else if (gap >= RUN_WALK.backDays * DAY) st = Math.max(0, st - 1);
    const day = l.startedAt.slice(0, 10);
    const next = new Date(t + DAY).toISOString().slice(0, 10);
    const worse = checkins.some((c) => (c.date === next || c.date === day) && (c.painTrend === 'lika' || c.painTrend === 'varre'));
    // A step trimmed by the spike guard (fewer running minutes than the step holds) does not count as done.
    const full = l.data?.kind !== 'run' || l.data.runMin === undefined || l.data.runMin >= stageMin(Math.min(st, STAGES.length - 1)) - 0.5;
    const ok = full && l.feel !== 3 && (l.effort ?? 0) <= RUN_WALK.maxEffort && (l.pain ?? 0) <= RUN_WALK.maxPain && !worse && !dayAfterRun
      && steps.filter((x) => t - x < 7 * DAY).length < RUN_WALK.stepsPerWeek;
    if (ok) { st++; steps.push(t); }
    if (st >= STAGES.length) return 'done';
  }
  return st;
}

/** The highest stage at or below `st` whose longest continuous running fits `maxMin`. */
function stageWithin(st: number, maxMin: number): number {
  let k = Math.max(0, Math.min(st, STAGES.length - 1));
  while (k > 0 && STAGES[k].run > maxMin) k--;
  return k;
}

/** Krav 8: walk-run never two days in a row – yesterday's run means a rest day today. */
export function walkRunRestDay(ctx: ModuleCtx): boolean {
  const y = new Date(ctx.now.getTime() - DAY).toDateString();
  return runs(ctx.logs).some((l) => !NOT_RUNNING.includes(l.type) && new Date(l.startedAt).toDateString() === y);
}

/**
 * maxMin: the most running minutes any session may hold. longestMin: the most running minutes in one session
 * in 30 days. longestEasy: the longest continuous easy running in 30 days – what the long run grows from.
 * restart: back after 30+ days without running.
 */
export interface Guard { maxMin: number; longestMin: number; longestEasy: number; maxKm?: number; assumed: boolean; restart?: boolean }

const running = (logs: SessionLog[]) => runs(logs).filter((l) => runMin(l) > 0);

/**
 * running.spike_guard (krav 1): no session more than 10 % more running minutes than the most in one session in
 * the last 30 days [19]. Walking counts 0. Back after 30+ days: half the last known longest run (15–30 min).
 * The programme's default only for someone who has never logged a run.
 */
export function guard(profile: Profile, logs: SessionLog[], now: Date): Guard {
  const all = running(logs);
  const recent = all.filter((l) => now.getTime() - new Date(l.startedAt).getTime() <= RUN.spikeDays * DAY);
  if (!recent.length) {
    if (all.length) {
      const last = Math.max(...all.map((l) => new Date(l.startedAt).getTime()));
      const known = Math.max(...all.filter((l) => last - new Date(l.startedAt).getTime() <= RUN.spikeDays * DAY).map(longestRun));
      const first = Math.round(Math.min(RUN.restart.max, Math.max(RUN.restart.min, known * RUN.restart.share)));
      return { maxMin: first, longestMin: first, longestEasy: first, assumed: false, restart: true };
    }
    const id = runProgramId(profile);
    const assumed = id === 'start' ? 20 : id === '5k' ? 25 : id in DISTANCE ? (DISTANCE[id as DistanceId].weeks[0].long as number) - 5 : 40;
    return { maxMin: Math.round(assumed * RUN.spike), longestMin: assumed, longestEasy: assumed, assumed: true };
  }
  const longestMin = Math.max(...recent.map(runMin));
  const longestEasy = Math.max(...recent.map(longestRun));
  const longestKm = Math.max(0, ...recent.map(km));
  return { maxMin: Math.floor(longestMin * RUN.spike), longestMin, longestEasy, maxKm: longestKm ? Math.round(longestKm * 11) / 10 : undefined, assumed: false };
}

/**
 * Krav 2: the running level – the planned long run in running minutes. It grows from your longest easy
 * run and does not shrink by itself: only a break of 10+ days, illness, pain or you lowering it
 * (profile.runDrops) lowers it, 20 % each time. Easy runs are 70 % of it.
 */
export function runLevel(profile: Profile, logs: SessionLog[], now: Date): number | null {
  // Krav 1: the race is a planned exception – it does not raise the level.
  const all = running(logs).filter((l) => longestRun(l) > 0 && l.type !== 'test').sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  if (!all.length) return null;
  // Drop events: the run after a break of 10+ days (or now, if the break is still going on), and runDrops.
  const events: number[] = (profile.runDrops ?? []).map((d) => new Date(d).getTime());
  for (let i = 1; i <= all.length; i++) {
    const prev = new Date(all[i - 1].startedAt).getTime();
    const next = i < all.length ? new Date(all[i].startedAt).getTime() : now.getTime();
    if (next - prev >= RUN.breakDays * DAY) events.push(next);
  }
  const base = Math.max(...all.map((l) => {
    const t = new Date(l.startedAt).getTime();
    return longestRun(l) * Math.pow(RUN.drop, events.filter((e) => e > t).length);
  }));
  return Math.floor(base * RUN.spike);
}

/** Krav 2: the easy run – 70 % of the level, at least 20 minutes, never over the spike guard. */
export function easyMinutes(ctx: ModuleCtx, g: Guard): number {
  const lv = runLevel(ctx.profile, ctx.logs, ctx.now) ?? g.longestEasy;
  return Math.round(Math.max(RUN.easyMin, lv * RUN.easyShare));
}

/** Krav 6: share of easy running minutes over the last 4 weeks (80/20 target), counted on time – not per session. */
export function easyShare(logs: SessionLog[], now: Date): number | null {
  const recent = runs(logs).filter((l) => now.getTime() - new Date(l.startedAt).getTime() <= 28 * DAY);
  const total = recent.reduce((a, l) => a + runMin(l), 0);
  if (!total) return null;
  return 1 - recent.reduce((a, l) => a + hardMin(l), 0) / total;
}

const seg = (label: string, min: number, effort: RunSegment['effort']): RunSegment => ({ label, seconds: Math.round(min * 60), effort });
const total = (s: RunSegment[]) => Math.round(s.reduce((a, x) => a + x.seconds, 0) / 60);

const plan = (type: string, title: string, segments: RunSegment[], summary: string, reasons: string[], effort: PlannedSession['effort'] = 'lugnt'): PlannedSession => ({
  id: `run:${type}`, module: 'run', type, title, effort, summary, minutes: total(segments),
  reasons: reasons.map((text) => ({ text })), content: { kind: 'run', segments },
});

export function walkRun(st: number): PlannedSession {
  const s = STAGES[st];
  const segs = [seg('Rask promenad', 5, 'gå'),
    ...Array.from({ length: s.reps }, (_, i) => [seg(s.reps > 1 ? `Spring ${i + 1} av ${s.reps}` : 'Spring utan paus', s.run, 'lugnt'), ...(s.walk && i < s.reps - 1 ? [seg('Gå', s.walk, 'gå')] : [])]).flat(),
    seg('Gå ner i varv', 3, 'gå')];
  return plan('walkrun', 'Gå-spring', segs, s.reps > 1 ? `${s.reps} × ${minText(s.run)} min löpning` : `${s.run} min utan paus`, [
    `Steg ${st + 1} av ${STAGES.length}. Nästa steg låses upp när passet känns lätt eller lagom – kändes det tungt kör du samma steg igen.`,
    'Jogga så lugnt att du kan prata. Gångpauserna är en del av passet, inte ett misslyckande.',
    'Tre pass i veckan med en vilodag emellan, så hinner kroppen anpassa sig [34].',
  ]);
}

/**
 * The long run's ceiling outside a programme week: 40 min in Snabbare 5 km, 30 after Dina första 5 km, and after
 * a finished distance programme its longest planned long run – the form is kept until you choose the next step, it does not keep
 * growing by itself.
 */
export function longCap(profile: Profile, logs: SessionLog[]): number {
  const id = runProgramId(profile);
  if (id === '5k') return RUN.long5k;
  if (id === 'start') return STAGES[STAGES.length - 1].run;
  if (id in DISTANCE) return Math.max(...plannedLongs(id as DistanceId, logs).filter((x): x is number => typeof x === 'number'));
  return Infinity;
}

/** Running minutes in a walk-run stage. */
const stageMin = (st: number) => STAGES[st].run * STAGES[st].reps;

/**
 * Krav 1 and 8: walk-run within the spike guard. A step that holds more running minutes than the guard allows
 * keeps its pattern, but the last running bouts get shorter (and their walks go) – so the volume grows at most
 * 10 % a session while the steps follow krav 8. The step counts as done only when it was done in full.
 */
export function fitWalk(s: PlannedSession, g: Guard): PlannedSession {
  if (s.content.kind !== 'run' || g.assumed || g.restart) return s;
  // In seconds: 10 % of 8 minutes is 48 seconds, so that a small step can grow too.
  const exact = (segs: RunSegment[]) => segs.reduce((a, x) => a + (x.effort === 'gå' ? 0 : x.seconds / 60), 0);
  let over = exact(s.content.segments) - g.longestMin * RUN.spike;
  if (over <= 0) return s;
  const segs = [...s.content.segments];
  for (let k = segs.length - 1; k >= 0 && over > 0; k--) {
    if (segs[k].effort !== 'lugnt') continue;
    const m = segs[k].seconds / 60;
    const cut = Math.min(over, m - 1);
    if (over >= m && segs.filter((x) => x.effort === 'lugnt').length > 1) {
      // Drop the whole bout and the walk before it.
      over -= m; segs.splice(k, 1); if (segs[k - 1]?.effort === 'gå' && k - 1 > 0) segs.splice(k - 1, 1);
      continue;
    }
    segs[k] = { ...segs[k], seconds: Math.round((m - cut) * 60) }; over -= cut;
  }
  const fitted = segStats(segs).runMin;
  return { ...s, minutes: total(segs), content: { kind: 'run', segments: segs },
    summary: `${s.summary} – ${fitted} min löpning i dag`,
    reasons: [{ text: `Skadevakten: ${fitted} minuters löpning i dag, högst 10 % mer än ditt längsta pass senaste 30 dagarna. Steget räknas som klart när du har gjort hela.` }, ...s.reasons] };
}

export function easy(minutes: number, g: Guard): PlannedSession {
  const m = Math.max(15, Math.min(minutes, g.maxMin));
  return plan('easy', 'Lugn runda', [seg('Gå igång', 3, 'gå'), seg('Lugn löpning', m, 'lugnt'), seg('Gå ner i varv', 2, 'gå')], `${m} min i pratbart tempo`, [
    'Ungefär 80 % av löptiden ska vara pratbar – det bygger grunden utan att slita [17].',
    g.assumed ? `Högst ${g.maxMin} min löpning tills appen har sett dina egna pass.` : g.restart ? `Mer än 30 dagar sedan du sprang: ${g.maxMin} min först, sedan växer det 10 % per pass [19].`
      : `Högst ${g.maxMin} min löpning: aldrig mer än 10 % mer än i ditt längsta pass senaste 30 dagarna (${g.longestMin} min, gång räknas inte) [19].`,
  ]);
}

/**
 * The week's long run (krav 1 and 2): the level – 10 % more than your longest continuous easy run – within the
 * spike guard, so it grows a little every week; an interval session or a test never drives it up. It waits
 * only when today's time is too short for it to be longer than your longest easy run. `level` in running minutes.
 */
export function long(g: Guard, timeMin: number, cap = Infinity, level = Math.floor(g.longestEasy * RUN.spike)): PlannedSession | null {
  if (g.assumed) return null;
  const want = Math.min(level, cap);
  const m = Math.min(want, g.maxMin, timeMin - 5);
  // Too short to help only when today's time (or the guard) is what cuts it. A level lowered by a break is a
  // real long run again, just shorter – otherwise the long run stayed away for a month after every break.
  if (m < 15 || (m <= g.longestEasy && m < want)) return null;
  const why = timeMin - 5 < Math.min(want, g.maxMin) ? `Du har ${timeMin} min i dag. Med mer tid blir långpasset ${Math.min(want, g.maxMin)} min löpning – det är så det växer.`
    : m >= cap ? `${cap} min löpning räcker gott för 5 km – längre än så behövs inte, och passet förblir lugnt.`
    : m < want ? `Skadevakten stoppar vid ${g.maxMin} min: aldrig mer än 10 % mer löpning än i ditt längsta pass senaste 30 dagarna [19].`
    : m <= g.longestEasy ? 'Lite kortare än ditt längsta pass: nivån sänktes efter uppehållet, och härifrån växer långpasset igen.'
    : `Ungefär 10 % längre än din längsta lugna löpning (${g.longestEasy} min) – så växer det lite varje vecka utan att slita [19].`;
  return plan('long', 'Långpass', [seg('Gå igång', 3, 'gå'), seg('Långpass, lugnt', m, 'lugnt'), seg('Gå ner i varv', 2, 'gå')], `${m} min lugnt`, [
    'Veckans längsta pass bygger uthållighet – lugnt hela vägen, du ska kunna prata.', why,
  ]);
}

/**
 * 4 × 4 min within the spike guard, without touching the intervals: the rests are walked instead of jogged
 * (walking is not running minutes), then a shorter warm-up and cool-down, last a walked cool-down. Cutting to
 * 4 × 2 min instead locked people there: 29 running minutes allow 31 next time, and the jogged 4 × 4 needs 33.
 * Null when even that is too much (a real break) – from 21 minutes it always fits.
 */
function walkRests(s: PlannedSession, g: Guard): PlannedSession | null {
  if (s.content.kind !== 'run') return null;
  const segs = s.content.segments.map((x) => (x.effort === 'vila' ? { ...x, label: 'Gå och vila', effort: 'gå' as const } : { ...x }));
  const last = segs.length - 1;
  const over = () => segStats(segs).runMin - g.maxMin;
  for (const [i, floor] of [[last, 3], [0, 5]] as const) segs[i].seconds = Math.max(floor * 60, segs[i].seconds - Math.max(0, over()) * 60);
  if (over() > 0) segs[last] = { ...segs[last], label: 'Gå ner i varv', effort: 'gå' };
  if (over() > 0) return null;
  return { ...s, minutes: total(segs), content: { kind: 'run', segments: segs },
    reasons: [...s.reasons, { text: `Gå i vilan i dag i stället för att jogga. Då ryms hela 4 × 4 inom skadevaktens ${g.maxMin} min löpning, och intervallerna kortas inte.` }] };
}

/**
 * Krav 1: a session with more running than the spike guard allows is shortened – first the easy jog at
 * the start and end (warm-up at least 5 min, cool-down at least 3), then the main part. Walking stays.
 */
export function fit(s: PlannedSession, g: Guard): PlannedSession {
  if (s.content.kind !== 'run') return s;
  const segs = s.content.segments.map((x) => ({ ...x }));
  let over = segStats(segs).runMin - g.maxMin;
  if (over <= 0) return s;
  const trim = (i: number, floor: number) => {
    const x = segs[i];
    if (!x || x.effort !== 'lugnt' || over <= 0) return;
    const cut = Math.min(over * 60, x.seconds - floor * 60);
    if (cut > 0) { x.seconds -= cut; over -= cut / 60; }
  };
  trim(0, 5); trim(segs.length - 1, 3);
  for (let i = 0; i < segs.length && over > 0.5; i++) trim(i, 5);
  if (over > 0.5 && s.type === 'intervals' && s.summary.startsWith('4 × 4')) {
    const walked = walkRests(s, g);
    if (walked) return walked;
  }
  if (over > 0.5) {
    // Still too much running for the guard (after a long break): 4 × 2 min instead of 4 × 4, then strides, then easy.
    const why = { text: `Kortare pass i dag: högst ${g.maxMin} min löpning enligt skadevakten [19], så du bygger upp igen först.` };
    const shorter = s.type === 'intervals' && !s.summary.startsWith('4 × 2') ? intervals(0, true) : s.type !== 'strides' && s.type !== 'easy' ? strides() : null;
    const f = shorter ? fit(shorter, g) : easy(g.maxMin, g);
    return { ...f, reasons: [why, ...f.reasons.filter((r) => !/skadevakten/.test(r.text))] };
  }
  return { ...s, minutes: total(segs), content: { kind: 'run', segments: segs },
    reasons: [...s.reasons, { text: `Lite kortare uppvärmning och nedjogg i dag: högst ${g.maxMin} min löpning enligt skadevakten [19].` }] };
}

/** Interval sessions before the full 4 × 4 min: the first ones are 4 × 2 min. */
export const SHORT_INTERVALS = 4;
export const intervalLabel = (done: number) => `Intervaller 4 × ${done < SHORT_INTERVALS ? 2 : 4} min`;

export function intervals(done: number, short = false): PlannedSession {
  const beginner = short || done < SHORT_INTERVALS;
  const work = beginner ? 2 : 4;
  const rest = beginner ? 2 : 3;
  const segs = [seg('Uppvärmning, lugn jogg', 10, 'lugnt'),
    ...Array.from({ length: 4 }, (_, i) => [seg(`Intervall ${i + 1} av 4`, work, 'hårt'), ...(i < 3 ? [seg('Jogga lugnt', rest, 'vila')] : [])]).flat(),
    seg('Nedjogg', 5, 'lugnt')];
  // Krav 9: no talk of heart rate – the app does not measure it.
  const feel = 'Hårt men jämnt. Du kan säga enstaka ord. Ansträngning 8–9 av 10 – och du ska klara alla fyra i samma tempo.';
  return plan('intervals', 'Intervaller', segs, `4 × ${work} min hårt`, short ? [feel] : [
    ...(beginner ? [
      `Uppbyggnad: 4 × 2 min tills du har gjort ${SHORT_INTERVALS} intervallpass – ${SHORT_INTERVALS - done === 1 ? 'det här är det sista' : `${SHORT_INTERVALS - done} kvar, det här inräknat`}. Sedan 4 × 4 min.`,
      'Målet är 4 × 4 minuter, det väl studerade passet som höjer konditionen mest [18]. Kortare intervaller först låter kroppen vänja sig vid den hårda farten.',
    ] : [
      'Ett intervallpass i veckan höjer konditionen mest – 4 × 4 minuter är väl studerat [18].',
    ]),
    feel,
  ], 'hårt');
}

export function tempo(min = 15): PlannedSession {
  return plan('tempo', 'Tempopass', [seg('Uppvärmning', 10, 'lugnt'), seg('Tempo, kontrollerat ansträngt', min, 'hårt'), seg('Nedjogg', 5, 'lugnt')], `${min} min i tempo`, [
    'Kontrollerat ansträngt – du kan säga några ord, inte hela meningar.',
  ], 'hårt');
}

export function strides(): PlannedSession {
  return plan('strides', 'Lugnt + stegringar', [seg('Lugn löpning', 20, 'lugnt'), ...Array.from({ length: 5 }, (_, i) => [seg(`Stegring ${i + 1} av 5`, 1 / 3, 'hårt'), seg('Gå tillbaka', 1, 'gå')]).flat(), seg('Gå ner i varv', 3, 'gå')], '20 min + 5 stegringar', [
    'Korta, snabba och avslappnade lopp efter ett lugnt pass gör steget lättare utan att trötta ut dig.',
  ]);
}

export function test5k(): PlannedSession {
  return plan('test', 'Test: 5 km', [seg('Uppvärmning', 10, 'lugnt'), seg('5 km, jämnt tempo', 30, 'hårt'), seg('Nedjogg', 5, 'gå')], 'Spring 5 km så jämnt du kan', [
    'Ett test var sjätte till åttonde vecka visar att du blir bättre. Ange tiden efteråt under Framsteg.',
  ], 'hårt');
}

/** The next session; when the programme is finished it says so, and where to choose how to go on. */
export function next(ctx: ModuleCtx): PlannedSession {
  if (runProgramId(ctx.profile) === 'walk') return nextSession(ctx);
  // Krav 3: pain changes today's run.
  const ps = painState(ctx);
  const care = ps.seeCare ? [{ text: ps.seeCare }] : [];
  if (ps.mode === 'none') return { ...plan('painrest', 'Ingen löpning i dag', [], 'Vila från löpningen', [ps.text!, ...care.map((c) => c.text)]), content: { kind: 'rest', text: ps.text! }, penalty: 3 };
  let s = nextSession(ctx);
  if (ps.mode === 'bike') return bike(Math.min(ctx.checkin.minutes, Math.max(20, s.minutes)), [ps.text!, ...care.map((c) => c.text)]);
  if (ps.hardLocked && s.effort === 'hårt') { const g = guard(ctx.profile, ctx.logs, ctx.now); s = easy(easyMinutes(ctx, g), g); }
  if (ps.text || care.length) s = { ...s, reasons: [...(ps.text ? [{ text: ps.text }] : []), ...care, ...s.reasons] };
  // Krav 4: no test to set the pace zones from – suggest a 12-minute test within two weeks.
  if (s.effort === 'hårt' && s.type !== 'test' && !fiveKPace(ctx))
    s = { ...s, reasons: [...s.reasons, { text: 'Gör gärna ett 12-minuterstest inom två veckor (Löpning → Test): då får du tempozoner för de hårda passen. Lugna pass styrs alltid av att du kan prata.' }] };
  return withProgramDone(ctx, s);
}

/** Krav 3: cycling or cross-trainer instead of running – easy, the same time. Not running minutes in the guard. */
export function bike(minutes: number, reasons: string[]): PlannedSession {
  return plan('bike', 'Cykel eller crosstrainer', [seg('Lugn cykel eller crosstrainer', minutes, 'lugnt')], `${minutes} min i lugnt tempo`, [
    ...reasons, 'Räknas som ett lugnt pass i veckan, men inte som löpning i skadevakten.',
  ]);
}

function withProgramDone(ctx: ModuleCtx, s: PlannedSession): PlannedSession {
  if (!afterProgram(ctx).finished) return s;
  return { ...s, reasons: [{ text: 'Programmet är klart – bra jobbat! Du tränar vidare som vanligt tills du väljer hur du vill fortsätta under Löpning → Program.' }, ...s.reasons] };
}

/** The next session for the week: walk-run for beginners, otherwise one interval session, one long run, the rest easy. */
function nextSession(ctx: ModuleCtx): PlannedSession {
  if (runProgramId(ctx.profile) === 'walk') return walkSession(ctx);
  const st = stage(ctx.profile, ctx.logs, ctx.recentCheckins);
  const lastRun = runs(ctx.logs).filter((l) => !NOT_RUNNING.includes(l.type)).reduce((m, l) => Math.max(m, new Date(l.startedAt).getTime()), 0);
  const gap = lastRun ? Math.floor((ctx.now.getTime() - lastRun) / DAY) : 0;
  if (st !== 'done') {
    // After two weeks off, repeat the previous walk-run step; after 30 days, a step within the spike guard (krav 1, 8).
    const g = guard(ctx.profile, ctx.logs, ctx.now);
    const s = gap >= RUN.spikeDays ? stageWithin(st - 1, g.maxMin) : gap >= RUN_WALK.backDays ? Math.max(0, st - 1) : st;
    const p = fitWalk(walkRun(s), g);
    const out = gap >= RUN_WALK.backDays ? { ...p, reasons: [{ text: `${gap} dagar sedan senaste löppasset – du kör ${s === st - 1 ? 'förra steget' : `steg ${s + 1}`} igen innan du går vidare.` }, ...p.reasons] } : p;
    // Krav 8: never walk-run two days in a row – the module offers nothing today (see candidates).
    if (walkRunRestDay(ctx)) return { ...out, penalty: 3, reasons: [{ text: 'Du sprang i går. Gå-spring kräver en vilodag emellan: flåset hänger med fort, men senor och skelett behöver dagen för att hinna anpassa sig.' }, ...out.reasons] };
    return out;
  }
  if (gap >= RUN.breakDays) {
    const g0 = guard(ctx.profile, ctx.logs, ctx.now);
    const p = easy(g0.restart ? g0.maxMin : Math.round(Math.max(15, g0.longestMin * 0.5)), g0);
    return { ...p, reasons: [{ text: `${gap} dagar sedan senaste löppasset: ett kortare lugnt pass först, sedan bygger vi upp igen.` }, ...p.reasons] };
  }
  const g = guard(ctx.profile, ctx.logs, ctx.now);
  const week = runs(ctx.logs).filter((l) => new Date(l.startedAt) >= weekStart(ctx.now));
  const base = runs(ctx.logs).filter((l) => ctx.now.getTime() - new Date(l.startedAt).getTime() <= 30 * DAY).length;
  const intervalsDone = runs(ctx.logs).filter((l) => l.type === 'intervals').length;
  const goal = runProgramId(ctx.profile);
  const dp = distanceSession(ctx, g);
  if (dp) return dp;
  // Minimum week: the intervals first, then the long run – the two sessions that keep fitness best.
  const minW = isMinWeek(ctx.profile, ctx.now);
  if (goal === 'maintain') return maintainSession(ctx, g, week, minW);
  if (goal !== 'start' && base >= 3 && (week.length >= 1 || minW) && !week.some((l) => l.type === 'intervals')) return fit(intervals(intervalsDone), g);
  const lv = runLevel(ctx.profile, ctx.logs, ctx.now) ?? undefined;
  const lp = (week.length >= 2 || (minW && week.length >= 1)) && !week.some((l) => l.type === 'long') ? long(g, ctx.checkin.minutes, longCap(ctx.profile, ctx.logs), lv) : null;
  if (lp) return lp;
  return goal === '5k' ? withSprint(ctx, easyMinutes(ctx, g), g) : easy(easyMinutes(ctx, g), g);
}

/** Krav 2: Underhåll – one easy run of the length you chose, and one session with some intensity that rotates. */
export const MAINTAIN_ROTATION = ['strides', 'intervals', 'tempo'] as const;
export const maintainEasy = (ctx: ModuleCtx, g: Guard) =>
  Math.min(RUN.maintain.max, Math.max(RUN.maintain.min, ctx.profile.runEasyMin ?? easyMinutes(ctx, g)));
export function maintainQuality(ctx: ModuleCtx): PlannedSession {
  const n = runs(ctx.logs).filter((l) => (MAINTAIN_ROTATION as readonly string[]).includes(l.type)).length;
  const t = MAINTAIN_ROTATION[n % 3];
  const s = t === 'strides' ? strides() : t === 'intervals' ? intervals(0, true) : tempo(n % 6 < 3 ? 12 : 15);
  return { ...s, reasons: [{ text: 'Underhåll: ett pass i veckan med lite fart. Konditionen håller bäst när passen blir kortare men farten finns kvar [82].' }, ...s.reasons] };
}
function maintainSession(ctx: ModuleCtx, g: Guard, week: SessionLog[], minW: boolean): PlannedSession {
  const hardDone = week.some((l) => (MAINTAIN_ROTATION as readonly string[]).includes(l.type));
  if (!hardDone && (week.length >= 1 || minW)) return fit(maintainQuality(ctx), g);
  const p = easy(maintainEasy(ctx, g), g);
  return ctx.profile.runEasyMin ? { ...p, reasons: [{ text: `Underhåll: din lugna runda på ${ctx.profile.runEasyMin} min – den krymper inte av sig själv.` }, ...p.reasons] } : p;
}

// ---------------------------------------------------------------- First 10, 15 and 20 km

/**
 * Week-by-week programs for a first 10, 15 or 20 km. Shaped like popular free novice plans – Hal Higdon's
 * Novice 10K (8 weeks), 15K Novice (10 weeks) and Novice 1 half marathon (12 weeks), Nuffield Health's
 * 8-week 10K – but written for Pelare: three runs a week (four in the longer plans), one easy, one with
 * some speed and one long run that grows about 10 % a week [19], an easier week every fourth week, and
 * the distance itself in the last week. Mostly easy running [17], one quality session [18].
 */
export type DistanceId = '10k' | '15k' | '20k';
export interface PlanWeek { long: number | 'test'; easy: number; quality: 'strides' | 'tempo' | 'intervals'; runs: 3 | 4 }
const W = (long: number | 'test', easy: number, quality: PlanWeek['quality'], runs: 3 | 4 = 3): PlanWeek => ({ long, easy, quality, runs });

export const DISTANCE: Record<DistanceId, { km: number; name: string; weeks: PlanWeek[] }> = {
  '10k': { km: 10, name: 'Dina första 10 km', weeks: [
    W(35, 25, 'strides'), W(38, 25, 'strides'), W(42, 30, 'tempo'), W(35, 25, 'strides'),
    W(46, 30, 'intervals'), W(50, 30, 'tempo'), W(55, 30, 'intervals'), W('test', 25, 'strides'),
  ] },
  '15k': { km: 15, name: 'Dina första 15 km', weeks: [
    W(55, 30, 'strides'), W(60, 30, 'tempo'), W(66, 35, 'intervals'), W(55, 30, 'strides'),
    W(72, 35, 'tempo', 4), W(79, 35, 'intervals', 4), W(86, 40, 'tempo', 4), W(90, 40, 'intervals', 4),
    W(60, 30, 'strides'), W('test', 25, 'strides'),
  ] },
  '20k': { km: 20, name: 'Dina första 20 km', weeks: [
    W(60, 35, 'strides', 4), W(66, 35, 'tempo', 4), W(72, 40, 'intervals', 4), W(60, 35, 'strides', 4),
    W(79, 40, 'tempo', 4), W(86, 40, 'intervals', 4), W(94, 45, 'tempo', 4), W(75, 40, 'strides', 4),
    W(103, 45, 'intervals', 4), W(112, 45, 'tempo', 4), W(80, 35, 'strides'), W('test', 25, 'strides'),
  ] },
};

/**
 * Week of the programme (0-based). Distance programmes (krav 5): programme weeks that move on when the long run
 * is done – and the race week when the race date has come and the plan fits or you chose to go on. Other
 * programmes: calendar weeks, counted in Mondays since the start.
 */
export function programWeek(profile: Profile, now: Date, logs: SessionLog[]): number {
  const e = profile.enrollments.run;
  if (e && e.programId in DISTANCE) {
    const last = DISTANCE[e.programId as DistanceId].weeks.length - 1;
    const { index } = programProgress(profile, logs, now);
    if (e.raceDate && index < last && weekStart(new Date(e.raceDate)).getTime() === weekStart(now).getTime()) {
      const fit = raceFit(profile, logs, now, { index });
      if (fit && (fit.behind === 0 || e.raceAccepted)) return last;
    }
    return index;
  }
  const started = new Date(profile.enrollments.run?.startedAt ?? now);
  const start = weekStart(started);
  // Minimum weeks pause the programme: the week after continues where it was.
  return Math.max(0, Math.round((weekStart(now).getTime() - start.getTime()) / (7 * DAY)) - pausedWeeks(profile, started, now));
}

export type Slot = 'easy' | 'quality' | 'long';
export const slotsOf = (w: PlanWeek): Slot[] => (w.runs === 4 ? ['easy', 'quality', 'long', 'easy'] : ['easy', 'quality', 'long']);
const slotOfLog = (l: SessionLog): Slot => (l.type === 'long' || l.type === 'test' ? 'long' : ['intervals', 'tempo', 'strides'].includes(l.type) ? 'quality' : 'easy');

/** The program week and which of its sessions are still left. Null when not on a distance program or after it ends. */
export function distanceWeek(ctx: ModuleCtx): { id: DistanceId; index: number; week: PlanWeek; left: Slot[] } | null {
  const id = runProgramId(ctx.profile);
  if (!isDistanceProgram(id)) return null;
  const p = DISTANCE[id as DistanceId];
  const index = programWeek(ctx.profile, ctx.now, ctx.logs);
  if (index >= p.weeks.length) return null;
  // Running krav 7: with the main goal Muskler at most three runs – the fourth (an easy one) goes.
  const week = mainGoal(ctx.profile) === 'muscle' && p.weeks[index].runs > MUSCLE_GOAL_RUNS ? { ...p.weeks[index], runs: MUSCLE_GOAL_RUNS } : p.weeks[index];
  // Minimum week: only the quality session and the long run.
  const left: Slot[] = isMinWeek(ctx.profile, ctx.now) ? ['quality', 'long'] : [...slotsOf(week)];
  for (const l of runs(ctx.logs).filter((x) => new Date(x.startedAt) >= weekStart(ctx.now))) {
    const k = left.indexOf(slotOfLog(l));
    // Another kind of run takes the place of an easy or quality session – never of the long run (krav 5: the
    // programme moves on when the long run is done).
    if (k >= 0) left.splice(k, 1); else { const o = left.findIndex((x) => x !== 'long'); if (o >= 0) left.splice(o, 1); }
  }
  return { id: id as DistanceId, index, week, left };
}

/**
 * The race (krav 1): the distance at your easy pace. A planned exception to the spike guard – the long runs
 * before it were raised so that it is at most about 1.2 × your longest run, and the week after is easy.
 */
export function testDistance(km: number, est = Math.round(km * 6.5), longest = 0): PlannedSession {
  const more = longest > 0 ? Math.round((est / longest - 1) * 100) : 0;
  return plan('test', `Dina första ${km} km`, [seg('Gå igång', 5, 'gå'), seg(`${km} km i jämnt, lugnt tempo`, est, 'lugnt'), seg('Gå ner i varv', 5, 'gå')], `${km} km – tiden spelar ingen roll`, [
    `Veckans stora pass: du springer ${km} km för första gången. Börja lugnare än du tror att du behöver.`,
    ...(more > 0 ? [`Loppet blir cirka ${more} % längre än ditt längsta pass. Det är planerat, och veckan efter är lätt.`] : []),
    'Tiden är inte viktig i dag – att ta dig runt i jämn fart är målet. Gå en bit om du behöver, det räknas ändå.',
  ], 'hårt');
}

function distanceSession(ctx: ModuleCtx, g: Guard, chosen?: Slot): PlannedSession | null {
  const d = distanceWeek(ctx);
  if (!d) return null;
  const p = DISTANCE[d.id];
  const head = `Vecka ${d.index + 1} av ${p.weeks.length} i ${p.name}.`;
  const slot = chosen ?? d.left[0] ?? 'easy';
  const extra = d.left.length === 0;
  let s: PlannedSession;
  if (slot === 'long' && d.week.long === 'test') s = testDistance(p.km, raceMinutes(d.id, ctx.logs), g.longestEasy);
  else if (slot === 'long') {
    // Krav 1: the programme's long run, raised where needed before the race.
    const target = plannedLongs(d.id, ctx.logs)[d.index] as number;
    // Krav 1: at most 10 % more than your longest continuous easy run, and within the spike guard.
    const grow = g.assumed ? target : Math.floor(g.longestEasy * RUN.spike);
    const m = Math.min(Math.max(20, Math.min(target, grow)), g.maxMin);
    s = plan('long', 'Långpass', [seg('Gå igång', 3, 'gå'), seg('Långpass, lugnt', m, 'lugnt'), seg('Gå ner i varv', 2, 'gå')], `${m} min lugnt`, [
      'Veckans viktigaste pass: långpasset bygger uthålligheten för distansen. Lugnt hela vägen – du ska kunna prata.',
      m < target ? `Programmet säger ${target} min, men långpasset växer högst 10 % per gång från din längsta lugna löpning (${g.longestEasy} min) [19].` : 'Ungefär 10 % längre än förra veckan – lagom för att kroppen ska hänga med [19].',
    ]);
  } else if (slot === 'quality' && mainGoal(ctx.profile) === 'muscle' && longIsHard(d.id, d.index, ctx.logs)) {
    // Running krav 7: Muskler – at most one hard run a week. This week's long run is hard, so strides instead.
    s = fit(strides(), g);
    s = { ...s, reasons: [{ text: 'Huvudmålet är muskler: högst ett hårt löppass i veckan, och veckans långpass är det hårda. Därför stegringar i stället för fartpass.' }, ...s.reasons] };
  } else if (slot === 'quality') {
    s = fit(d.week.quality === 'intervals' ? intervals(runs(ctx.logs).filter((l) => l.type === 'intervals').length)
      : d.week.quality === 'tempo' ? tempo(d.index < 4 ? 12 : d.index < 8 ? 15 : 20) : strides(), g);
  } else s = easy(d.week.easy, g);
  const prev = d.index > 0 ? p.weeks[d.index - 1].long : null;
  const lighter = typeof d.week.long === 'number' && typeof prev === 'number' && d.week.long < prev;
  const n = slotsOf(d.week).length;
  const { repeats } = programProgress(ctx.profile, ctx.logs, ctx.now);
  return { ...s, reasons: [
    { text: extra ? `${head} Veckans pass är gjorda – det här är extra, håll det lugnt.` : `${head} ${d.left.length === 1 ? 'Sista passet' : `Pass ${n - d.left.length + 1} av ${n}`} den här veckan.` },
    ...(repeats >= 2 ? [{ text: `Vecka ${d.index + 1} har inte blivit klar två veckor i rad – långpasset nådde inte 90 % av planen. Gå gärna tillbaka en vecka under Löpning → Program, så blir ökningen lagom.` }]
      : repeats === 1 ? [{ text: `Samma vecka igen: förra veckans långpass blev kortare än planen – minst 90 %, och före loppet minst så långt att loppet blir högst en femtedel längre. Programmet går vidare när långpasset är gjort.` }] : []),
    ...(lighter ? [{ text: 'Lättare vecka: kortare långpass så att kroppen hinner bygga upp sig inför nästa ökning.' }] : []),
    ...s.reasons,
  ] };
}

/**
 * The week's hard run is next but may have to wait today (heavy legs, two hard days …). When the easy run is
 * already done the long run – easy running too – is what is left to do, not a second short easy run.
 */
export function longInstead(ctx: ModuleCtx, n: PlannedSession): PlannedSession | null {
  const id = runProgramId(ctx.profile);
  if (n.effort !== 'hårt' || n.type === 'test' || id === 'walk' || id === 'start' || id === 'maintain') return null;
  const week = running(ctx.logs).filter((l) => new Date(l.startedAt) >= weekStart(ctx.now));
  if (week.some((l) => slotOfLog(l) === 'long') || !(week.some((l) => slotOfLog(l) === 'easy') || isMinWeek(ctx.profile, ctx.now))) return null;
  const g = guard(ctx.profile, ctx.logs, ctx.now);
  const d = distanceWeek(ctx);
  if (d) return d.left.includes('long') && d.week.long !== 'test' ? distanceSession(ctx, g, 'long') : null;
  return long(g, ctx.checkin.minutes, longCap(ctx.profile, ctx.logs), runLevel(ctx.profile, ctx.logs, ctx.now) ?? undefined);
}

// ---------------------------------------------------------------- Walking and cycling (after a hip replacement)

/**
 * Walks that grow with the weeks after surgery. Walking and cycling are the recommended endurance
 * training after a hip replacement; jogging only after the surgeon's go-ahead, usually at the earliest
 * after 3–6 months (vårdförloppet, Region Dalarna, return-to-sport reviews).
 */
export function walkSession(ctx: ModuleCtx): PlannedSession {
  const ph = rehabPhase(ctx.profile, ctx.now) ?? 5;
  const w = weeksSinceSurgery(ctx.profile, ctx.now);
  const done = runs(ctx.logs).filter((l) => l.type === 'walk' && ctx.now.getTime() - new Date(l.startedAt).getTime() < 14 * DAY).length;
  // Research report: phase 2 walks of 5–15 min, phase 3 20–40 min, phase 4 cardio 20–45 min, phase 5 150–300 min a week.
  const base = ph === 0 ? 25 : ph <= 2 ? 10 : ph === 3 ? 20 + Math.min(10, Math.max(0, Math.floor((w - 3) * 3))) : ph === 4 ? 25 + Math.min(20, Math.max(0, Math.floor((w - 6) * 3))) : 45;
  const m = Math.round(Math.min(ctx.checkin.minutes, base + (done >= 6 ? 5 : 0)));
  return plan('walk', ph === 0 || ph >= 3 ? 'Promenad eller motionscykel' : 'Promenad', [seg('Promenad i lugn takt', 3, 'gå'), seg('Rask promenad', Math.max(5, m - 5), 'gå'), seg('Lugn takt hem', 2, 'gå')],
    `${m} min promenad – eller cykel`, [
      ph === 0 ? 'Före operationen: cykel och promenader håller konditionen uppe – cykel är ofta skonsammare vid artros.' : `Fas ${ph} efter höftoperationen: ${ph >= 4 ? 'cykel, crosstrainer, bassäng eller stavgång – 20–45 minuter, måttlig till hög intensitet.' : 'promenader och cykel är den bästa konditionsträningen nu.'}`,
      'Gå i en takt där du kan prata. Använd kryckor eller stav så länge du behöver dem – det ger en jämnare gång.',
      ph < 5 ? 'Löpning och hopp väntar. Lätt jogging efter samtal med kirurgen – tre av fyra kirurger tillåter det efter 6 månader.' : 'Har din kirurg gett klartecken kan du byta till ett löpprogram under Löpning → Program.',
    ]);
}

// ---------------------------------------------------------------- The plan ahead

export interface AheadWeek { label: string; sessions: string[]; note?: string }
const QUALITY = { strides: 'Lugnt + 5 stegringar', tempo: 'Tempopass' };
const weekLabel = (k: number, n: number, total: number) => `Vecka ${n}${total ? ` av ${total}` : ''}${k === 1 ? ' · nästa vecka' : ''}`;

/**
 * The weeks after this one, as the programme will plan them if the sessions go as planned: the same rules
 * the coach uses week by week (walk-run steps, long runs that grow at most 10 % [19], the interval
 * progression, the distance plans' weeks). The real sessions still follow how it actually goes.
 */
export function ahead(ctx: ModuleCtx): AheadWeek[] {
  const weeks = aheadWeeks(ctx);
  const after = afterProgram(ctx);
  if (!after.steps.length || after.finished) return weeks;
  return [...weeks, { label: 'Efter programmet', sessions: after.steps.map((x) => x.title), note: 'Du väljer själv när programmet är klart – appen föreslår nästa steg här.' }];
}

function aheadWeeks(ctx: ModuleCtx): AheadWeek[] {
  const id = runProgramId(ctx.profile);
  if (id === 'walk') return [];
  const out: AheadWeek[] = [];
  if (isDistanceProgram(id)) {
    const p = DISTANCE[id as DistanceId];
    const from = programWeek(ctx.profile, ctx.now, ctx.logs);
    const longs = plannedLongs(id as DistanceId, ctx.logs);
    // Interval sessions so far, plus this week's if it is still to come: 4 × 2 min until four are done.
    let ivDone = runs(ctx.logs).filter((l) => l.type === 'intervals').length;
    if (p.weeks[from]?.quality === 'intervals' && !runs(ctx.logs).some((l) => l.type === 'intervals' && new Date(l.startedAt) >= weekStart(ctx.now))) ivDone++;
    for (let i = from + 1; i < p.weeks.length; i++) {
      const w = mainGoal(ctx.profile) === 'muscle' && p.weeks[i].runs > MUSCLE_GOAL_RUNS ? { ...p.weeks[i], runs: MUSCLE_GOAL_RUNS } : p.weeks[i];
      const prev = p.weeks[i - 1].long;
      const sessions = slotsOf(w).map((s) => (s === 'long' ? (w.long === 'test' ? `${p.km} km – målloppet` : `Långpass ${longs[i]} min`) : s === 'quality'
        ? (w.quality === 'tempo' ? `Tempopass ${i < 4 ? 12 : i < 8 ? 15 : 20} min` : w.quality === 'intervals' ? intervalLabel(ivDone++) : QUALITY[w.quality]) : `Lugnt ${w.easy} min`));
      out.push({ label: weekLabel(i - from, i + 1, p.weeks.length), sessions,
        note: w.long === 'test' ? `Veckan du springer ${p.km} km.` : typeof w.long === 'number' && typeof prev === 'number' && w.long < prev ? 'Lättare vecka – kroppen bygger upp sig inför nästa ökning.' : undefined });
    }
    return out;
  }
  if (id === 'start') {
    const st = stage(ctx.profile, ctx.logs, ctx.recentCheckins);
    if (st === 'done') return [];
    // Three walk-run sessions a week, one step each when it feels fine. This week's are left out.
    const doneThisWeek = runs(ctx.logs).filter((l) => l.type === 'walkrun' && new Date(l.startedAt) >= weekStart(ctx.now)).length;
    let s = st + Math.max(0, 3 - doneThisWeek);
    for (let k = 1; s < STAGES.length; k++) {
      const steps = STAGES.slice(s, s + 3);
      out.push({ label: k === 1 ? 'Nästa vecka' : `Om ${k} veckor`, sessions: steps.map((x, j) => `Steg ${s + j + 1}: ${x.reps > 1 ? `${x.reps} × ${minText(x.run)} min löpning` : `${x.run} min utan paus`}`),
        note: steps.some((x) => x.reps === 1) && !STAGES.slice(0, s).some((x) => x.reps === 1) ? 'Första gången du springer hela vägen utan gångpauser.' : undefined });
      s += 3;
    }
    return out;
  }
  // Faster 5 km and Maintain: the coach's own rules, run forward week by week.
  const weeks = id === 'maintain' ? 4 : 8;
  const started = new Date(ctx.profile.enrollments.run?.startedAt ?? ctx.now);
  const now = Math.min(weeks, Math.max(1, Math.floor((ctx.now.getTime() - started.getTime()) / (7 * DAY)) + 1));
  const g = guard(ctx.profile, ctx.logs, ctx.now);
  // Running minutes: the long run grows from the longest easy run, the easy run is 70 % of the level.
  let longest = Math.min(g.longestEasy, RUN.long5k);
  let intervalsDone = runs(ctx.logs).filter((l) => l.type === 'intervals').length;
  // This week's long run and intervals, if not done yet, come before next week.
  const week = runs(ctx.logs).filter((l) => new Date(l.startedAt) >= weekStart(ctx.now));
  if (id !== 'maintain') {
    if (!week.some((l) => l.type === 'long')) longest = Math.min(Math.floor(longest * RUN.spike), RUN.long5k);
    if (!week.some((l) => l.type === 'intervals')) intervalsDone++;
  }
  let rot = runs(ctx.logs).filter((l) => (MAINTAIN_ROTATION as readonly string[]).includes(l.type)).length + (week.some((l) => (MAINTAIN_ROTATION as readonly string[]).includes(l.type)) ? 0 : 1);
  const ROT = { strides: 'Lugnt + stegringar', intervals: 'Intervaller 4 × 2 min', tempo: 'Tempopass' };
  const sprints = sprintAhead(ctx.profile, ctx.logs, ctx.now, Math.max(0, weeks - now));
  for (let n = now + 1; n <= weeks; n++) {
    if (id === 'maintain') { out.push({ label: weekLabel(n - now, n, weeks), sessions: [`Lugnt ${maintainEasy(ctx, g)} min`, ROT[MAINTAIN_ROTATION[rot++ % 3]]] }); continue; }
    const next = Math.min(Math.floor(longest * RUN.spike), RUN.long5k);
    const easyMin = Math.round(Math.max(RUN.easyMin, next * RUN.easyShare));
    const work = intervalsDone < 4 ? 2 : 4;
    out.push({ label: weekLabel(n - now, n, weeks), sessions: [((sp) => (sp ? `Sprint + lugnt ${easyMin} min (${stepText(sp)})` : `Lugnt ${easyMin} min`))(sprints[n - now - 1]), `Intervaller 4 × ${work} min`, `Långpass ${next} min`],
      note: intervalsDone === 4 ? 'Intervallerna blir 4 minuter långa – nu tränas farten på allvar.'
        : n === weeks ? 'Sista veckan: testa gärna 5 km i stället för långpasset (Löpning → Test: 5 km) och se hur mycket snabbare du har blivit.' : undefined });
    longest = next;
    intervalsDone++;
  }
  return out;
}

// ---------------------------------------------------------------- After the programme

export interface NextStep { id: string; title: string; why: string }

/**
 * What comes after a programme, so you keep developing: a ladder from walk-run to 5 km, then faster or
 * longer. Endurance and speed alternate – a distance block builds the base that makes the next 5 km block
 * faster, a speed block sharpens what the base gave. A 5 km test between blocks shows the progress and
 * updates the pace zones. Training goes on as usual until you choose.
 */
export function afterProgram(ctx: ModuleCtx): { finished: boolean; soon: boolean; test: boolean; steps: NextStep[] } {
  const id = runProgramId(ctx.profile);
  const none = { finished: false, soon: false, test: false, steps: [] };
  if (id === 'walk' || id === 'maintain') return none;
  const wk = programWeek(ctx.profile, ctx.now, ctx.logs);
  let finished: boolean, soon: boolean;
  if (id === 'start') { const st = stage(ctx.profile, ctx.logs, ctx.recentCheckins); finished = st === 'done'; soon = st === 'done' || (st as number) >= STAGES.length - 3; }
  else { const n = id in DISTANCE ? DISTANCE[id as DistanceId].weeks.length : 8; finished = wk >= n; soon = wk >= n - 2; }
  const tested = ctx.tests.some((t) => t.testId === '5k' && ctx.now.getTime() - new Date(t.date).getTime() < 21 * DAY);
  const S = {
    fast: (why: string): NextStep => ({ id: '5k', title: id === '5k' ? 'Ett block till: Snabbare 5 km' : 'Snabbare 5 km', why }),
    d10: { id: '10k', title: 'Dina första 10 km', why: 'Mer uthållighet: långpasset växer från 35 till 55 minuter på 8 veckor, med tempo och intervaller varannan vecka. Grunden gör också din 5 km snabbare.' },
    d15: { id: '15k', title: 'Dina första 15 km', why: 'Nästa distans: långpasset växer från 55 till 90 minuter på 10 veckor, med en lättare vecka var fjärde.' },
    d20: { id: '20k', title: 'Dina första 20 km', why: 'Längre än så: fyra pass i veckan och ett långpass upp mot två timmar på 12 veckor. Sista veckan springer du 20 km.' },
    keep: { id: 'maintain', title: 'Underhåll', why: 'Två lugna pass i veckan håller formen när livet är fullt – du kan gå tillbaka till ett program när du vill.' },
  };
  const steps: NextStep[] = id === 'start' ? [
    S.fast('Du springer 30 minuter utan paus. Nästa steg är fart: ett intervallpass i veckan och ett långpass som växer.'), S.d10,
  ] : id === '5k' ? [
    S.d10, S.fast(sprintOn(ctx.profile) ? 'Åtta veckor till med sprintdelen: fyra veckor i backe och sedan fyra på plan mark. Tempozonerna kommer från ditt nya test.'
      : 'Samma upplägg åtta veckor till, med tempozonerna från ditt nya test. Bäst om 5 km är ditt mål.'), S.keep,
  ] : id === '10k' ? [
    S.d15, S.fast('Vässa farten på den grund du byggt: intervaller och tempo med kortare långpass.'), S.keep,
  ] : id === '15k' ? [
    S.d20, S.fast('Vässa farten på den grund du byggt: intervaller och tempo med kortare långpass.'), S.keep,
  ] : [
    S.fast('Vässa farten på den grund du byggt: intervaller och tempo med kortare långpass.'), S.keep,
  ];
  return { finished, soon, test: id !== 'start' && !tested, steps };
}

// ---------------------------------------------------------------- Starting a distance programme where you are

/**
 * The week of a distance programme to start in, so a new programme picks up where the last one left you:
 * the latest week whose long run is no longer than your longest run in the last 30 days – never a lighter
 * week, and at least four weeks before the race week so there is a real build-up. 0 when you have no runs
 * logged, or for programmes without fixed weeks (they follow your own runs anyway).
 */
export function entryWeek(id: string, profile: Profile, logs: SessionLog[], now: Date): { week: number; longest: number } {
  if (!(id in DISTANCE)) return { week: 0, longest: 0 };
  const g = guard({ ...profile, enrollments: { ...profile.enrollments, run: { programId: id, startedAt: now.toISOString() } } }, logs, now);
  if (g.assumed) return { week: 0, longest: 0 };
  const weeks = DISTANCE[id as DistanceId].weeks;
  let week = 0;
  for (let k = 1; k <= weeks.length - 4; k++) {
    const l = weeks[k].long, prev = weeks[k - 1].long;
    if (typeof l !== 'number' || l > g.longestEasy) continue;
    if (typeof prev === 'number' && l < prev) continue; // a lighter week is no place to start
    week = k;
  }
  return { week, longest: g.longestEasy };
}

/** The start date that puts a new programme in `week` (0-based) this week. */
export const startForWeek = (week: number, now: Date) => new Date(weekStart(now).getTime() - week * 7 * DAY + 12 * 3600e3).toISOString();

// ---------------------------------------------------------------- Swapping today's run for a later one

export interface RunSwap { session: PlannedSession; blocked?: string }

/**
 * The week's other runs that are still left, to do today instead of the suggested one (no intervals today?
 * take the long run and do the intervals later). The week adapts by itself: what is left is worked out
 * from what is done. Hard sessions are offered but blocked when the coach's safety rules say no today.
 */
export function weekSwaps(ctx: ModuleCtx, today: PlannedSession): RunSwap[] {
  const id = runProgramId(ctx.profile);
  if (id === 'walk' || id === 'maintain' || stage(ctx.profile, ctx.logs, ctx.recentCheckins) !== 'done') return [];
  const g = guard(ctx.profile, ctx.logs, ctx.now);
  const out: PlannedSession[] = [];
  const d = distanceWeek(ctx);
  if (d) {
    for (const slot of [...new Set(d.left)]) { const s = distanceSession(ctx, g, slot); if (s) out.push(s); }
  } else {
    const week = runs(ctx.logs).filter((l) => new Date(l.startedAt) >= weekStart(ctx.now));
    const intervalsDone = runs(ctx.logs).filter((l) => l.type === 'intervals').length;
    if (id !== 'start' && !week.some((l) => l.type === 'intervals')) out.push(fit(intervals(intervalsDone), g));
    const lp = !week.some((l) => l.type === 'long') ? long(g, ctx.checkin.minutes, longCap(ctx.profile, ctx.logs), runLevel(ctx.profile, ctx.logs, ctx.now) ?? undefined) : null;
    if (lp) out.push(lp);
    out.push(id === '5k' ? withSprint(ctx, easyMinutes(ctx, g), g) : easy(easyMinutes(ctx, g), g));
  }
  // Safety: no hard run the day after a run, when tired or ill, or within 24 hours of a hard leg session.
  const DAYMS = 864e5;
  const ranYesterday = runs(ctx.logs).some((l) => { const t = ctx.now.getTime() - new Date(l.startedAt).getTime(); return t > 0 && t < 1.5 * DAYMS && new Date(l.startedAt).toDateString() !== ctx.now.toDateString(); });
  const legs = ctx.logs.some((l) => l.module === 'gym' && ctx.now.getTime() - new Date(l.startedAt).getTime() < DAYMS && l.data?.kind === 'strength'
    && l.data.exercises.some((e) => /squat|knäböj|marklyft|rdl|deadlift|leg_press|lunge|bulgarian|benpress|utfall/i.test(`${e.id} ${e.name}`)));
  const why = ctx.checkin.feeling === 'sjuk' ? 'Inte när du är sjuk.' : ctx.checkin.feeling === 'trott' ? 'Inte hårt när du är trött – ta det lugna i dag.'
    : ranYesterday ? 'Inte hårt dagen efter ett löppass – senor och vader behöver en dag.' : legs ? 'Inte hårt inom 24 timmar från ett tungt benpass.' : undefined;
  const note = { text: 'Bytt mot ett senare pass i veckan. Resten av veckan anpassas: det du hoppar över nu kommer en annan dag.' };
  return out.filter((s) => s.type !== today.type).map((s) => ({
    session: { ...s, id: `${s.id}:byte`, reasons: [note, ...s.reasons] },
    blocked: s.effort === 'hårt' ? why : undefined,
  }));
}
