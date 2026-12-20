// Simulation of the whole coach (gym and running; mobility runs along but is not judged): day after day
// the user opens the app and does what it suggests – sometimes tired, sometimes sick, sometimes skipping a
// day – and the rules are checked. Used by coach.sim.test.ts.
import type { Feeling, PlannedSession, Profile, SessionLog } from './types';
import type { ModuleCtx } from '../modules/types';
import { MODULE_LIST } from '../modules/registry';
import { coach } from './coach';
import { planWeek } from './week';
import { segStats } from '../modules/run/planner';

const DAY = 864e5;
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const dk = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export interface CoachViolation { kind: string; detail: string }
export interface CoachSetup { gymDays: number; run: 'start' | '5k' | '10k' | 'maintain'; trainingDays?: number[]; skip?: number; tired?: number; sick?: number }

/** A log as if the planned session was done as planned. */
function done(s: PlannedSession, at: Date, id: string): SessionLog {
  const c = s.content;
  const data = c.kind === 'strength'
    ? { kind: 'strength' as const, exercises: c.items.map((i) => ({ id: i.id, name: i.name, sets: Array.from({ length: i.sets }, () => ({ kg: i.kg ?? 0, reps: i.reps[0] })), range: i.reps })) }
    : c.kind === 'run' ? { kind: 'run' as const, distanceKm: Math.round(s.minutes / 6), segmentsDone: c.segments.length, ...segStats(c.segments) }
      : c.kind === 'mobility' ? { kind: 'mobility' as const, holdsDone: c.holds.length }
        : c.kind === 'circuit' ? { kind: 'circuit' as const, done: c.items.length, total: c.items.length } : undefined;
  return { id, module: s.module === 'rest' ? 'other' : s.module, type: s.type, title: s.title, startedAt: at.toISOString(), minutes: s.minutes, data, feel: 2 } as SessionLog;
}

export function simulateCoach(setup: CoachSetup, weeks: number, seed = 1) {
  const r = rng(seed);
  const profile = {
    goals: { gym: 'muscle', run: setup.run, mobility: 'general' }, daysPerWeek: setup.gymDays + 3, gymDays: setup.gymDays, places: ['gym'], homeEquipment: [],
    trainingDays: setup.trainingDays,
    enrollments: { gym: { programId: setup.gymDays <= 2 ? 'minimal' : setup.gymDays >= 4 ? 'upperlower' : 'fullbody', startedAt: '2026-01-05T08:00:00' }, run: { programId: setup.run, startedAt: '2026-01-05T08:00:00' }, mobility: { programId: 'whole', startedAt: '2026-01-05T08:00:00' } },
    createdAt: '2026-01-05',
  } as Profile;
  const logs: SessionLog[] = [];
  const plan: Record<string, string[]> = {};
  const violations: CoachViolation[] = [];
  const recent: { date: string; feeling: Feeling; minutes: number; place: 'gym' }[] = [];
  const monday = new Date('2026-01-05T00:00:00').getTime();
  const hardLegs = (l: SessionLog) => { const ld = MODULE_LIST.find((m) => m.id === l.module)?.load(l); return !!ld?.hard && (ld.legs ?? 0) >= 0.8; };
  const isHard = (l: SessionLog) => !l.type.startsWith('core') && !!MODULE_LIST.find((m) => m.id === l.module)?.load(l).hard;
  const isRun = (l: SessionLog) => l.module === 'run' && !['walk', 'bike'].includes(l.type);
  const stats = { weeks: 0, gymShort: 0, runShort: 0, changes: 0, unexplained: 0 };

  for (let day = 0; day < weeks * 7; day++) {
    const now = new Date(monday + day * DAY + 17 * 3600e3);
    const feeling: Feeling = r() < (setup.sick ?? 0.03) ? 'sjuk' : r() < (setup.tired ?? 0.1) ? 'trott' : 'okej';
    const checkin = { date: now.toISOString().slice(0, 10), feeling, minutes: 60, place: 'gym' as const };
    const ctx: ModuleCtx = { profile, logs, tests: [], now, checkin, recentCheckins: [...recent], plannedToday: plan[dk(now)] };
    const v = coach(ctx, MODULE_LIST);
    const p = v.primary;
    const label = `v${Math.floor(day / 7) + 1} ${['mån', 'tis', 'ons', 'tor', 'fre', 'lör', 'sön'][day % 7]}`;

    // Plan stability: yesterday's plan said gym/run today – a change needs a reason.
    const said = plan[dk(now)];
    if (said?.length && !said.includes(p.module)) {
      stats.changes++;
      const reason = feeling !== 'okej' || v.notes.some((n) => /dag efter dag|tre dagar|24 timmar|hårda dagar i rad|ingen löpning|valda träningsdagar|klara|väntar till/i.test(n.text));
      if (!reason) { stats.unexplained++; violations.push({ kind: 'planbyte utan skäl', detail: `${label}: planen sa ${said.join('+')}, coachen valde ${p.module} (${p.title})` }); }
    }

    // The user follows the suggestion – unless skipping the day.
    const skip = r() < (setup.skip ?? 0.1);
    if (!skip && p.module !== 'rest') {
      const log = done(p, now, `d${day}`);
      // Safety rules on what is done.
      if (feeling === 'sjuk' && p.module !== 'mobility') violations.push({ kind: 'tränar sjuk', detail: `${label}: ${p.title}` });
      if (feeling === 'trott' && isHard(log)) violations.push({ kind: 'hårt pass trött', detail: `${label}: ${p.title}` });
      const last24 = logs.filter((l) => now.getTime() - new Date(l.startedAt).getTime() < DAY);
      if (hardLegs(log) && last24.some(hardLegs)) violations.push({ kind: '24 timmar', detail: `${label}: ${p.title} efter ${last24.find(hardLegs)!.title}` });
      const ranOn = (k: number) => logs.some((l) => isRun(l) && dk(new Date(l.startedAt)) === dk(new Date(now.getTime() - k * DAY)));
      if (isRun(log) && ranOn(1) && ranOn(2)) violations.push({ kind: 'löpning tre dagar i rad', detail: `${label}: ${p.title}` });
      if (isRun(log) && ranOn(1) && isHard(log)) violations.push({ kind: 'hård löpning dagen efter löpning', detail: `${label}: ${p.title}` });
      const hardOn = (k: number) => logs.some((l) => isHard(l) && dk(new Date(l.startedAt)) === dk(new Date(now.getTime() - k * DAY)));
      if (isHard(log) && hardOn(1) && hardOn(2)) violations.push({ kind: 'tre hårda dagar i rad', detail: `${label}: ${p.title}` });
      logs.unshift(log);
    }
    recent.push(checkin);
    if (recent.length > 14) recent.shift();

    // Tonight's plan for the coming days (what the app shows and remembers).
    const after = { ...ctx, logs };
    const week = planWeek(after, MODULE_LIST, coach(after, MODULE_LIST));
    for (const d of week.days) if (!d.past && !d.today) plan[dk(d.date)] = d.planned;

    // End of the week: were the weekly targets met (when nothing stopped them)?
    if (day % 7 === 6 && day >= 7) {
      stats.weeks++;
      const from = monday + (day - 6) * DAY;
      const wk = logs.filter((l) => new Date(l.startedAt).getTime() >= from);
      const gym = wk.filter((l) => l.module === 'gym' && !l.type.startsWith('core')).length;
      const run = wk.filter(isRun).length;
      const runTarget = MODULE_LIST.find((m) => m.id === 'run')!.weekly({ ...after, now }).target;
      if (gym < setup.gymDays) stats.gymShort++;
      if (run < runTarget) stats.runShort++;
    }
  }
  return { violations, stats };
}
