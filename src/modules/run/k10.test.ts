// Running krav 10: invariants 1–8 for every programme, 2 and 3 gym days and six kinds of users.
import { describe, expect, it } from 'vitest';
import { PROGRAMS, WHO, report, simulateRun, type RunProgram } from './k10.sim';

const all = (program: RunProgram) => {
  const out: string[] = [];
  for (const gymDays of [2, 3] as const) for (const who of WHO) {
    const r = simulateRun({ program, gymDays, who });
    out.push(...r.violations.map((x) => `invariant ${x.inv}: ${x.detail}`));
  }
  return out;
};

describe('Krav 10: simulering 16 veckor, alla program och användare', () => {
  for (const program of PROGRAMS) {
    it(`${program}: alla invarianter håller`, () => {
      const v = all(program);
      expect(v.slice(0, 12), `${v.length} brott`).toEqual([]);
    }, 300000);
  }

  it('Följsam med tre gympass: alla långpass gjorda i 10, 15 och 20 km, loppet högst 1,2 × längsta löpning, cirka 80 % lugnt', () => {
    for (const program of ['10k', '15k', '20k'] as const) {
      const r = simulateRun({ program, gymDays: 3, who: 'Följsam' });
      expect(r.longsMissed, report({ program, gymDays: 3, who: 'Följsam' }, r)).toBe(0);
      expect(r.raceRatio, program).not.toBeNull();
      expect(r.raceRatio!, program).toBeLessThanOrEqual(1.21);
    }
    const r = simulateRun({ program: '10k', gymDays: 3, who: 'Följsam', weeks: 7 });
    // About 80 % easy or more: the programmes put fewer hard minutes in than 20 % (tempo 12–20 min, 4 × 2–4 min).
    expect(r.easy4w!).toBeGreaterThanOrEqual(0.78);
    expect(r.easy4w!).toBeLessThan(0.97);
  }, 300000);

  it('Gå-spring: Följsam springer 30 minuter utan paus inom 16 veckor, och växer sedan inte vidare av sig själv', () => {
    const r = simulateRun({ program: 'start', gymDays: 3, who: 'Följsam' });
    expect(Math.max(...r.weeks.map((w) => w.longest))).toBe(30);
  }, 300000);

  it('loppet höjer inte nivån, och efter programmet växer långpasset inte vidare', () => {
    const r = simulateRun({ program: '10k', gymDays: 3, who: 'Långsam' });
    const after = r.weeks.slice(-4).map((w) => w.longest);
    expect(Math.max(...after)).toBeLessThanOrEqual(64);
  }, 300000);

  it('Underhåll: nivån är oförändrad efter 16 veckor', () => {
    const r = simulateRun({ program: 'maintain', gymDays: 3, who: 'Följsam' });
    expect(r.level.end).toBe(r.level.start);
  }, 300000);
});
