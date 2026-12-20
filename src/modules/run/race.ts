// Krav 5 and krav 1 (second part): distance programmes move on by what is done, and the race is a planned
// exception to the spike guard – the long runs before it are raised so that the race is at most 1.2 × the
// longest run, and with a race date the app says in time when the plan does not fit.
import { weekStart } from '../../core/format';
import type { Profile, SessionLog } from '../../core/types';
import { isMinWeek } from '../common';
import { RUN } from './config';
import { DISTANCE, km, longestRun, runMin, runs, type DistanceId } from './planner';

const DAY = 864e5;
const WEEK = 7 * DAY;
/** Easy pace when no long run with a distance is logged: 7:00 per km (careful – a slower pace means a longer race). */
const DEFAULT_EASY = 420;

/** Easy pace, s/km: the median of the last three long runs with a distance (running minutes over km). */
export function easyPace(logs: SessionLog[]): number {
  const p = runs(logs).filter((l) => l.type === 'long' && km(l) > 0 && runMin(l) > 0)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 3).map((l) => (runMin(l) * 60) / km(l)).sort((a, b) => a - b);
  return p.length ? p[Math.floor(p.length / 2)] : DEFAULT_EASY;
}

/** Expected race time in minutes: the distance × your easy pace. */
export const raceMinutes = (id: DistanceId, logs: SessionLog[]) => Math.round((DISTANCE[id].km * easyPace(logs)) / 60);

const lighter = (weeks: (number | 'test')[], i: number) => typeof weeks[i] === 'number' && i > 0 && typeof weeks[i - 1] === 'number' && (weeks[i] as number) < (weeks[i - 1] as number);

/**
 * The programme's long runs (running minutes), raised where needed so the race is at most 1.2 × the last long
 * run – at most 10 % more from one long run to the next. Lighter weeks and the taper stay as they are.
 */
export function plannedLongs(id: DistanceId, logs: SessionLog[]): (number | 'test')[] {
  const w = DISTANCE[id].weeks.map((x) => x.long);
  const need = Math.ceil(raceMinutes(id, logs) / RUN.race.max);
  const build = w.map((_, i) => i).filter((i) => typeof w[i] === 'number' && !lighter(w, i));
  const out = [...w];
  for (let j = build.length - 1; j >= 0; j--) {
    const i = build[j];
    const floor = j === build.length - 1 ? need : Math.ceil((out[build[j + 1]] as number) / RUN.spike);
    out[i] = Math.max(out[i] as number, floor);
  }
  return out;
}

/**
 * Programme weeks, not calendar weeks (krav 5): the next week starts only when the week's long run was done to
 * at least 90 % of its planned running minutes; otherwise the week is repeated. week0 = the week you started in,
 * back = dates you chose to go back a week. Minimum weeks pause the programme.
 */
export function programProgress(profile: Profile, logs: SessionLog[], now: Date): { index: number; repeats: number } {
  const e = profile.enrollments.run;
  const id = e?.programId as DistanceId;
  if (!e || !(id in DISTANCE)) return { index: 0, repeats: 0 };
  const longs = plannedLongs(id, logs);
  // Krav 1: the race week comes only when the longest run is at least race / 1.2.
  const need = Math.ceil(raceMinutes(id, logs) / RUN.race.max);
  let index = e.week0 ?? 0, repeats = 0;
  const all = runs(logs);
  for (let t = weekStart(new Date(e.startedAt)).getTime(); t < weekStart(now).getTime(); t += WEEK) {
    const from = new Date(t), to = new Date(t + WEEK);
    if ((e.back ?? []).some((d) => new Date(d) >= from && new Date(d) < to)) { index = Math.max(0, index - 1); repeats = 0; }
    if (isMinWeek(profile, new Date(t + DAY))) continue;
    if (index >= longs.length) break;
    const inWeek = all.filter((l) => new Date(l.startedAt) >= from && new Date(l.startedAt) < to);
    const target = longs[index];
    const longRuns = inWeek.filter((l) => l.type === 'long' || l.type === 'test');
    const done = target === 'test' ? inWeek.some((l) => l.type === 'test')
      : longRuns.some((l) => Math.max(longestRun(l), runMin(l)) >= RUN_WEEK.done * target)
        // Before the race (the taper week): the longest run in the last 30 days must reach race / 1.2.
        && (longs[index + 1] !== 'test' || all.some((l) => new Date(l.startedAt) < to && to.getTime() - new Date(l.startedAt).getTime() <= RUN.spikeDays * DAY && longestRun(l) >= need));
    if (done) { index++; repeats = 0; } else repeats++;
  }
  return { index, repeats };
}
export const RUN_WEEK = { done: 0.9 };

/** Weeks from this one to the race week, inclusive. */
export const weeksTo = (date: string, now: Date) => Math.max(0, Math.round((weekStart(new Date(date)).getTime() - weekStart(now).getTime()) / WEEK)) + 1;

/** How much longer than your longest run the race would be if you go on anyway: growing 10 % a week until then. */
export function raceExcess(f: RaceFit): number {
  if (!f.longest || f.weeksLeft === null) return 0;
  const by = Math.min(f.raceMin / RUN.race.max, f.longest * Math.pow(RUN.spike, Math.max(0, f.weeksLeft - 1)));
  return Math.round((f.raceMin / by - 1) * 100);
}

export interface RaceFit { weeksNeeded: number; weeksLeft: number | null; behind: number; ratio: number; raceMin: number; longest: number }

/**
 * Does the plan fit before the race (krav 5)? Weeks needed = the programme weeks left, or – if your longest run is
 * far behind – the weeks to grow to 1/1.2 of the race at 10 % a week, plus the race week. ratio = race / longest run.
 */
export function raceFit(profile: Profile, logs: SessionLog[], now: Date, at: { index?: number; raceDate?: string } = {}): RaceFit | null {
  const e = profile.enrollments.run;
  const id = e?.programId as DistanceId;
  if (!e || !(id in DISTANCE)) return null;
  const index = at.index ?? programProgress(profile, logs, now).index;
  const weeks = DISTANCE[id].weeks.length;
  const raceMin = raceMinutes(id, logs);
  const logged = Math.max(0, ...runs(logs).filter((l) => now.getTime() - new Date(l.startedAt).getTime() <= RUN.spikeDays * DAY).map(longestRun));
  // No runs logged yet: start from this week's planned long run.
  const planned = plannedLongs(id, logs)[Math.min(index, weeks - 1)];
  const longest = logged || (typeof planned === 'number' ? planned : 30);
  const need = Math.ceil(raceMin / RUN.race.max);
  const grow = longest > 0 && longest < need ? Math.ceil(Math.log(need / longest) / Math.log(RUN.spike)) : 0;
  const weeksNeeded = Math.max(weeks - index, grow + 1);
  const date = at.raceDate ?? e.raceDate;
  const weeksLeft = date ? weeksTo(date, now) : null;
  return { weeksNeeded, weeksLeft, behind: weeksLeft === null ? 0 : Math.max(0, weeksNeeded - weeksLeft), ratio: longest ? raceMin / longest : Infinity, raceMin, longest };
}
