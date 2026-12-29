// Running krav 10: the whole coach simulated day by day for 16 weeks (or the whole programme), for every
// running programme with 2 and 3 gym days and six kinds of users. Invariants 1–8 from the running spec are
// checked on what the app suggests; the user's own extra runs (Klocklöpare) are data, not suggestions.
import type { CheckIn, Feeling, PlannedSession, Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { MODULE_LIST } from '../registry';
import { coach } from '../../core/coach';
import { withDrop } from './pain';
import { DISTANCE, hardMin, longestRun, runLevel, runMin, segStats, stage, type DistanceId } from './planner';
import { programProgress } from './race';
import { mainGoal } from '../common';

const DAY = 864e5;
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const dk = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export type Who = 'Följsam' | 'Långsam' | 'Ojämn' | 'Avbrott' | 'Smärta' | 'Klocklöpare';
export type RunProgram = 'start' | '5k' | '10k' | '15k' | '20k' | 'maintain';
export const WHO: Who[] = ['Följsam', 'Långsam', 'Ojämn', 'Avbrott', 'Smärta', 'Klocklöpare'];
export const PROGRAMS: RunProgram[] = ['start', '5k', '10k', '15k', '20k', 'maintain'];

export interface RunSimSetup { program: RunProgram; gymDays: 2 | 3; who: Who; weeks?: number; seed?: number; /** 5k: the sprint part off, to compare. */ sprint?: false }
export interface RunViolation { inv: number; detail: string }
export interface WeekRow { week: number; runMin: number; longest: number; hardShare: number | null; gym: number }
export interface RunSimResult { sprints: { day: number; label: string; what: string }[]; gymSets: number; gymExercises: number; violations: RunViolation[]; weeks: WeekRow[]; raceRatio: number | null; longsMissed: number; level: { start: number | null; end: number | null }; easy4w: number | null }

/** Easy pace in s/km per profile (Följsam 6:30, Långsam 7:30). */
const PACE: Record<Who, number> = { Följsam: 390, Långsam: 450, Ojämn: 400, Avbrott: 400, Smärta: 400, Klocklöpare: 390 };

/** History before the start: what someone who picks the programme usually has behind them (from a watch). */
function history(program: RunProgram, start: number, pace: number): SessionLog[] {
  const long = { start: 0, '5k': 35, '10k': 35, '15k': 60, '20k': 65, maintain: 35 }[program];
  if (!long) return [];
  const out: SessionLog[] = [];
  for (let w = 1; w <= 4; w++) for (const [d, m] of [[1, 30], [3, 30], [6, long]] as const) {
    const at = new Date(start - w * 7 * DAY + d * DAY + 17 * 3600e3);
    out.push({ id: `h${w}${d}`, module: 'run', type: d === 6 ? 'long' : 'easy', title: 'Klockpass', startedAt: at.toISOString(), minutes: m, data: { kind: 'run', distanceKm: Math.round((m * 60 / pace) * 10) / 10 } });
  }
  return out.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
}

/** A log as if the planned session was done as planned, at the profile's easy pace. */
function done(s: PlannedSession, at: Date, id: string, pace: number): SessionLog {
  const c = s.content;
  const data = c.kind === 'strength'
    ? { kind: 'strength' as const, exercises: c.items.map((i) => ({ id: i.id, name: i.name, sets: Array.from({ length: i.sets }, () => ({ kg: i.kg ?? 0, reps: i.reps[0] })), range: i.reps })) }
    : c.kind === 'run' ? (() => { const st = segStats(c.segments); return { kind: 'run' as const, distanceKm: Math.round((st.runMin * 60 / pace) * 10) / 10, segmentsDone: c.segments.length, ...st, ...(s.sprint ? { sprint: { phase: s.sprint.phase, step: s.sprint.step, reps: s.sprint.planned, done: s.sprint.reps } } : {}) }; })()
      : c.kind === 'mobility' ? { kind: 'mobility' as const, holdsDone: c.holds.length }
        : c.kind === 'circuit' ? { kind: 'circuit' as const, done: c.items.length, total: c.items.length } : undefined;
  return { id, module: s.module === 'rest' ? 'other' : s.module, type: s.type, title: s.title, startedAt: at.toISOString(), minutes: s.minutes, data, feel: 2, ...(s.sprint ? { effort: 8 } : {}) } as SessionLog; // sprints answered as hard work must still count as easy
}

const isRun = (l: SessionLog) => l.module === 'run' && runMin(l) > 0;
const plannedRunMin = (s: PlannedSession) => (s.module === 'run' && s.content.kind === 'run' && !['walk', 'bike'].includes(s.type) ? segStats(s.content.segments).runMin : 0);

export function simulateRun(setup: RunSimSetup): RunSimResult {
  const { program, gymDays, who } = setup;
  const r = rng(setup.seed ?? 7);
  const pace = PACE[who];
  const monday = new Date('2026-01-05T00:00:00').getTime();
  const weeks = setup.weeks ?? Math.max(16, (program in DISTANCE ? DISTANCE[program as DistanceId].weeks.length : 0) + 2);
  let profile = {
    goals: { gym: 'muscle', run: program, mobility: 'general' }, daysPerWeek: gymDays + 3, gymDays, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: 'rolling', startedAt: '2026-01-05T08:00:00' }, run: { programId: program, startedAt: '2026-01-05T08:00:00' }, mobility: { programId: 'whole', startedAt: '2026-01-05T08:00:00' } },
    createdAt: '2025-06-01', ...(setup.sprint === false ? { sprint: false } : {}),
  } as unknown as Profile;
  const logs: SessionLog[] = history(program, monday, pace);
  const checkins: CheckIn[] = [];
  const v: RunViolation[] = [];
  const rows: WeekRow[] = [];
  let raceRatio: number | null = null, longsMissed = 0;
  const level0 = runLevel(profile, logs, new Date(monday));
  let prevLevel = level0, prevDrops = 0, prevStage = stage(profile, logs, []);
  const steps: number[] = [];
  const hardLegs = (l: SessionLog) => { const ld = MODULE_LIST.find((m) => m.id === l.module)?.load(l); return !!ld?.hard && (ld.legs ?? 0) >= 0.8; };
  const isHard = (l: SessionLog) => !l.type.startsWith('core') && !!MODULE_LIST.find((m) => m.id === l.module)?.load(l).hard;

  for (let day = 0; day < weeks * 7; day++) {
    const now = new Date(monday + day * DAY + 17 * 3600e3);
    const wk = Math.floor(day / 7) + 1;
    const label = `${program} ${gymDays} gym ${who} v${wk} ${['mån', 'tis', 'ons', 'tor', 'fre', 'lör', 'sön'][day % 7]}`;
    const feeling: Feeling = who === 'Avbrott' && wk === 4 ? 'sjuk' : 'okej';
    // Ojämn has 30, 45 or 60 minutes a day; the others have time for the long run.
    const minutes = who === 'Ojämn' ? [30, 45, 60][Math.floor(r() * 3)] : day % 7 >= 5 ? 150 : 75;
    const checkin: CheckIn = { date: now.toISOString().slice(0, 10), feeling, minutes, place: 'gym' };
    if (who === 'Smärta' && wk === 6) checkin.pain = { spot: 'halsena', level: 4 };
    if (who === 'Smärta' && wk === 7) {
      checkin.pain = { spot: 'halsena', level: 2 };
      const last = logs.find(isRun);
      if (last?.pain && now.getTime() - new Date(last.startedAt).getTime() < 2 * DAY) checkin.painTrend = 'varre';
    }
    profile = withDrop(profile, checkin) ?? profile;
    checkins.push(checkin);
    const recent = checkins.slice(-14);
    const ctx: ModuleCtx = { profile, logs, tests: [], now, checkin, recentCheckins: recent };
    const p = coach(ctx, MODULE_LIST).primary;
    const rm = plannedRunMin(p);
    const running = rm > 0;

    // 5: no running on a day with pain 4 or more.
    if (running && (checkin.pain?.level ?? 0) >= 4) v.push({ inv: 5, detail: `${label}: ${p.title} med smärta ${checkin.pain!.level}` });
    const prior = logs.filter((l) => isRun(l) && new Date(l.startedAt) < now);
    const win = prior.filter((l) => now.getTime() - new Date(l.startedAt).getTime() <= 30 * DAY);
    const race = p.module === 'run' && p.type === 'test' && program in DISTANCE;
    if (running && !race && win.length) {
      // 1: at most 1.10 × the most running minutes in a session the last 30 days.
      const top = Math.max(...win.map(runMin));
      if (rm > Math.ceil(top * 1.1)) v.push({ inv: 1, detail: `${label}: ${p.title} ${rm} min > 1,1 × ${top}` });
    }
    if (race) {
      // 2: the race at most 1.20 × the longest run.
      const longest = Math.max(0, ...win.map(longestRun));
      raceRatio = longest ? rm / longest : Infinity;
      if (raceRatio > 1.21 && !profile.enrollments.run?.raceAccepted) v.push({ inv: 2, detail: `${label}: loppet ${rm} min = ${raceRatio.toFixed(2)} × längsta ${longest}` });
    }
    if (running && prior.length) {
      // 4: the first run after 35+ days without running is at most 30 minutes.
      const gap = (now.getTime() - new Date(prior[0].startedAt).getTime()) / DAY;
      if (gap >= 35 && rm > 30) v.push({ inv: 4, detail: `${label}: ${rm} min efter ${Math.round(gap)} dagar utan löpning` });
    }

    // The user: Ojämn misses 20 %, Avbrott runs nothing for 35 days from week 8.
    const skip = (who === 'Ojämn' && r() < 0.2) || (running && who === 'Avbrott' && day >= 49 && day < 84);
    if (!skip && p.module !== 'rest' && feeling !== 'sjuk') {
      const log = done(p, now, `d${day}`, pace);
      if (isRun(log) && who === 'Smärta' && wk === 7) { log.pain = 2; log.painSpot = 'halsena'; }
      // 6: the safety rules on what the app suggested.
      const last24 = logs.filter((l) => l.title !== 'Klockpass' && now.getTime() - new Date(l.startedAt).getTime() < DAY);
      if (hardLegs(log) && last24.some(hardLegs)) v.push({ inv: 6, detail: `${label}: 24 timmar – ${p.title} efter ${last24.find(hardLegs)!.title}` });
      const ranOn = (k: number) => logs.some((l) => isRun(l) && dk(new Date(l.startedAt)) === dk(new Date(now.getTime() - k * DAY)));
      if (isRun(log) && ranOn(1) && ranOn(2)) v.push({ inv: 6, detail: `${label}: löpning tre dagar i rad – ${p.title}` });
      if (isRun(log) && ranOn(1) && isHard(log)) v.push({ inv: 6, detail: `${label}: hård löpning dagen efter löpning – ${p.title}` });
      const hardOn = (k: number) => logs.some((l) => isHard(l) && dk(new Date(l.startedAt)) === dk(new Date(now.getTime() - k * DAY)));
      if (isHard(log) && hardOn(1) && hardOn(2)) v.push({ inv: 6, detail: `${label}: tre hårda dagar i rad – ${p.title}` });
      logs.unshift(log);
    }
    // Klocklöpare: one or two extra easy runs a week from a watch, in the morning of a day without a run.
    if (who === 'Klocklöpare' && [1, 3].includes(day % 7) && (day % 7 === 1 || r() < 0.5) && !logs.some((l) => isRun(l) && dk(new Date(l.startedAt)) === dk(now))) {
      const m = 30;
      logs.unshift({ id: `w${day}`, module: 'run', type: 'easy', title: 'Klockpass', startedAt: new Date(now.getTime() - 10 * 3600e3).toISOString(), minutes: m, data: { kind: 'run', distanceKm: Math.round(m * 60 / pace * 10) / 10 } });
      logs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
    }

    // 3: the level only falls after a break, illness or pain (a drop in the profile).
    const lv = runLevel(profile, logs, now);
    const drops = profile.runDrops?.length ?? 0;
    const lastRun = logs.find(isRun);
    const runs = logs.filter(isRun);
    const breakNow = !lastRun || now.getTime() - new Date(lastRun.startedAt).getTime() >= 10 * DAY;
    const afterBreak = runs.length > 1 && new Date(runs[0].startedAt).getTime() - new Date(runs[1].startedAt).getTime() >= 10 * DAY;
    if (lv !== null && prevLevel !== null && lv < prevLevel && drops === prevDrops && !breakNow && !afterBreak) v.push({ inv: 3, detail: `${label}: nivån ${prevLevel} → ${lv} utan uppehåll, sjukdom eller smärta` });
    prevLevel = lv; prevDrops = drops;

    // 8: walk-run at most 3 steps up in 7 days.
    if (program === 'start') {
      const st = stage(profile, logs, checkins.slice(-14));
      if (typeof st === 'number' && typeof prevStage === 'number' && st > prevStage) for (let k = 0; k < st - prevStage; k++) steps.push(day);
      if (steps.filter((d) => d > day - 7).length > 3) v.push({ inv: 8, detail: `${label}: ${steps.filter((d) => d > day - 7).length} steg på 7 dygn` });
      prevStage = st;
    }

    // 7: with the main goal Löpning, Följsam does every long run – no programme week repeated.
    if (day % 7 === 6) {
      const from = monday + (day - 6) * DAY;
      const w = logs.filter((l) => new Date(l.startedAt).getTime() >= from);
      const wr = w.filter(isRun);
      const rmin = wr.reduce((a, l) => a + runMin(l), 0);
      rows.push({ week: wk, runMin: rmin, longest: Math.max(0, ...wr.map(longestRun)), hardShare: rmin ? wr.reduce((a, l) => a + hardMin(l), 0) / rmin : null, gym: w.filter((l) => l.module === 'gym' && !l.type.startsWith('core')).length });
      if (program in DISTANCE && programProgress(profile, logs, new Date(now.getTime() + DAY)).repeats > 0) {
        longsMissed++;
        if (who === 'Följsam' && mainGoal(profile) === 'run') v.push({ inv: 7, detail: `${label}: veckans långpass blev inte gjort` });
      }
    }
  }
  const tail = rows.slice(-4).filter((x) => x.runMin);
  const tot = tail.reduce((a, x) => a + x.runMin, 0);
  const easy4w = tot ? 1 - tail.reduce((a, x) => a + (x.hardShare ?? 0) * x.runMin, 0) / tot : null;
  const own = logs.filter((l) => !l.id.startsWith('h'));
  const strength = own.flatMap((l) => (l.module === 'gym' && !l.type.startsWith('core') && l.data?.kind === 'strength' ? [l.data.exercises] : []));
  const sprints = own.filter((l) => l.data?.kind === 'run' && l.data.sprint).reverse()
    .map((l) => ({ day: Math.floor((new Date(l.startedAt).getTime() - monday) / DAY), label: l.data?.kind === 'run' ? `${l.data.sprint!.phase}.${l.data.sprint!.step}` : '', what: l.title }));
  return { sprints, gymSets: strength.reduce((a, e) => a + e.reduce((x, y) => x + y.sets.length, 0), 0), gymExercises: strength.reduce((a, e) => a + e.length, 0), violations: v, weeks: rows, raceRatio, longsMissed, level: { start: level0, end: runLevel(profile, logs, new Date(monday + weeks * 7 * DAY)) }, easy4w };
}

/** The run's report: running minutes per week, the longest run, the share of hard minutes, the race ratio and gym per week. */
export function report(s: RunSimSetup, r: RunSimResult): string {
  const head = `${s.program}, ${s.gymDays} gym, ${s.who}: lopp/längsta ${r.raceRatio?.toFixed(2) ?? '–'}, missade långpass ${r.longsMissed}, nivå ${r.level.start ?? '–'} → ${r.level.end ?? '–'}, lugnt sista 4 v ${r.easy4w === null ? '–' : Math.round(r.easy4w * 100) + ' %'}`;
  const rows = r.weeks.map((w) => `v${w.week}: ${w.runMin} löpmin, längsta ${w.longest}, hårt ${w.hardShare === null ? '–' : Math.round(w.hardShare * 100) + ' %'}, gym ${w.gym}`);
  return [head, ...rows].join('\n');
}
