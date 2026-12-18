import { describe, expect, it } from 'vitest';
import { buildAiExport } from './aiExport';
import type { Profile, SessionLog } from './types';

describe('Export för AI-analys', () => {
  it('har profil, veckor, set per muskel, varje gymset, löppass med kilometertider och utveckling', () => {
    const profile = { goals: { gym: 'muscle', run: '10k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
      enrollments: { gym: { programId: 'fullbody', startedAt: '2026-11-02T10:00:00' }, run: { programId: '10k', startedAt: '2026-11-02T10:00:00' }, mobility: { programId: 'whole', startedAt: '2026-11-02T10:00:00' } },
      createdAt: '2026-11-01T10:00:00' } as unknown as Profile;
    const gym = (iso: string, kg: number): SessionLog => ({ id: iso, module: 'gym', type: 'full_a', title: 'Helkropp A', startedAt: iso, minutes: 55, feel: 2,
      data: { kind: 'strength', exercises: [{ id: 'bench', name: 'Bänkpress', sets: [{ kg, reps: 8, t0: 0, t1: 30_000 }, { kg, reps: 7, t0: 150_000, t1: 178_000 }], feel: 3, rir: 1, firstRir: 3, range: [6, 10] }, { id: 'db_row', name: 'Enarmsrodd', sets: [{ kg: 26, reps: 10 }], range: [8, 12] }] } });
    const logs: SessionLog[] = [
      gym('2026-12-01T17:00:00', 60), gym('2026-12-15T17:00:00', 65),
      { id: 'r1', module: 'run', type: 'intervals', title: '4 × 4 min', startedAt: '2026-12-16T17:00:00', minutes: 40, feel: 3,
        data: { kind: 'run', distanceKm: 6.2, splits: [330, 320, 300], intervals: [{ seconds: 240, meters: 900 }], zone: { green: 600, fast: 60, slow: 30 } } },
    ];
    const tests = [{ id: 'w', module: 'gym' as const, testId: 'bodyweight', value: 80, unit: 'kg', date: '2026-12-17T08:00:00' }];
    const weekly = [{ week: '2026-12-14', at: '2026-12-17T08:00:00', protein: 5, sleep: 'okej' as const }];
    const text = buildAiExport({ profile, logs, tests, weekly, now: new Date('2026-12-18T12:00:00'), checkin: { date: '2026-12-18', feeling: 'okej', minutes: 60, place: 'gym' } },
      [{ date: '2026-12-16', feeling: 'pigg', minutes: 60, place: 'gym' }], 4);
    for (const s of ['## Profil och program', '## Vecka för vecka', '## Set per muskel och vecka', '## Utveckling per övning', '## Gympass i detalj', '## Löppass i detalj', 'Bänkpress', '60×8, 60×7', 'km 1 5:30', '900 m', 'kg – en hantel', 'kg totalt, med stången', 'pigg 1', '1:a 3, sista 1', '30 s, 120 s till nästa', 'Kroppsvikt, medel senaste 7 dagarna: 80 kg', '2026-12-14: 5 dagar, sömn okej'])
      expect(text, s).toContain(s);
    expect(text).toMatch(/1RM först → senast/);
    expect(text).toMatch(/\+8 %/); // 60×8 → 65×8 estimated 1RM
  });
});
