import { describe, expect, it } from 'vitest';
import type { Feel, Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { DISTANCE, STAGES, weekSwaps, afterProgram, ahead, entryWeek, programWeek, distanceWeek, easyShare, guard, next, segStats, stage, type DistanceId } from './planner';

const NOW = new Date('2026-11-20T17:00:00');
const ago = (d: number) => new Date(NOW.getTime() - d * 864e5).toISOString();
const profile = (goal: Profile['goals']['run']): Profile => ({
  goals: { gym: 'stronger', run: goal, mobility: 'general' }, daysPerWeek: 4, places: ['gym'], homeEquipment: [],
  enrollments: { gym: { programId: 'fullbody', startedAt: ago(60) }, run: { programId: goal, startedAt: ago(60) }, mobility: { programId: 'general', startedAt: ago(60) } },
  createdAt: ago(90),
});
const run = (daysAgo: number, type: string, minutes: number, km?: number, feel: Feel = 2): SessionLog => ({
  id: Math.random().toString(36), module: 'run', type, title: type, startedAt: ago(daysAgo), minutes, feel, data: { kind: 'run', distanceKm: km },
});
const ctx = (goal: Profile['goals']['run'], logs: SessionLog[], minutes = 60): ModuleCtx => ({
  profile: profile(goal), logs, tests: [], now: NOW, checkin: { date: '2026-11-20', feeling: 'okej', minutes, place: 'gym' },
});

describe('Löpning', () => {
  it('långpasset växer från där du är – det fastnar inte på en lugn runda när passen varit korta', () => {
    // Friday; this week an easy run and intervals, the weeks before only 25-minute easy runs.
    const logs = [run(2, 'intervals', 25), run(4, 'easy', 25), run(9, 'easy', 25), run(11, 'easy', 25), run(16, 'easy', 25)];
    const s = next(ctx('5k', logs));
    expect(s.type).toBe('long');
    const runOf = (x: typeof s) => (x.content.kind === 'run' ? segStats(x.content.segments).runMin : 0);
    expect(runOf(s)).toBe(27); // 10 % more running than the longest, 25 → 27 (walking in and out not counted)
    // Each week's long run becomes the next one's base: over six weeks it keeps growing, up to 40 min of running.
    let all = logs, last = runOf(s);
    for (let w = 1; w <= 6; w++) {
      all = [...all, run(0, 'long', last)].map((l) => ({ ...l, startedAt: new Date(new Date(l.startedAt).getTime() - 7 * 864e5).toISOString() }));
      all = [...all, run(4, 'easy', 25), run(2, 'intervals', 25)];
      const n = next(ctx('5k', all));
      expect(n.type, `vecka ${w}`).toBe('long');
      expect(runOf(n), `vecka ${w}`).toBeGreaterThan(Math.min(last, 39));
      last = runOf(n);
    }
    expect(last).toBeGreaterThanOrEqual(40);
    // Only 25 minutes today: too short to be longer than the usual run – the long run waits.
    expect(next(ctx('5k', logs, 25)).type).not.toBe('long');
  });

  it('skadevakt: längsta passet 8 km/48 min → inget förslag över 52 min', () => {
    const logs = [run(5, 'easy', 48, 8)];
    const g = guard(profile('10k'), logs, NOW);
    expect(g.maxMin).toBeLessThanOrEqual(52);
    expect(g.maxKm).toBe(8.8);
    for (let i = 0; i < 5; i++) {
      const s = next(ctx('10k', logs, 120));
      if (s.content.kind === 'run') {
        const running = s.content.segments.filter((x) => x.effort !== 'gå').reduce((a, x) => a + x.seconds, 0) / 60;
        expect(running).toBeLessThanOrEqual(52);
      }
    }
  });

  it('gå-spring: nästa steg bara när passet inte kändes tungt', () => {
    expect(stage(profile('start'), [])).toBe(0);
    expect(stage(profile('start'), [run(3, 'walkrun', 25, undefined, 2)])).toBe(1);
    expect(stage(profile('start'), [run(3, 'walkrun', 25, undefined, 3)])).toBe(0);
    // Three a week with a rest day between (krav 8: at most 3 steps per 7 days, none the day after a run).
    const all = Array.from({ length: STAGES.length }, (_, i) => run(55 - (Math.floor(i / 3) * 7 + [0, 2, 4][i % 3]), 'walkrun', 30));
    expect(stage(profile('start'), all)).toBe('done');
  });

  it('nybörjarprogrammet: små steg till 30 min utan paus', () => {
    expect(STAGES[0].run).toBe(1);
    expect(STAGES[STAGES.length - 1]).toEqual({ run: 30, walk: 0, reps: 1 });
    for (let i = 1; i < STAGES.length; i++) {
      const tot = (s: typeof STAGES[number]) => s.run * s.reps;
      // Total running time never jumps more than ~30 % from one step to the next [33], and the longest
      // continuous stretch grows by at most 25 % once running without breaks [19].
      expect(tot(STAGES[i]) / tot(STAGES[i - 1]), `steg ${i + 1}`).toBeLessThanOrEqual(1.34);
      if (STAGES[i - 1].reps === 1) expect(STAGES[i].run / STAGES[i - 1].run).toBeLessThanOrEqual(1.25);
    }
  });

  it('gå-spring dagen efter ett pass blir ett svagare förslag (vilodag emellan)', () => {
    const y = next(ctx('start', [run(1, 'walkrun', 25, undefined, 2)]));
    expect(y.penalty ?? 0).toBeGreaterThan(0);
    const two = next(ctx('start', [run(2, 'walkrun', 25, undefined, 2)]));
    expect(two.penalty ?? 0).toBe(0);
  });

  it('ett intervallpass i veckan, inte två', () => {
    const base = [run(10, 'easy', 30), run(12, 'easy', 30), run(14, 'easy', 30)];
    const weekStart = new Date(NOW); weekStart.setDate(NOW.getDate() - ((NOW.getDay() + 6) % 7));
    const dayInWeek = Math.max(0, Math.floor((NOW.getTime() - weekStart.getTime()) / 864e5) - 1);
    const withEasy = [...base, run(dayInWeek, 'easy', 30)];
    expect(next(ctx('5k', withEasy)).type).toBe('intervals');
    const withIntervals = [...withEasy, run(Math.max(0, dayInWeek - 1), 'intervals', 35)];
    expect(next(ctx('5k', withIntervals)).type).not.toBe('intervals');
  });

  it('räknar andelen lugn löpning', () => {
    // Krav 6: on time – an interval session from a watch has 16 hard minutes, not all of its 20.
    expect(easyShare([run(2, 'easy', 80), run(5, 'intervals', 20)], NOW)).toBeCloseTo(0.84);
    expect(easyShare([], NOW)).toBeNull();
  });

  it('10/15/20 km: långpasset växer högst ~10 % mot tidigare veckor, och sista veckan är distansen', () => {
    for (const id of Object.keys(DISTANCE) as DistanceId[]) {
      const w = DISTANCE[id].weeks;
      expect(w[w.length - 1].long, id).toBe('test');
      for (let k = 1; k < w.length - 1; k++) {
        const prevMax = Math.max(...w.slice(0, k).map((x) => (typeof x.long === 'number' ? x.long : 0)));
        expect((w[k].long as number) / prevMax, `${id} v${k + 1}`).toBeLessThanOrEqual(1.11);
      }
    }
  });

  it('10 km-programmet: lugnt, fart och långpass, i den ordningen, och skadevakten bestämmer långpassets längd', () => {
    const p = (logs: SessionLog[]) => ({ ...ctx('10k', logs), profile: { ...profile('10k'), enrollments: { ...profile('10k').enrollments, run: { programId: '10k', startedAt: NOW.toISOString() } } } });
    const base = [run(10, 'easy', 30), run(14, 'easy', 30), run(18, 'easy', 30)];
    expect(distanceWeek(p(base))?.index).toBe(0);
    expect(next(p(base)).type).toBe('easy');
    const ws = new Date(NOW); ws.setHours(0, 0, 0, 0); ws.setDate(ws.getDate() - ((ws.getDay() + 6) % 7));
    const inWeek = (h: number) => new Date(ws.getTime() + h * 3600_000).toISOString();
    const done1 = [...base, { ...run(0, 'easy', 25), startedAt: inWeek(8) }];
    expect(next(p(done1)).type).toBe('strides');
    const done2 = [...done1, { ...run(0, 'strides', 25), startedAt: inWeek(32) }];
    const long = next(p(done2));
    expect(long.type).toBe('long');
    expect(long.minutes).toBeLessThanOrEqual(Math.floor(30 * 1.1) + 5); // 35 planned, guard caps at 33 (+ walk in/out)
  });
});

describe('Planen framåt', () => {
  const prof = (programId: string) => ({ goals: { gym: 'muscle', run: programId, mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { run: { programId, startedAt: '2026-11-23T08:00:00' } }, createdAt: '2026-11-01' } as unknown as Profile);
  const runLog = (iso: string, type: string, minutes: number): SessionLog => ({ id: iso, module: 'run', type, title: type, startedAt: iso, minutes, data: { kind: 'run', distanceKm: 5 } });
  const logs = [runLog('2026-12-01T17:00:00', 'easy', 25), runLog('2026-12-03T17:00:00', 'intervals', 31), runLog('2026-12-05T10:00:00', 'long', 35)];
  const at = (programId: string): ModuleCtx => ({ profile: prof(programId), logs, tests: [], now: new Date('2026-12-07T08:00:00'), checkin: { date: '2026-12-07', feeling: 'okej', minutes: 60, place: 'gym' } });
  it('Snabbare 5 km: resten av de 8 veckorna, långpasset växer högst 10 % i veckan', () => {
    const w = ahead(at('5k')).filter((x) => x.label !== 'Efter programmet');
    expect(w.length).toBe(5); // week 3 now → weeks 4–8
    const longs = w.map((x) => Number(/Långpass (\d+)/.exec(x.sessions[2])![1]));
    longs.forEach((m, k) => { if (k) expect(m + 5).toBeLessThanOrEqual(Math.floor((longs[k - 1] + 5) * 1.1)); });
    // Same cap as the real long run: 45 min with the walk, 40 min of running – the last weeks stay there.
    expect(Math.max(...longs)).toBe(40);
    expect(w.some((x) => x.sessions[1].includes('4 × 4'))).toBe(true);
  });
  it('distansprogram: varje kvarvarande vecka med målloppet sist', () => {
    const w = ahead(at('10k')).filter((x) => x.label !== 'Efter programmet');
    expect(w[w.length - 1].sessions.some((s) => s.includes('10 km'))).toBe(true);
  });
});

describe('Efter programmet', () => {
  const prof = (programId: string, startedAt: string) => ({ goals: { gym: 'muscle', run: programId, mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { run: { programId, startedAt } }, createdAt: '2026-01-01' } as unknown as Profile);
  const runLog = (iso: string, type: string, minutes: number): SessionLog => ({ id: iso, module: 'run', type, title: type, startedAt: iso, minutes, data: { kind: 'run', distanceKm: 5 } });
  const logs = [runLog('2026-12-01T17:00:00', 'easy', 25), runLog('2026-12-03T17:00:00', 'intervals', 31), runLog('2026-12-05T10:00:00', 'long', 40)];
  const at = (programId: string, startedAt: string): ModuleCtx => ({ profile: prof(programId, startedAt), logs, tests: [], now: new Date('2026-12-07T08:00:00'), checkin: { date: '2026-12-07', feeling: 'okej', minutes: 60, place: 'gym' } });
  it('Snabbare 5 km klart efter 8 veckor: 10 km först, sedan ett block till eller underhåll – och ett test', () => {
    const a = afterProgram(at('5k', '2026-10-05T08:00:00'));
    expect(a.finished).toBe(true);
    expect(a.test).toBe(true);
    expect(a.steps.map((s) => s.id)).toEqual(['10k', '5k', 'maintain']);
    expect(next(at('5k', '2026-10-05T08:00:00')).reasons[0].text).toMatch(/Programmet är klart/);
  });
  it('mitt i programmet: inte klart, men planen framåt slutar med vad som kommer efter', () => {
    const c = at('5k', '2026-11-23T08:00:00');
    expect(afterProgram(c).finished).toBe(false);
    const w = ahead(c);
    expect(w[w.length - 1].label).toBe('Efter programmet');
  });
  it('stegen leder vidare: 10 → 15 → 20 km', () => {
    expect(afterProgram(at('10k', '2026-09-01T08:00:00')).steps[0].id).toBe('15k');
    expect(afterProgram(at('15k', '2026-08-01T08:00:00')).steps[0].id).toBe('20k');
  });
});

describe('Nytt program tar vid där du är', () => {
  const p = { goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { run: { programId: '5k', startedAt: '2026-10-05T08:00:00' } }, createdAt: '2026-01-01' } as unknown as Profile;
  const now = new Date('2026-12-07T08:00:00');
  const run = (iso: string, minutes: number): SessionLog => ({ id: iso, module: 'run', type: 'long', title: 'Långpass', startedAt: iso, minutes, data: { kind: 'run', distanceKm: 8 } });
  it('efter Snabbare 5 km med 55 min långpass börjar 10 km inte på 35 min, utan i en senare vecka med ett längre långpass', () => {
    const e = entryWeek('10k', p, [run('2026-12-05T10:00:00', 55)], now);
    expect(e.week).toBeGreaterThan(0);
    expect(DISTANCE['10k'].weeks[e.week].long as number).toBeGreaterThan(35);
    expect(e.week).toBeLessThanOrEqual(DISTANCE['10k'].weeks.length - 4); // a real build-up is left
    // The programme starts in that week now (krav 5: programme weeks – week0 is where it starts).
    const started = { ...p, enrollments: { run: { programId: '10k', startedAt: now.toISOString(), week0: e.week } } } as unknown as Profile;
    expect(programWeek(started, now, [])).toBe(e.week);
  });
  it('utan loggade pass: vecka 1', () => {
    expect(entryWeek('10k', p, [], now).week).toBe(0);
  });
});

describe('Byta dagens löppass', () => {
  const p = { goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { run: { programId: '5k', startedAt: '2026-11-23T08:00:00' } }, createdAt: '2026-01-01' } as unknown as Profile;
  const r = (iso: string, type: string, minutes: number): SessionLog => ({ id: iso, module: 'run', type, title: type, startedAt: iso, minutes, data: { kind: 'run', distanceKm: 5 } });
  const logs = [r('2026-12-07T17:00:00', 'easy', 30), r('2026-12-03T17:00:00', 'intervals', 31), r('2026-12-01T17:00:00', 'long', 40), r('2026-11-28T17:00:00', 'easy', 30)];
  const at = (iso: string, l = logs): ModuleCtx => ({ profile: p, logs: l, tests: [], now: new Date(iso), checkin: { date: iso.slice(0, 10), feeling: 'okej', minutes: 60, place: 'gym' } });
  it('intervaller föreslås – långpasset går att ta i dag i stället, och veckan tar intervallerna sedan', () => {
    const c = at('2026-12-09T17:00:00');
    const today = next(c);
    expect(today.type).toBe('intervals');
    const swaps = weekSwaps(c, today);
    const lp = swaps.find((x) => x.session.type === 'long');
    expect(lp).toBeTruthy();
    expect(lp!.blocked).toBeUndefined();
    // Long run done today: next time the week offers the intervals.
    const after = at('2026-12-11T17:00:00', [r('2026-12-09T17:00:00', 'long', 44), ...logs]);
    expect(next(after).type).toBe('intervals');
  });
  it('hårda pass spärras dagen efter ett löppass', () => {
    const c = at('2026-12-08T17:00:00');
    const hard = weekSwaps(c, easyToday(c)).find((x) => x.session.type === 'intervals');
    expect(hard?.blocked).toMatch(/dagen efter/);
  });
  it('5 km: fyra veckor med 4 × 2 och korta rundor bakom sig ger 4 × 4, precis som planen säger', () => {
    const past = [1, 2, 3, 4].flatMap((w) => { const d = (n: number) => new Date(new Date('2026-12-09T17:00:00').getTime() - (w * 7 - n) * 864e5).toISOString().slice(0, 19);
      return [r(d(0), 'intervals', 29), r(d(2), 'easy', 20), r(d(-2), 'easy', 20)]; });
    const s = next(at('2026-12-09T17:00:00', [r('2026-12-07T17:00:00', 'easy', 20), ...past]));
    expect(s.summary).toBe('4 × 4 min hårt');
  });
  it('lugna rundan gjord och intervallerna måste vänta: långpasset föreslås, inte en till lugn runda', async () => {
    const { coach } = await import('../../core/coach');
    const { MODULE, MODULE_LIST } = await import('../registry');
    const legs = (iso: string): SessionLog => ({ id: iso, module: 'gym', type: 'x', title: 'Ben', startedAt: iso, minutes: 60,
      data: { kind: 'strength', exercises: ['squat', 'leg_press', 'rdl'].map((id) => ({ id, name: id, sets: Array.from({ length: 4 }, () => ({ kg: 80, reps: 8 })) })) } });
    // Monday: the easy run. Wednesday evening: heavy legs. Thursday: the intervals must wait.
    const c = { ...at('2026-12-10T12:00:00', [legs('2026-12-09T18:00:00'), ...logs]), plannedToday: ['run'] } as ModuleCtx;
    const t = coach(c, MODULE_LIST);
    expect(t.runWaits?.planned.type).toBe('intervals');
    const shown = [t.primary, ...t.alternatives].find((s) => s.module === 'run')!;
    expect(shown.type).toBe('long');
    expect(shown.reasons.map((x) => x.text).join(' ')).toMatch(/lugna rundan är redan gjord/);
    // Without the easy run this week the easy one still comes first.
    const before = coach({ ...c, logs: c.logs.filter((l) => l.startedAt !== '2026-12-07T17:00:00') }, MODULE_LIST);
    expect([before.primary, ...before.alternatives].find((s) => s.module === 'run')?.type).toBe('easy');
    // The week is ticked by kind of run: long run done, intervals still left.
    const after = at('2026-12-11T17:00:00', [r('2026-12-10T12:00:00', 'long', 44), ...logs]);
    expect(MODULE.run.program(after)!.thisWeek.map((x) => x.done)).toEqual([true, false, true]);
  });
  it('efter ett uppehåll kommer långpasset tillbaka, kortare än förut', () => {
    const l = [r('2026-12-10T17:00:00', 'intervals', 29), r('2026-12-08T17:00:00', 'easy', 20), r('2026-12-06T17:00:00', 'easy', 20), r('2026-11-22T17:00:00', 'long', 35), r('2026-11-20T17:00:00', 'easy', 25)];
    const s = next(at('2026-12-12T17:00:00', l));
    expect(s.type).toBe('long');
    expect(s.minutes - 5).toBeLessThan(35);
  });
});
const easyToday = (c: ModuleCtx) => ({ ...next(c), type: 'easy' });

describe('Intervaller: texten stämmer med passet', () => {
  it('4 × 2 min de första fyra gångerna, sedan 4 × 4 – och skälet säger hur många som är kvar', async () => {
    const { intervals, intervalLabel } = await import('./planner');
    const first = intervals(0);
    expect(first.summary).toBe('4 × 2 min hårt');
    expect(first.reasons[0].text).toMatch(/4 kvar/);
    expect(intervals(3).reasons[0].text).toMatch(/det sista/);
    expect(intervals(4).summary).toBe('4 × 4 min hårt');
    expect([0, 3, 4].map(intervalLabel)).toEqual(['Intervaller 4 × 2 min', 'Intervaller 4 × 2 min', 'Intervaller 4 × 4 min']);
  });

  it('skadevakten kortar aldrig 4 × 4 till 4 × 2: vilan blir gång, och du fastnar inte vecka efter vecka', async () => {
    const { fit, intervals, segStats } = await import('./planner');
    const g = (maxMin: number) => ({ maxMin, longestMin: 0, longestEasy: 0, assumed: false });
    for (let max = 21; max <= 45; max++) {
      const s = fit(intervals(4), g(max));
      const segs = s.content.kind === 'run' ? s.content.segments : [];
      expect(s.summary, `${max} min`).toBe('4 × 4 min hårt');
      expect(segs.filter((x) => x.effort === 'hårt').map((x) => x.seconds), `${max} min`).toEqual([240, 240, 240, 240]);
      expect(segStats(segs).runMin, `${max} min`).toBeLessThanOrEqual(max);
      expect(segs[0].seconds).toBeGreaterThanOrEqual(300);
      expect(segs.some((x) => x.effort === 'vila'), `${max} min`).toBe(max >= 33);
    }
    // 29 running minutes (4 × 2) allow 31: this is where it used to go back to 4 × 2 every week.
    expect(fit(intervals(4), g(31)).reasons.map((x) => x.text).join(' ')).toMatch(/Gå i vilan/);
    // After a real break the guard still decides.
    expect(fit(intervals(4), g(16)).type).not.toBe('intervals');
  });
});
