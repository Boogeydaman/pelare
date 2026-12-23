import { describe, expect, it } from 'vitest';
import type { HangLog, Profile, SessionLog } from '../../core/types';
import { SOURCE } from '../../core/sources';
import { ANIMS } from '../../shared/ui/poses';
import { HANG_LEVELS, HANG_MOVES, HANG_SOURCES, askHang, hangPlan, hangState, hangText, levelFromTest } from './hang';

const at = (d: number) => new Date(2026, 11, d, 18);
const hang = (d: number, x: Partial<HangLog> = {}): SessionLog => {
  const l = HANG_LEVELS[x.light ? 0 : x.level ?? 0];
  return { id: `h${d}`, module: 'gym', type: 'full_a', title: 'A', startedAt: at(d).toISOString(), minutes: 50,
    hang: { level: 0, move: l.move, sets: l.sets, seconds: l.seconds, held: Array(l.sets).fill(l.seconds), ...x } };
};
const p = {} as Profile;
const gym = { module: 'gym', type: 'full_a' };

describe('Hängövningar efter passet', () => {
  it('frågas efter gym, löpning och rörlighet, men inte i höftrehab, vid vila eller när det är avstängt', () => {
    for (const s of [gym, { module: 'run', type: 'easy' }, { module: 'mobility', type: 'full' }]) expect(askHang(p, [], at(1), s, false)).toBe(true);
    expect(askHang(p, [], at(1), gym, true)).toBe(false);
    expect(askHang(p, [], at(1), { module: 'gym', type: 'hip2_a' }, false)).toBe(false);
    expect(askHang(p, [], at(1), { module: 'rest', type: 'rest' }, false)).toBe(false);
    expect(askHang({ hang: false } as Profile, [], at(1), gym, false)).toBe(false);
  });
  it('högst en gång per dag', () => {
    expect(askHang(p, [hang(1)], at(1), gym, false)).toBe(false);
    expect(askHang(p, [hang(1)], at(2), gym, false)).toBe(true);
  });
  it('tre bra pass ger nästa steg, två räcker inte', () => {
    const l = [hang(1, { level: 2 }), hang(3, { level: 2 })];
    expect(hangState(l, at(5))!.level).toBe(2);
    expect(hangState([...l, hang(5, { level: 2 })], at(7))!.level).toBe(3);
  });
  it('dagen efter ett tungt pass blir det lätt, och lätta dagar höjer inte steget', () => {
    expect(hangPlan([hang(1, { level: 3 })], at(2))).toMatchObject({ light: true, move: 'foot_hang', level: 3 });
    expect(hangPlan([hang(1, { level: 3 })], at(3)).light).toBe(false);
    const l = [hang(1, { level: 3 }), ...[2, 3, 4, 5].map((d) => hang(d, { level: 3, light: true }))];
    expect(hangState(l, at(6))!.level).toBe(3);
  });
  it('släpper du i förtid två pass i rad går du ner ett steg', () => {
    const miss = { level: 3, held: [20, 20, 9, 8] };
    expect(hangState([hang(1, miss)], at(3))!.level).toBe(3);
    expect(hangState([hang(1, miss), hang(3, miss)], at(5))!.level).toBe(2);
  });
  it('smärta: ett steg ner och lätt tills ett pass går utan, två i rad ger en veckas uppehåll', () => {
    const a = [hang(1, { level: 4, pain: 'ont' })];
    expect(hangPlan(a, at(4))).toMatchObject({ level: 3, light: true });
    expect(hangPlan([...a, hang(4, { level: 3, light: true })], at(6))).toMatchObject({ level: 3, light: false });
    const b = [...a, hang(4, { level: 3, light: true, pain: 'ont' })];
    expect(askHang(p, b, at(10), gym, false)).toBe(false);
    expect(askHang(p, b, at(11), gym, false)).toBe(true);
  });
  it('testet väljer steget, och ett nytt test ändrar det', () => {
    expect([0, 9, 10, 19, 20, 39, 40].map(levelFromTest)).toEqual([0, 0, 1, 1, 2, 2, 3]);
    expect(hangPlan([], at(1), levelFromTest(25))).toMatchObject({ move: 'dead_hang', seconds: 10, light: false });
    const only = hang(1, { level: 2, held: [], test: 25 });
    expect(hangState([only], at(3))!.level).toBe(2);
    expect(hangText(only.hang!)).toBe('Hängtest: 25 s');
    expect(hangState([hang(1), hang(3, { level: 3, test: 40 })], at(5))!.level).toBe(3);
  });
  it('lite ont stannar på steget, tre veckors uppehåll ger ett steg ner', () => {
    expect(hangState([1, 3, 5].map((d) => hang(d, { level: 2, pain: 'lite' })), at(7))!.level).toBe(2);
    expect(hangState([hang(1, { level: 4 })], at(23))!.level).toBe(3);
  });
  it('varje steg har figur, instruktion och högst sju minuter, och källorna finns', () => {
    for (const m of Object.values(HANG_MOVES)) { expect(ANIMS[m.anim]).toBeDefined(); expect(m.how.length).toBe(3); }
    HANG_LEVELS.forEach((_, i) => expect(hangPlan([], at(1), i).minutes).toBeLessThanOrEqual(7));
    for (const n of HANG_SOURCES) expect(SOURCE[n]).toBeDefined();
  });
});
