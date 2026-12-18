import { describe, expect, it } from 'vitest';
import type { PrimerLog, Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { build, muscleTargets, timeModel, volume } from './planner';
import { PROGRAM_BY_ID } from './programs';
import { CORE } from './core';
import { DRILLS, primerFor } from './primer';
import { ANIMS } from '../../shared/ui/poses';

const NOW = new Date('2026-12-18T17:00:00');
const ago = (d: number) => new Date(NOW.getTime() - d * 864e5).toISOString();
const profile = (p: Partial<Profile> = {}): Profile => ({
  goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 5, gymDays: 3, places: ['gym', 'home'], homeEquipment: [],
  enrollments: { gym: { programId: 'fullbody', startedAt: ago(40) }, run: { programId: '5k', startedAt: ago(40) }, mobility: { programId: 'general', startedAt: ago(40) } },
  createdAt: ago(60), ...p,
});
const ctx = (p: Partial<ModuleCtx> = {}, minutes = 60): ModuleCtx => ({
  profile: profile(), logs: [], tests: [], now: NOW, checkin: { date: '2026-12-18', feeling: 'okej', minutes, place: 'gym' }, ...p,
});
/** Gym sessions with the explosive start done, newest first, one every other day up to yesterday. */
const done = (n: number, primer: Partial<PrimerLog> = {}): SessionLog[] => Array.from({ length: n }, (_, i) => ({
  id: `p${i}`, module: 'gym', type: 'full_a', title: 'Helkropp A', startedAt: ago(1 + i * 2), minutes: 55,
  data: { kind: 'strength', exercises: [{ id: 'squat', name: 'Knäböj', sets: [{ kg: 80, reps: 8 }, { kg: 80, reps: 8 }] }], primer: { done: [{ id: 'pogo', sets: 2 }, { id: 'cmj', sets: 2 }], ...primer } },
}));
const A = PROGRAM_BY_ID.fullbody.sessions[0];
const prim = (c: ModuleCtx, tpl = A) => { const p = build(c, tpl); return p.content.kind === 'strength' ? p.content : null; };

describe('Explosivstart', () => {
  it('tre övningar från 45 minuter, två från 35, ingen under – och passet håller ändå tiden', () => {
    const p = build(ctx(), A);
    if (p.content.kind !== 'strength') throw new Error('styrka');
    expect(p.content.primer?.map((d) => d.id)).toEqual(['pogo', 'cmj', 'skater']);
    expect(p.content.primer?.map((d) => [d.sets, d.reps])).toEqual([[2, 10], [2, 3], [2, 3]]);
    expect(p.content.primer?.[2].sides).toBe(2);
    expect(p.content.primerMin).toBe(4);
    expect(p.minutes).toBeLessThanOrEqual(60);
    expect(p.summary.startsWith('Hopp + ')).toBe(true);
    expect(p.reasons.some((r) => /Explosivstart först, cirka 4 min/.test(r.text) && /\[76\]/.test(r.text))).toBe(true);
    expect(prim(ctx({}, 40))?.primer?.map((d) => d.id)).toEqual(['pogo', 'cmj']);
    expect(prim(ctx({}, 30))?.primer).toBeUndefined();
    for (const m of [35, 45, 60, 75]) expect(build(ctx({}, m), A).minutes, `${m} min`).toBeLessThanOrEqual(m);
  });

  it('varannan gång längdhopp och explosiva armhävningar, och dosen ökar efter 6 och 18 pass', () => {
    expect(prim(ctx({ logs: done(1) }))?.primer?.map((d) => d.id)).toEqual(['pogo', 'broad_jump', 'plyo_pushup']);
    const six = prim(ctx({ logs: done(6) }))?.primer;
    expect(six?.map((d) => [d.id, d.sets, d.reps])).toEqual([['pogo', 2, 15], ['cmj', 3, 3], ['skater', 2, 4]]);
    const many = prim(ctx({ logs: done(18) }))?.primer;
    expect(many?.map((d) => [d.sets, d.reps])).toEqual([[2, 20], [3, 4], [3, 4]]);
    // Contacts stay low: at most about 80 foot contacts even at the top dose.
    const contacts = many!.filter((d) => d.id !== 'plyo_pushup').reduce((a, d) => a + d.sets * d.reps * (d.sides ?? 1), 0);
    expect(contacts).toBeLessThanOrEqual(80);
  });

  it('inte trött eller sjuk, inte under höftrehaben, inte avstängd – och bara låga hopp med höftprotes', () => {
    const tired = build(ctx({ checkin: { date: '2026-12-18', feeling: 'trott', minutes: 60, place: 'gym' } }), A);
    expect(tired.content.kind === 'strength' && tired.content.primer).toBeFalsy();
    expect(tired.reasons.some((r) => /Ingen explosivstart i dag/.test(r.text))).toBe(true);
    expect(prim(ctx({ profile: profile({ explosive: false }) }))?.primer).toBeUndefined();
    const rehab = { kind: 'hip' as const, surgery: '2026-09-01', side: 'höger' as const, approach: 'bakre' as const };
    expect(prim(ctx({ profile: profile({ rehab }) }))?.primer).toBeUndefined();
    const cleared = prim(ctx({ profile: profile({ rehab: { ...rehab, surgery: '2025-06-01', cleared: true, passed: { 1: '2025-07-01', 2: '2025-08-01', 3: '2025-10-01', 4: '2026-01-01' } } }) }));
    expect(cleared?.primer?.map((d) => d.id)).toEqual(['pogo', 'plyo_pushup']);
    expect(prim(ctx({ profile: profile({ enrollments: { ...profile().enrollments, gym: { programId: 'hip_rehab', startedAt: ago(40) } } }) }))?.primer).toBeUndefined();
  });

  it('halva seten i en deload, och efter ett uppehåll börjar dosen om', () => {
    const deload = prim(ctx({ profile: profile({ deload: { last: ago(1) } }), logs: done(6) }))?.primer;
    expect(deload?.map((d) => d.sets)).toEqual([1, 2, 1]);
    const back = prim(ctx({ logs: done(20).map((l) => ({ ...l, startedAt: new Date(new Date(l.startedAt).getTime() - 14 * 864e5).toISOString() })) }))?.primer;
    expect(back?.map((d) => [d.sets, d.reps])).toEqual([[2, 10], [2, 3], [2, 3]]);
  });

  it('räknas inte som set, och dess minuter räknas inte två gånger i tidsmodellen', () => {
    const logs = done(1);
    const without = logs.map((l) => ({ ...l, data: l.data?.kind === 'strength' ? { kind: 'strength' as const, exercises: l.data.exercises } : l.data }));
    expect(volume(logs, new Date(0))).toEqual(volume(without, new Date(0)));
    // Five sessions: 6 minutes of jumps, then two sets 2 minutes apart, 14 minutes in all → about 4.7 min around the sets.
    const timed: SessionLog[] = Array.from({ length: 5 }, (_, i) => {
      const t = NOW.getTime() - (i + 1) * 2 * 864e5;
      return { id: `t${i}`, module: 'gym', type: 'full_a', title: 'A', startedAt: new Date(t).toISOString(), minutes: 14,
        data: { kind: 'strength', primer: { done: [{ id: 'pogo', sets: 2 }, { id: 'cmj', sets: 2 }], t0: t, t1: t + 6 * 60e3 },
          exercises: [{ id: 'squat', name: 'Knäböj', sets: [{ kg: 80, reps: 8, t0: t + 7 * 60e3, t1: t + 7 * 60e3 + 40e3 }, { kg: 80, reps: 8, t0: t + 9 * 60e3, t1: t + 9 * 60e3 + 40e3 }] }] } };
    });
    expect(timeModel(timed).overheadMin).toBeLessThan(6);
    // Your own minutes per set: 6 minutes for 4 sets → 1.5 min a set.
    expect(primerFor(ctx({ logs: timed }), 'full_a', 60).minutes).toBe(Math.round(1.5 * 6));
  });

  it('tiden för hoppen dras från veckans tidsbudget, men 3 × 60 minuter räcker fortfarande till hela målet', () => {
    expect(muscleTargets(ctx()).note).toBeUndefined();
    expect(muscleTargets(ctx()).share).toBe(1);
  });

  it('bålpass och höftrehab får ingen explosivstart; bålpasset har vedhuggare i kabel, sidoplanka utan kabel', () => {
    const core = build(ctx({}, 10), CORE[2], { minutes: 10 });
    expect(core.content.kind === 'strength' && core.content.primer).toBeFalsy();
    expect(core.content.kind === 'strength' && core.content.items.map((i) => i.id)).toContain('cable_chop');
    const home = build(ctx({ checkin: { date: '2026-12-18', feeling: 'okej', minutes: 10, place: 'home' } }), CORE[2], { minutes: 10 });
    expect(home.content.kind === 'strength' && home.content.items.map((i) => i.id)).toContain('side_plank');
  });

  it('varje hoppövning har tre steg, tre tips och en figur', () => {
    for (const d of Object.values(DRILLS)) {
      expect(d.how.length, d.id).toBe(3);
      expect(d.tips.length, d.id).toBe(3);
      expect(ANIMS[d.anim], `${d.id} → ${d.anim}`).toBeDefined();
    }
  });
});
