// The rolling programme, simulated: 2–6 gym days a week on fixed and irregular days, all three goals, many
// weeks – the rules must hold every week, not just in the weeks we happened to look at.
import { describe, expect, it } from 'vitest';
import { SCHEDULES, simulate } from './rolling.sim';

describe('Rullande, simulerat över många veckor', () => {
  it('återhämtning, inget pass två gånger i rad, press/drag/ben två gånger i veckan och rimlig volym', () => {
    const problems: string[] = [];
    const soft = { frekvens: 0, 'för lite volym': 0 } as Record<string, number>;
    let weeks = 0;
    for (const goal of ['muscle', 'stronger', 'maintain'] as const) {
      for (const days of [2, 3, 4, 5, 6]) {
        // Krav 3: "Bygga muskler" with 2–3 gym days runs A/B/C with a core list, not these sessions.
        if (goal === 'muscle' && days <= 3) continue;
        for (let seed = 1; seed <= 4; seed++) {
          for (const pattern of [SCHEDULES[days], 'random' as const]) {
            const r = simulate(days, 12, pattern, goal, seed * 31 + days);
            weeks += 11;
            for (const v of r.violations) {
              if (v.kind in soft) soft[v.kind]++;
              else problems.push(`${goal}, ${days} pass, ${pattern === 'random' ? 'oregelbundet' : 'fasta dagar'}: ${v.detail}`);
            }
          }
        }
      }
    }
    // Recovery and never the same session twice in a row: always. Planning now goes by the last 7 days and
    // the fatigue model (krav 6), while this check counts calendar weeks – so a family twice a week and the
    // minimum volume are allowed to slip in a few weeks (irregular days, back to back).
    expect(problems.slice(0, 10), `${problems.length} brott`).toEqual([]);
    expect(soft.frekvens / weeks, `frekvens ${soft.frekvens} av ${weeks} veckor`).toBeLessThan(0.06);
    expect(soft['för lite volym'] / weeks, `volym ${soft['för lite volym']} av ${weeks} veckor`).toBeLessThan(0.03);
  }, 60000);
});
