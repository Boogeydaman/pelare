// Kravspec för löpdelen: acceptance tests per requirement.
import { describe, expect, it } from 'vitest';
import type { Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { guard, next, runLevel, runMin, segStats } from './planner';

const DAY = 864e5;
const NOW = new Date('2026-11-20T17:00:00');
const ago = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString();
const profile = (programId: string, extra: Partial<Profile> = {}): Profile => ({
  goals: { gym: 'muscle', run: programId, mobility: 'general' }, daysPerWeek: 5, places: ['gym'], homeEquipment: [],
  enrollments: { run: { programId, startedAt: ago(20) } }, createdAt: ago(200), ...extra,
} as unknown as Profile);
const log = (daysAgo: number, type: string, run: number, longest = run, at = NOW): SessionLog => ({
  id: Math.random().toString(36), module: 'run', type, title: type, startedAt: new Date(at.getTime() - daysAgo * DAY).toISOString(),
  minutes: run + 5, feel: 2, data: { kind: 'run', segmentsDone: 3, runMin: run, longestRun: longest },
});
const ctx = (p: Profile, logs: SessionLog[], now = NOW, minutes = 60): ModuleCtx => ({
  profile: p, logs, tests: [], now, checkin: { date: now.toISOString().slice(0, 10), feeling: 'okej', minutes, place: 'gym' },
});
const running = (s: ReturnType<typeof next>) => (s.content.kind === 'run' ? segStats(s.content.segments).runMin : 0);

describe('Krav 1: skadevakten räknar löpminuter', () => {
  it('ett gå-spring-pass med 15 min löpning och 25 min gång räknas som 15 löpminuter', () => {
    const segs = [...Array.from({ length: 5 }, () => [{ label: 'Spring', seconds: 180, effort: 'lugnt' as const }, { label: 'Gå', seconds: 300, effort: 'gå' as const }]).flat()];
    expect(segStats(segs).runMin).toBe(15);
    expect(runMin({ ...log(1, 'walkrun', 15), minutes: 40 })).toBe(15);
  });

  it('pass loggade från en klocka räknas helt som löpning, gamla app-pass utan gång in och ut', () => {
    const watch: SessionLog = { id: 'w', module: 'run', type: 'easy', title: 'x', startedAt: ago(2), minutes: 40, data: { kind: 'run', distanceKm: 6 } };
    expect(runMin(watch)).toBe(40);
    expect(runMin({ ...watch, data: { kind: 'run', segmentsDone: 3 } })).toBe(35);
    expect(guard(profile('5k'), [watch], NOW).maxMin).toBe(44);
  });

  it('20 km-programmet efter 35 dagar utan löpning: högst 30 minuter först', () => {
    const logs = [log(35, 'long', 90), log(38, 'easy', 45), log(42, 'long', 85)];
    const g = guard(profile('20k'), logs, NOW);
    expect(g.restart).toBe(true);
    expect(g.maxMin).toBe(30);
    const s = next(ctx(profile('20k'), logs));
    expect(running(s)).toBeLessThanOrEqual(30);
  });

  it('kort historik efter uppehåll: hälften av längsta, minst 15', () => {
    const g = guard(profile('5k'), [log(40, 'easy', 20)], NOW);
    expect(g.maxMin).toBe(15);
  });

  it('långpasset växer från längsta lugna löpning – ett intervallpass driver inte upp det', () => {
    // Longest easy 30; an interval session of 40 running minutes raises the guard but not the long run.
    const logs = [log(1, 'intervals', 40, 10), log(3, 'easy', 25), log(8, 'long', 30), log(10, 'easy', 25)];
    const s = next(ctx(profile('5k'), logs));
    expect(s.type).toBe('long');
    expect(running(s)).toBe(33);
  });
});

describe('Krav 2: volymen krymper inte av sig själv', () => {
  it('nivån sjunker inte när långpasset skjuts upp, men av ett uppehåll och av runDrops', () => {
    const logs = [log(30, 'long', 36), log(33, 'easy', 25), log(26, 'easy', 25)];
    // Five weeks later, only easy runs since: the level is still 10 % over the long run.
    const later = [...logs, ...[1, 4, 8, 11, 15, 18, 22].map((d) => log(d, 'easy', 25))];
    expect(runLevel(profile('5k'), later, NOW)).toBe(39);
    // A break of 10+ days lowers it 20 %.
    expect(runLevel(profile('5k'), logs, NOW)).toBe(Math.floor(36 * 0.8 * 1.1));
    // So does illness or pain.
    expect(runLevel(profile('5k', { runDrops: [ago(2)] }), later, NOW)).toBe(Math.floor(36 * 0.8 * 1.1));
  });

  it('Snabbare 5 km: de lugna rundorna krymper inte när långpasset skjuts upp tre veckor i rad', () => {
    const start = new Date('2026-10-05T17:00:00');
    let logs: SessionLog[] = [log(3, 'long', 36, 36, start), log(5, 'easy', 25, 25, start), log(1, 'intervals', 30, 10, start)];
    const easies: number[] = [];
    for (let day = 0; day < 28; day++) {
      const now = new Date(start.getTime() + day * DAY);
      if (now.getDay() !== 2 && now.getDay() !== 5) continue;
      // Only 30 minutes on these days: the long run never fits.
      const s = next(ctx(profile('5k', { enrollments: { run: { programId: '5k', startedAt: '2026-09-01' } } } as Partial<Profile>), logs, now, 30));
      if (s.type === 'easy') easies.push(running(s));
      const st = s.content.kind === 'run' ? segStats(s.content.segments) : { runMin: 0, longestRun: 0 };
      logs = [{ ...log(0, s.type, st.runMin, st.longestRun, now) }, ...logs];
    }
    expect(easies.length).toBeGreaterThan(2);
    expect(Math.min(...easies)).toBeGreaterThanOrEqual(easies[0]);
  });

  it('Underhåll: vald längd 40 min är kvar efter 16 veckor, och varje vecka har ett pass med fart', () => {
    const start = new Date('2026-06-01T17:00:00');
    const p = profile('maintain', { runEasyMin: 40, enrollments: { run: { programId: 'maintain', startedAt: '2026-05-01' } } } as Partial<Profile>);
    let logs: SessionLog[] = [log(3, 'easy', 40, 40, start)];
    for (let wk = 0; wk < 16; wk++) {
      const types: string[] = [];
      const easyLen: number[] = [];
      for (const d of [1, 4]) {
        const now = new Date(start.getTime() + (wk * 7 + d) * DAY);
        const s = next(ctx(p, logs, now));
        types.push(s.type);
        if (s.type === 'easy') easyLen.push(running(s));
        const st = s.content.kind === 'run' ? segStats(s.content.segments) : { runMin: 0, longestRun: 0 };
        logs = [log(0, s.type, st.runMin, st.longestRun, now), ...logs];
      }
      expect(types.some((t) => ['strides', 'intervals', 'tempo'].includes(t)), `vecka ${wk + 1}: ${types}`).toBe(true);
      for (const m of easyLen) expect(m, `vecka ${wk + 1}`).toBe(40);
    }
  });
});
