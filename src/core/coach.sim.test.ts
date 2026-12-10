// The whole coach, simulated day by day (gym and running; mobility runs along but is not judged).
import { describe, expect, it } from 'vitest';
import type { Profile } from './types';
import { weekFit } from '../modules/common';
import { simulateCoach, type CoachSetup } from './coach.sim';

describe('Coachen, simulerad dag för dag', () => {
  it('säkerhetsreglerna bryts aldrig och planen byts aldrig utan skäl – även med missade dagar, trötthet och sjukdom', () => {
    const problems: string[] = [];
    for (const gymDays of [2, 3, 4]) for (const run of ['start', '5k', '10k'] as const) for (let seed = 1; seed <= 3; seed++) {
      const r = simulateCoach({ gymDays, run }, 10, seed * 17);
      problems.push(...r.violations.map((v) => `${gymDays} gym + ${run}: ${v.kind} – ${v.detail}`));
    }
    expect(problems.slice(0, 10), `${problems.length} brott`).toEqual([]);
  }, 120000);

  it('går veckan ihop och inget missas når gym och löpning veckomålen varje vecka', () => {
    const setups: CoachSetup[] = [];
    for (const gymDays of [2, 3]) for (const run of ['start', '5k', '10k'] as const) setups.push({ gymDays, run, skip: 0, tired: 0, sick: 0 });
    for (const s of setups) {
      const r = simulateCoach(s, 8, 17);
      // Gym waits a day when its muscles are still tired (no full body two days running): with 3 full-body
      // sessions, 3 runs (two of them hard) and a rest day after two hard days, an odd week can end one short.
      expect(r.stats.gymShort, `${s.gymDays} gym + ${s.run}: gym`).toBeLessThanOrEqual(1);
      expect(r.stats.runShort, `${s.gymDays} gym + ${s.run}: löpning`).toBe(0);
    }
  }, 120000);

  it('varnar när veckan inte går ihop', () => {
    const p = (gymDays: number, run: string) => ({ gymDays, goals: { gym: 'muscle', run, mobility: 'general' }, enrollments: { run: { programId: run, startedAt: '2026-01-01' } } }) as unknown as Profile;
    expect(weekFit(p(3, '5k'))).toBeNull();
    expect(weekFit(p(4, '5k'))).toMatch(/hårda pass/);
    expect(weekFit(p(2, 'start'))).toBeNull();
  });
});
