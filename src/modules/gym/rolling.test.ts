// The rolling programme, simulated: 2–6 gym days a week on fixed and irregular days, all three goals, many
// weeks – the rules must hold every week, not just in the weeks we happened to look at.
import { describe, expect, it } from 'vitest';
import { SCHEDULES, simulate } from './rolling.sim';

describe('Rullande, simulerat över många veckor', () => {
  it('återhämtning, inget pass två gånger i rad, press/drag/ben två gånger i veckan och rimlig volym', () => {
    const problems: string[] = [];
    for (const goal of ['muscle', 'stronger', 'maintain'] as const) {
      for (const days of [2, 3, 4, 5, 6]) {
        for (let seed = 1; seed <= 4; seed++) {
          for (const pattern of [SCHEDULES[days], 'random' as const]) {
            const r = simulate(days, 12, pattern, goal, seed * 31 + days);
            problems.push(...r.violations.map((v) => `${goal}, ${days} pass, ${pattern === 'random' ? 'oregelbundet' : 'fasta dagar'}: ${v.detail}`));
          }
        }
      }
    }
    expect(problems.slice(0, 10), `${problems.length} brott`).toEqual([]);
  }, 60000);
});
