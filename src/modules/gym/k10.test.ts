// Krav 10: twelve weeks with five simulated people – the invariants, and what "done" means for Perfekt.
// K10_REPORT=1 npx vitest run src/modules/gym/k10.test.ts prints the full report.
import { describe, expect, it } from 'vitest';
import { EX } from './exercises';
import { SIM_NAMES, fmtK10, simulateK10, type K10Result, type SimName } from './k10.sim';

const runs = {} as Record<SimName, K10Result>;
const run = (n: SimName) => (runs[n] ??= simulateK10(n));

describe('Krav 10: simulering, tolv veckor', () => {
  it.each(SIM_NAMES)('%s: alla invarianter håller', (n) => {
    const s = run(n);
    if (process.env.K10_REPORT) console.log(fmtK10(s));
    expect(s.violations).toEqual([]);
  });
  it('Ojämn med andra slumptal: invarianterna håller', () => {
    for (const seed of [1, 2, 3, 4, 5]) expect(simulateK10('Ojämn', 12, seed).violations).toEqual([]);
  });
  it('Perfekt 3×60: varje muskel inom [min, mål+2] minst 80 % av veckorna 3–8, högst 18 övningar per sex veckor och stigande max i varje basövning', () => {
    const s = run('Perfekt');
    expect(s.inRange).toBeGreaterThanOrEqual(0.8);
    expect(s.exercises[0]).toBeLessThanOrEqual(18);
    expect(s.exercises[1]).toBeLessThanOrEqual(18);
    const compound = Object.entries(s.e1rm).filter(([id]) => EX[id]?.compound);
    expect(compound.length).toBeGreaterThanOrEqual(6);
    for (const [, [a, b]] of compound) expect(b).toBeGreaterThan(a);
  });
  it('Hårdtränande (till failure varje set): ingen viktsänkning, ingen platå och ingen deload på tolv veckor', () => {
    const s = run('Hårdtränande');
    expect(s.drops).toEqual([]);
    expect(s.plateaus).toEqual([]);
    expect(s.deloads).toEqual([]);
  });
  it('Stagnerande: deloadförslag senast vecka 10, platåtips högst en gång per övning', () => {
    const s = run('Stagnerande');
    expect(s.deloads.some((d) => d.week <= 10)).toBe(true);
    expect(new Set(s.plateaus.map((p) => p.ex)).size).toBe(s.plateaus.length);
  });
  it('Avbrott: tillbaka efter sjukvecka och tio dagars uppehåll – och maxet stiger ändå', () => {
    const s = run('Avbrott');
    expect(s.drops).toEqual([]);
    for (const [id, [a, b]] of Object.entries(s.e1rm)) if (EX[id]?.compound) expect(b).toBeGreaterThan(a);
  });
});
