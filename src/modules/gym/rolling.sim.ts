// Simulation of the rolling programme: week after week with 2–6 gym days on fixed or irregular days, and
// checks of the rules it must keep. Used by rolling.test.ts (and handy for tuning the weights).
import type { Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { EX, type Muscle } from './exercises';
import { muscleTargets, notRecovered, rollingNext, volume } from './planner';
import { PROGRAM_BY_ID, type SessionTemplate } from './programs';

export const FAMILIES: Record<'press' | 'drag' | 'ben', Muscle[]> = {
  press: ['chest', 'triceps', 'front_delt', 'side_delt'], drag: ['lats', 'upper_back', 'biceps', 'rear_delt'], ben: ['quads', 'hamstrings', 'glutes', 'calves'],
};
const BIG: Muscle[] = ['chest', 'lats', 'upper_back', 'quads', 'hamstrings', 'glutes'];

/** Primary sets per muscle a session gives. */
export function gives(tpl: SessionTemplate): Partial<Record<Muscle, number>> {
  const v: Partial<Record<Muscle, number>> = {};
  for (const s of tpl.slots) for (const m of EX[s.ex]?.primary ?? []) v[m] = (v[m] ?? 0) + s.sets;
  return v;
}
const famOf = (v: Partial<Record<Muscle, number>>) => (Object.keys(FAMILIES) as (keyof typeof FAMILIES)[]).filter((f) => FAMILIES[f].reduce((a, m) => a + (v[m] ?? 0), 0) >= 3);

/** Sets on big muscles that are not recovered. */
const soreBig = (tpl: SessionTemplate, tired: Set<Muscle>) => { const g = gives(tpl); return BIG.reduce((a, m) => a + (tired.has(m) ? g[m] ?? 0 : 0), 0); };

export interface Violation { kind: string; detail: string }
export interface SimResult { weeks: number; sessions: number; violations: Violation[]; perWeek: { fam: Record<string, number>; vol: Partial<Record<Muscle, number>> }[] }

const DAY = 864e5;
/** Simple seeded random, so a failing run can be repeated. */
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

/**
 * Run the rolling programme for `weeks` weeks with `days` gym sessions a week. `pattern` = fixed weekdays
 * (0 = Monday), or 'random' for irregular days (different every week, sometimes back to back).
 */
export function simulate(days: number, weeks: number, pattern: number[] | 'random', goal: Profile['goals']['gym'] = 'muscle', seed = 1): SimResult {
  const r = rng(seed);
  const profile = {
    goals: { gym: goal, run: '5k', mobility: 'general' }, daysPerWeek: days + 3, gymDays: days, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: 'rolling', startedAt: '2026-01-05T10:00:00' }, run: { programId: '5k', startedAt: '2026-01-05' }, mobility: { programId: 'whole', startedAt: '2026-01-05' } },
    createdAt: '2026-01-05',
  } as Profile;
  const logs: SessionLog[] = [];
  const violations: Violation[] = [];
  const perWeek: SimResult['perWeek'] = [];
  const monday = new Date('2026-01-05T00:00:00').getTime();
  const T = muscleTargets({ profile, checkin: { date: '2026-01-05', feeling: 'okej', minutes: 60, place: 'gym' } });
  const min = (m: Muscle) => T.per[m]?.min ?? 0;
  for (let w = 0; w < weeks; w++) {
    const pick = pattern === 'random'
      ? [...Array(7).keys()].sort(() => r() - 0.5).slice(0, days).sort((a, b) => a - b)
      : pattern;
    const fam = { press: 0, drag: 0, ben: 0 };
    for (const d of pick) {
      const now = new Date(monday + (w * 7 + d) * DAY + (16 + Math.floor(r() * 4)) * 3600e3);
      const ctx: ModuleCtx = { profile, logs, tests: [], now, checkin: { date: now.toISOString().slice(0, 10), feeling: 'okej', minutes: 60, place: 'gym' } };
      const tired = new Set(notRecovered(ctx));
      const { tpl } = rollingNext(ctx, PROGRAM_BY_ID.rolling);
      // Rule 1: never big muscles that are not recovered when another session would avoid them.
      const best = Math.min(...PROGRAM_BY_ID.rolling.sessions.map((s) => soreBig(s, tired)));
      const got = soreBig(tpl, tired);
      if (got > best + 3) violations.push({ kind: 'återhämtning', detail: `v${w + 1} d${d}: ${tpl.title} ger ${got} set på muskler som inte är återhämtade (${[...tired].join(', ')}), bästa möjliga ${best}` });
      // Rule 2: not the same session twice in a row.
      const prev = logs[0];
      if (prev && prev.type === tpl.type) violations.push({ kind: 'samma pass', detail: `v${w + 1} d${d}: ${tpl.title} två gånger i rad` });
      famOf(gives(tpl)).forEach((f) => fam[f]++);
      logs.unshift({ id: `s${w}-${d}`, module: 'gym', type: tpl.type, title: tpl.title, startedAt: now.toISOString(), minutes: 55,
        data: { kind: 'strength', exercises: tpl.slots.filter((s) => EX[s.ex]).map((s) => ({ id: s.ex, name: EX[s.ex].name, sets: Array.from({ length: s.sets }, () => ({ kg: 40, reps: 10 })) })) } });
    }
    const vol = volume(logs, new Date(monday + w * 7 * DAY));
    const weekVol = Object.fromEntries(BIG.map((m) => [m, Math.round(vol[m] - (w + 1 < weeks ? 0 : 0))])) as Partial<Record<Muscle, number>>;
    perWeek.push({ fam, vol: weekVol });
    if (w === 0) continue; // the first week starts from nothing
    // With 2–3 sessions on back-to-back days, recovery has to win over balance (the app cannot know the next
    // day in advance), so balance is only required when the days allow it.
    const backToBack = pick.some((d, i) => i > 0 && d - pick[i - 1] === 1);
    if (days <= 3 && backToBack) continue;
    // Rule 3: each family twice a week when there are at least three sessions (once each with two).
    const need = days >= 3 ? 2 : 1;
    for (const [f, n] of Object.entries(fam)) if (n < need) violations.push({ kind: 'frekvens', detail: `v${w + 1} (${days} pass): ${f} bara ${n} gång(er)` });
    // Rule 4: big muscles not far below or above the weekly target.
    const thisWeek = volume(logs.filter((l) => new Date(l.startedAt).getTime() >= monday + w * 7 * DAY), new Date(monday + w * 7 * DAY));
    // Back = lats + upper back together (rows count as upper back, pulldowns as lats – both train the back).
    // Krav 4: each muscle's own minimum (scaled by goal and the time the sessions give).
    const groups: [string, number, number][] = [
      ['bröst', thisWeek.chest, min('chest')], ['rygg', thisWeek.lats + thisWeek.upper_back, min('lats') + min('upper_back')],
      ['framsida lår', thisWeek.quads, min('quads')], ['baksida lår', thisWeek.hamstrings, min('hamstrings')], ['säte', thisWeek.glutes, 0], // glutes have no target of their own
    ];
    for (const [name, v, t] of groups) {
      if (v < t * 0.5) violations.push({ kind: 'för lite volym', detail: `v${w + 1} (${days} pass): ${name} ${v} av ${t} set` });
      // Too much: over what is useful per week (about 20–25 hard sets per muscle) – not a multiple of the goal,
      // which for "maintain" is only the minimum dose.
      if (v > (name === 'rygg' ? 44 : name === 'säte' ? 30 : 22)) violations.push({ kind: 'för mycket volym', detail: `v${w + 1} (${days} pass): ${name} ${v} av ${t} set` });
    }
  }
  return { weeks, sessions: logs.length, violations, perWeek };
}

/** The schedules the test runs: fixed weekdays per number of gym days. */
export const SCHEDULES: Record<number, number[]> = { 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5] };
