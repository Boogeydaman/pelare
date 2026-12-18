// Simulation of real gym sessions over many weeks: the programme picks the session, build() makes it
// (exercise choice, time fit, extra sets) and the user does exactly what was planned. Measures what the
// user actually gets: how many different exercises, how often each comes back (needed to progress) and
// the weekly sets per muscle against the target. Used by gym tests and for tuning.
import type { Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { MUSCLES, type Muscle } from './exercises';
import { build, muscleTargets, nextTemplate, programOf, volume } from './planner';

export interface SessionSim {
  sessions: number;
  exercises: number; // different exercises over the measured weeks
  once: number; // of them done only once
  perWeek: Record<Muscle, number>; // average weekly sets (primary 1, secondary 0.5)
  under: Muscle[]; // muscles under their minimum on average (krav 4)
  target: Partial<Record<Muscle, { min: number; goal: number }>>;
  setsPerSession: number;
  maxMinutes: number; // the longest planned session
}

export function simulateSessions(programId: string, days: number[], weeks: number, minutes = 60, measureFrom = 2): SessionSim {
  const profile = { goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: days.length + 3, gymDays: days.length, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId, startedAt: '2026-01-05T08:00:00' } }, createdAt: '2026-01-01T08:00:00' } as unknown as Profile;
  const logs: SessionLog[] = [];
  const monday = new Date('2026-01-05T00:00:00').getTime();
  const measured: SessionLog[] = [];
  let maxMinutes = 0;
  for (let w = 0; w < weeks; w++) for (const d of days) {
    const now = new Date(monday + (w * 7 + d) * 864e5 + 17 * 3600e3);
    const ctx: ModuleCtx = { profile, logs, tests: [], now, checkin: { date: now.toISOString().slice(0, 10), feeling: 'okej', minutes, place: 'gym' } };
    const { tpl } = nextTemplate(ctx, programOf(profile));
    const p = build(ctx, tpl);
    if (p.content.kind !== 'strength') continue;
    maxMinutes = Math.max(maxMinutes, p.minutes);
    const log: SessionLog = { id: `s${w}-${d}`, module: 'gym', type: tpl.type, title: tpl.title, startedAt: now.toISOString(), minutes: p.minutes,
      data: { kind: 'strength', exercises: p.content.items.map((i) => ({ id: i.id, name: i.name, sets: Array.from({ length: i.sets }, () => ({ kg: i.kg ?? 0, reps: i.target ?? i.reps[0] })), feel: 2 as const, range: i.reps })) } };
    logs.unshift(log);
    if (w >= measureFrom) measured.push(log);
  }
  const count = new Map<string, number>();
  for (const l of measured) if (l.data?.kind === 'strength') for (const e of l.data.exercises) count.set(e.id, (count.get(e.id) ?? 0) + 1);
  const n = weeks - measureFrom;
  const total = volume(measured, new Date(0));
  const perWeek = Object.fromEntries(MUSCLES.map((m) => [m, Math.round((total[m] / n) * 10) / 10])) as Record<Muscle, number>;
  const target = muscleTargets({ profile, checkin: { date: '2026-01-05', feeling: 'okej', minutes, place: 'gym' } }).per;
  return {
    maxMinutes, sessions: measured.length, exercises: count.size, once: [...count.values()].filter((c) => c === 1).length, perWeek, target,
    under: MUSCLES.filter((m) => target[m] && perWeek[m] < target[m]!.min),
    setsPerSession: Math.round(measured.reduce((a, l) => a + (l.data?.kind === 'strength' ? l.data.exercises.reduce((b, e) => b + e.sets.length, 0) : 0), 0) / Math.max(1, measured.length) * 10) / 10,
  };
}
export const fmtSim = (s: SessionSim) => `${s.sessions} pass, ${s.setsPerSession} set/pass, ${s.exercises} övningar (${s.once} bara en gång); under minimum: ${s.under.join(', ')}\n  ${Object.entries(s.perWeek).filter(([m]) => !['abs', 'forearms', 'traps'].includes(m)).map(([m, v]) => `${m} ${v}`).join(' · ')}`;
