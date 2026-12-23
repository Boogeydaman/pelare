import { describe, expect, it } from 'vitest';
import type { Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { gym } from './index';
import { FINISHER, absPlan, absStatus, askAbs } from './finisher';

const NOW = new Date('2026-12-23T18:00:00');
const profile = { goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
  enrollments: { gym: { programId: 'rolling', startedAt: '2026-11-02T10:00:00' } }, createdAt: '2026-11-01' } as unknown as Profile;
const ctx = (logs: SessionLog[] = [], place: 'gym' | 'home' = 'gym'): ModuleCtx => ({ profile, logs, tests: [], now: NOW, checkin: { date: '2026-12-23', feeling: 'okej', minutes: 60, place } });
const abs = (day: number, kg: number, reps: number[]): SessionLog => ({ id: `a${day}`, module: 'gym', type: FINISHER, title: 'Magpass', startedAt: new Date(2026, 11, day, 18).toISOString(), minutes: 9,
  data: { kind: 'strength', exercises: [{ id: 'cable_crunch', name: 'Crunch i kabel', range: [10, 15], place: 'gym', rir: 2, sets: reps.map((r) => ({ kg, reps: r })) }] } });
const items = (c: ModuleCtx) => { const p = absPlan(c); return p.content.kind === 'strength' ? p.content.items : []; };

describe('Magpass efter passet', () => {
  it('frågas efter gym, löpning och rörlighet, en gång per dag, men inte i rehab, efter bålpass eller när det är av', () => {
    for (const s of [{ module: 'gym', type: 'full_a' }, { module: 'run', type: 'easy' }, { module: 'mobility', type: 'full' }]) expect(askAbs(profile, [], NOW, s, false)).toBe(true);
    for (const s of [{ module: 'gym', type: 'core_a' }, { module: 'gym', type: 'hip1_a' }, { module: 'rest', type: 'rest' }]) expect(askAbs(profile, [], NOW, s, false)).toBe(false);
    expect(askAbs(profile, [], NOW, { module: 'run', type: 'easy' }, true)).toBe(false);
    expect(askAbs({ ...profile, absAsk: false }, [], NOW, { module: 'run', type: 'easy' }, false)).toBe(false);
    expect(askAbs(profile, [abs(23, 30, [12])], NOW, { module: 'run', type: 'easy' }, false)).toBe(false);
  });
  it('crunch i kabel och benlyft, tre set var, och utan kabel en övning som går hemma', () => {
    expect(items(ctx()).map((i) => [i.id, i.sets])).toEqual([['cable_crunch', 3], ['lying_leg_raise', 3]]);
    expect(items(ctx([], 'home')).map((i) => i.id)).toEqual(['hollow', 'lying_leg_raise']);
  });
  it('vikten i crunchen följs: samma vikt tills alla set når toppen, sedan upp', () => {
    expect(items(ctx([abs(16, 31.5, [12, 11, 10])]))[0].kg).toBe(31.5);
    expect(items(ctx([abs(16, 31.5, [15, 15, 15])]))[0].kg).toBe(34);
  });
  it('räknar veckans set, och två set när målet är nått', () => {
    const c = ctx([abs(21, 30, [12, 12, 12]), abs(20, 30, [12, 12, 12])]);
    expect(absStatus(c).sets).toBe(6);
    if (absStatus(c).goal <= 6) expect(items(c)[0].sets).toBe(2);
  });
  it('räknas inte som ett av veckans gympass', () => {
    expect(gym.weekly(ctx([abs(22, 30, [12])])).done).toBe(0);
  });
});
