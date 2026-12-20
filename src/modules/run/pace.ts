// Pace zones and race estimates from your own runs.
// Zones relative to 5 km race pace follow Daniels' training-pace tables (VDOT): easy at least 28 % slower
// than 5 km pace with no slow limit, tempo 5–9 % slower, intervals around 5 km pace (H, krav 4). Race estimates
// use Riegel's formula T2 = T1 × (D2/D1)^1.06.
import type { ModuleCtx } from '../types';
import { km, runMin, runs } from './planner';
import { PACE } from './config';

export type Zone = [number, number]; // seconds per km, [fastest, slowest]
export interface Zones { easy: Zone; tempo: Zone; interval: Zone; p5: number; source: string }

/** Krav 4: a run whose fastest kilometre is more than 15 % faster than its average is taken as a GPS error. */
export function gpsGlitch(splits: number[] | undefined, avg: number): boolean {
  return !!splits?.length && Math.min(...splits) < avg * (1 - PACE.glitch);
}

/**
 * 5 km pace (s/km), krav 4, in this order: a 5 km test (120 days), a race or session you marked as a test
 * (3 km+, 90 days, Riegel), a 12-minute test (Cooper, 90 days). Ordinary training runs are never used –
 * they are seldom all-out and make the zones too slow. None: no zones, easy runs go by talking.
 */
export function fiveKPace(ctx: ModuleCtx): { p5: number; source: string } | null {
  const age = (d: string) => ctx.now.getTime() - new Date(d).getTime();
  const tests = ctx.tests.filter((t) => t.testId === '5k' && t.value > 10);
  const lastTest = tests[tests.length - 1];
  if (lastTest && age(lastTest.date) < 120 * 864e5) return { p5: (lastTest.value * 60) / 5, source: 'ditt senaste 5 km-test' };
  const marked = runs(ctx.logs)
    .filter((l) => l.type === 'test' && km(l) >= 3 && age(l.startedAt) < 90 * 864e5)
    .map((l) => {
      // The race or test part only: the minutes logged minus walking (krav 1), on GPS distance.
      const sec = runMin(l) * 60, d = km(l);
      const splits = l.data?.kind === 'run' ? l.data.splits : undefined;
      return gpsGlitch(splits, sec / d) ? null : riegel(sec, d, 5) / 5;
    })
    .filter((x): x is number => x !== null && x > 150 && x < 720)
    .sort((a, b) => a - b)[0];
  if (marked) return { p5: marked, source: 'ditt senaste lopp eller testpass' };
  const cooper = ctx.tests.filter((t) => t.testId === 'cooper' && t.value > 1000 && age(t.date) < 90 * 864e5).pop();
  if (cooper) return { p5: riegel(720, cooper.value / 1000, 5) / 5, source: 'ditt 12-minuterstest' };
  return null;
}

/** Krav 4: zones in % slower than 5 km pace. Easy has no slow end – the gauge shows up to 60 % slower. */
export function paceZones(ctx: ModuleCtx): Zones | null {
  const f = fiveKPace(ctx);
  if (!f) return null;
  const { p5 } = f;
  return { p5, source: f.source, easy: [p5 * (1 + PACE.easy), p5 * 1.6], tempo: [p5 * (1 + PACE.tempo[0]), p5 * (1 + PACE.tempo[1])], interval: [p5 * 0.97, p5 * 1.03] };
}

/** Riegel: time for a new distance from a known time (seconds). */
export const riegel = (sec: number, fromKm: number, toKm: number) => sec * Math.pow(toKm / fromKm, 1.06);

export const fmtPaceS = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
export const fmtTime = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.round(sec % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};

/** Where a pace sits against a zone: -1 … 1 inside, beyond that outside. Negative = faster than the zone. */
export function zonePosition(pace: number, z: Zone): number {
  const mid = (z[0] + z[1]) / 2, half = (z[1] - z[0]) / 2;
  return (pace - mid) / half;
}
