import { describe, expect, it } from 'vitest';
import { MODULE_LIST } from '../modules/registry';
import type { ModuleCtx } from '../modules/types';
import { coach } from './coach';
import { planWeek, spread } from './week';
import type { CheckIn, Profile, SessionLog } from './types';

const at = (iso: string) => new Date(iso);
const profile = (extra: Partial<Profile> = {}): Profile => ({
  goals: { gym: 'stronger', run: '5k', mobility: 'general' }, daysPerWeek: 4, places: ['gym'], homeEquipment: [],
  enrollments: { gym: { programId: 'fullbody', startedAt: '2026-10-01T10:00:00' }, run: { programId: '5k', startedAt: '2026-10-01T10:00:00' }, mobility: { programId: 'whole', startedAt: '2026-10-01T10:00:00' } },
  createdAt: '2026-10-01T10:00:00', ...extra,
});
const ctx = (now: Date, logs: SessionLog[] = [], p = profile(), feeling: CheckIn['feeling'] = 'okej'): ModuleCtx =>
  ({ profile: p, logs, tests: [], now, checkin: { date: now.toISOString().slice(0, 10), feeling, minutes: 60, place: 'gym' } });
const plan = (c: ModuleCtx) => planWeek(c, MODULE_LIST, coach(c, MODULE_LIST));
const mains = (p: ReturnType<typeof plan>) => p.days.flatMap((d) => d.planned);
let n = 0;
const log = (module: 'gym' | 'run' | 'mobility', iso: string): SessionLog => ({ id: `l${n++}`, module, type: module === 'run' ? 'easy' : 'x', title: module, startedAt: iso, minutes: 40 });

describe('Din vecka', () => {
  it('sprider ut passen jämnt', () => {
    expect(spread([0, 1, 2, 3, 4, 5], 3)).toEqual([1, 3, 5]);
    expect(spread([0, 1, 2], 5)).toEqual([0, 1, 2]);
  });

  it('måndag utan pass: allt planeras in, aldrig två pass samma dag', () => {
    const c = ctx(at('2026-11-16T08:00:00'));
    const p = plan(c);
    const target = MODULE_LIST.filter((m) => m.id !== 'mobility').reduce((a, m) => a + m.weekly(c).target, 0);
    expect(mains(p)).toHaveLength(target);
    for (const d of p.days) expect(d.planned.length).toBeLessThanOrEqual(1);
    expect(p.tone).toBe('ok');
  });

  it('dagens plats är coachens förslag', () => {
    const c = ctx(at('2026-11-16T08:00:00'));
    const v = coach(c, MODULE_LIST);
    const p = planWeek(c, MODULE_LIST, v);
    const today = p.days.find((d) => d.today)!;
    if (v.primary.module === 'gym' || v.primary.module === 'run') expect(today.planned).toEqual([v.primary.module]);
  });

  it('lite tid kvar → "gör det i dag"', () => {
    // Friday, nothing done: more sessions left than days after today.
    const base = profile();
    const p = plan(ctx(at('2026-11-20T08:00:00'), [], profile({ gymDays: 1, enrollments: { ...base.enrollments, run: { programId: 'maintain', startedAt: base.createdAt } } }))); // 1 gym + 2 runs on Fri–Sun
    expect(p.tone).toBe('tight');
    expect(p.message).toMatch(/i dag/);
    expect(p.days.find((d) => d.today)!.planned).toHaveLength(1);
  });

  it('för många pass kvar → resten får vänta, inget trycks in', () => {
    const p = plan(ctx(at('2026-11-22T08:00:00'))); // Sunday
    expect(p.tone).toBe('over');
    expect(mains(p).length).toBeLessThanOrEqual(1);
  });

  it('allt klart → säger det', () => {
    const logs = [log('gym', '2026-11-16T10:00:00'), log('run', '2026-11-17T10:00:00'), log('gym', '2026-11-18T10:00:00'), log('run', '2026-11-19T10:00:00'), log('gym', '2026-11-19T18:00:00'), log('run', '2026-11-20T07:00:00')];
    const c = ctx(at('2026-11-20T12:00:00'), logs);
    const p = plan(c);
    const left = MODULE_LIST.filter((m) => m.id !== 'mobility').reduce((a, m) => a + Math.max(0, m.weekly(c).target - m.weekly(c).done), 0);
    if (left === 0) expect(p.tone).toBe('done');
    expect(p.days[0].done).toContain('gym');
  });

  it('valda träningsdagar används när de räcker', () => {
    const p = plan(ctx(at('2026-11-16T08:00:00'), [], profile({ gymDays: 1, trainingDays: [1, 3, 5, 6] })));
    for (const d of p.days.filter((x) => !x.today && x.planned.length)) expect([1, 3, 5, 6]).toContain(d.index);
  });

  it('coachen väljer lugnt på en dag som inte är vald när veckan ryms ändå', () => {
    const v = coach(ctx(at('2026-11-16T08:00:00'), [], profile({ trainingDays: [1, 2, 3, 4, 5, 6] })), MODULE_LIST);
    expect(['mobility', 'rest']).toContain(v.primary.module);
  });

  it('annan träning ersätter dagens pass och räknas i veckan', () => {
    const now = at('2026-11-18T18:00:00');
    const before = ctx(now);
    const gymBefore = MODULE_LIST.find((m) => m.id === 'gym')!.weekly(before).done;
    const other: SessionLog = { id: 'o1', module: 'other', type: 'sport', title: 'Fotboll', startedAt: '2026-11-18T17:00:00', minutes: 60, replaces: 'gym' };
    const c = ctx(now, [other]);
    expect(MODULE_LIST.find((m) => m.id === 'gym')!.weekly(c).done).toBe(gymBefore + 1);
    const v = coach(c, MODULE_LIST);
    expect(['mobility', 'rest']).toContain(v.primary.module);
    const p = planWeek(c, MODULE_LIST, v);
    expect(p.days.find((d) => d.today)!.planned).toHaveLength(0);
  });

  it('sjuk → pausat och inget planerat', () => {
    const p = plan(ctx(at('2026-11-18T08:00:00'), [], profile(), 'sjuk'));
    expect(p.tone).toBe('paused');
    expect(mains(p)).toHaveLength(0);
  });

  it('löpning blir aldrig tre dagar i rad, och inte dagen efter ett löppass när veckan ryms ändå', () => {
    const base = profile({ gymDays: 2 });
    const two = [log('run', '2026-11-18T10:00:00'), log('run', '2026-11-19T10:00:00')];
    const v3 = coach(ctx(at('2026-11-20T08:00:00'), two, base), MODULE_LIST);
    expect(v3.primary.module).not.toBe('run');
    expect([v3.primary, ...v3.alternatives].some((x) => x.module === 'run')).toBe(false);
    const one = [log('run', '2026-11-16T10:00:00')];
    const v2 = coach(ctx(at('2026-11-17T08:00:00'), one, base), MODULE_LIST);
    expect(v2.primary.module).not.toBe('run');
  });

  it('veckoplanen lägger inte löppass på dagar i rad när det går att undvika', () => {
    const p = plan(ctx(at('2026-11-16T08:00:00'), [], profile({ gymDays: 2 })));
    const runDays = p.days.filter((d) => d.planned.includes('run')).map((d) => d.index);
    for (let k = 1; k < runDays.length; k++) expect(runDays[k] - runDays[k - 1], runDays.join(',')).toBeGreaterThan(1);
  });
});

describe('Byta löpning mot gym', () => {
  it('kör du gym en löpdag läggs löpningen dagen efter – och löppassen sprids med vilodag', () => {
    const p = profile();
    const gymTue: SessionLog = { id: 'g1', module: 'gym', type: 'fb_b', title: 'Helkropp B', startedAt: '2026-12-01T18:00:00', minutes: 50,
      data: { kind: 'strength', exercises: [{ id: 'bench', name: 'B', sets: [{ kg: 60, reps: 8 }, { kg: 60, reps: 8 }, { kg: 60, reps: 8 }] }] } };
    const wed = ctx(at('2026-12-02T09:00:00'), [gymTue], p);
    const v = coach(wed, MODULE_LIST);
    expect(v.primary.module).toBe('run');
    const days = planWeek(wed, MODULE_LIST, v).days;
    const runDays = days.filter((d) => d.planned.includes('run')).map((d) => d.index);
    for (let k = 1; k < runDays.length; k++) expect(runDays[k] - runDays[k - 1], runDays.join(',')).toBeGreaterThan(1);
  });
});

describe('Planen håller', () => {
  it('tunga ben i går och planen sa helkropp i dag: benen får vila – varken helkropp eller intervaller', () => {
    const p = profile();
    const legs: SessionLog = { id: 'l1', module: 'gym', type: 'ul_lower', title: 'Underkropp', startedAt: '2026-12-01T18:00:00', minutes: 60,
      data: { kind: 'strength', exercises: [{ id: 'squat', name: 'K', sets: [{ kg: 100, reps: 5 }, { kg: 100, reps: 5 }, { kg: 100, reps: 5 }] }, { id: 'rdl', name: 'R', sets: [{ kg: 80, reps: 8 }, { kg: 80, reps: 8 }, { kg: 80, reps: 8 }] }] } };
    const wed = { ...ctx(at('2026-12-02T19:00:00'), [legs], p), plannedToday: ['gym'] };
    // The next full-body session would load the legs again: it waits a day, and no hard running either.
    const v = coach(wed, MODULE_LIST);
    expect(v.primary.module).not.toBe('gym');
    expect(v.primary.effort === 'hårt' && v.primary.module === 'run').toBe(false);
    expect(v.notes.some((x) => /väntar till i morgon/.test(x.text))).toBe(true);
    // without a plan from yesterday the coach decides freely as before
    const free = coach(ctx(at('2026-12-02T19:00:00'), [legs], p), MODULE_LIST).primary.module;
    expect(['gym', 'run', 'mobility']).toContain(free);
  });

  it('säkerhetsregler och dagsform går före planen', () => {
    const p = profile();
    const sick = { ...ctx(at('2026-12-02T09:00:00'), [], p, 'sjuk'), plannedToday: ['gym'] };
    expect(coach(sick, MODULE_LIST).primary.module).not.toBe('gym');
  });
});

describe('Trötta muskler flyttar gympasset', () => {
  // Push/pull/ben: nästa pass i ordningen är ett presspass, men i dag blev det drag med dips och axelpress.
  const p = profile({ daysPerWeek: 5, gymDays: 3, enrollments: { gym: { programId: 'ppl6', startedAt: '2026-11-30T10:00:00' }, run: { programId: '5k', startedAt: '2026-10-01T10:00:00' }, mobility: { programId: 'whole', startedAt: '2026-10-01T10:00:00' } } } as Partial<Profile>);
  const gym = (iso: string, type: string, ex: [string, number][]): SessionLog => ({ id: `g${n++}`, module: 'gym', type, title: type, startedAt: iso, minutes: 60,
    data: { kind: 'strength', exercises: ex.map(([id, s]) => ({ id, name: id, sets: Array.from({ length: s }, () => ({ kg: 20, reps: 8 })), feel: 2 as const })) } });
  const logs = [
    gym('2026-12-01T17:00:00', 'ppl_legs1', [['squat', 3]]), gym('2026-12-02T17:00:00', 'ppl_push1', [['bench', 3]]), gym('2026-12-03T17:00:00', 'ppl_pull1', [['pullup', 3]]),
    gym('2026-12-04T17:00:00', 'ppl_legs2', [['rdl', 3]]), gym('2026-12-05T17:00:00', 'ppl_push2', [['ohp', 3]]), gym('2026-12-08T17:00:00', 'ppl_pull2', [['cable_row', 3]]),
    log('run', '2026-12-07T17:00:00'), log('run', '2026-12-09T17:00:00'),
    gym('2026-12-10T17:00:00', 'ppl_legs1', [['pullup', 3], ['cable_row', 3], ['dips', 6], ['ohp', 3], ['lateral_db', 3]]),
  ];
  it('kvällen efter: i morgon blir det löpning, gympasset kommer dagen efter', () => {
    const c = ctx(at('2026-12-10T20:00:00'), logs, p);
    const days = plan(c).days;
    expect(days[4].planned).toEqual(['run']);
    expect([...days[5].planned, ...days[6].planned]).toContain('gym');
  });
  it('dagen efter: coachen föreslår löpning och förklarar varför', () => {
    const c = ctx(at('2026-12-11T08:00:00'), logs, p);
    const v = coach(c, MODULE_LIST);
    expect(v.primary.module).toBe('run');
    expect(v.notes.some((x) => /väntar till i morgon/.test(x.text) && /bröst/.test(x.text))).toBe(true);
  });
});

describe('Byta vilodag', () => {
  it('vila i dag: coachen föreslår vila, och dagens pass läggs på en senare dag i veckan', () => {
    const fri = { ...ctx(at('2026-12-11T08:00:00'), [log('run', '2026-12-07T17:00:00'), log('run', '2026-12-09T17:00:00')]), plannedToday: ['run'] };
    const before = plan(fri);
    const left = mains(before).length;
    const c = { ...fri, restToday: true };
    const v = coach(c, MODULE_LIST);
    expect(v.primary.module).toBe('rest');
    expect(v.notes.some((x) => /Vilodag i dag/.test(x.text))).toBe(true);
    const p = planWeek(c, MODULE_LIST, v);
    expect(p.days[4].planned).toEqual([]);
    expect(p.days.slice(5).flatMap((d) => d.planned).length).toBe(Math.min(left, 2));
  });
});

describe('Minimivecka', () => {
  const p = (minWeeks: string[]) => profile({ daysPerWeek: 6, gymDays: 3, minWeeks, enrollments: { gym: { programId: 'fullbody', startedAt: '2026-11-30T10:00:00' }, run: { programId: '10k', startedAt: '2026-11-30T10:00:00' }, mobility: { programId: 'whole', startedAt: '2026-11-30T10:00:00' } } } as Partial<Profile>);
  it('2 gym + 2 löp, Minimalist-pass och intervaller först; programmen pausas och tar vid veckan efter', async () => {
    const { programWeek } = await import('../modules/run/planner');
    const { deloadWeek } = await import('../modules/gym/planner');
    const mon = ctx(at('2026-12-14T08:00:00'), [log('run', '2026-12-01T17:00:00'), log('run', '2026-12-03T17:00:00'), { ...log('run', '2026-12-05T17:00:00'), type: 'long' }, log('run', '2026-12-08T17:00:00')], p(['2026-12-14']));
    // (Krav 5: programme weeks move on when the long run is done – week 1's long run is on 5 December.)
    const gym = MODULE_LIST.find((m) => m.id === 'gym')!, run = MODULE_LIST.find((m) => m.id === 'run')!;
    expect(gym.weekly(mon).target).toBe(2);
    expect(run.weekly(mon).target).toBe(2);
    expect(gym.nextSession(mon).type).toMatch(/^min_/);
    expect(['intervals', 'tempo', 'strides']).toContain(run.nextSession(mon).type);
    expect(mains(plan(mon))).toHaveLength(4);
    // The week after: the same programme week as the minimum week would have been.
    const next = { ...mon, now: at('2026-12-21T08:00:00') };
    const withLong = [{ ...log('run', '2026-12-17T17:00:00'), type: 'long' }, ...next.logs];
    expect(programWeek(next.profile, next.now, withLong)).toBe(programWeek(mon.profile, mon.now, mon.logs));
    expect(deloadWeek(next).week).toBe(deloadWeek(mon).week);
    expect(gym.weekly(next).target).toBe(3);
    // Without the minimum week the programme moves on.
    expect(programWeek(p([]), next.now, withLong)).toBe(programWeek(mon.profile, mon.now, mon.logs) + 1);
  });
});
