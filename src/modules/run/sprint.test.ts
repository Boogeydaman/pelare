// The sprint part of the easy run in Snabbare 5 km: phases, the same running minutes, and when it stays away.
import { describe, expect, it } from 'vitest';
import type { CheckIn, Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { MODULE, MODULE_LIST } from '../registry';
import { coach } from '../../core/coach';
import { easyMinutes, guard, next, runIsHard, segStats, weekSwaps } from './planner';
import { sprintAhead, sprintStep, stepText } from './sprint';
import { simulateRun } from './k10.sim';

const DAY = 864e5;
const MON = new Date('2026-11-16T17:00:00'); // a Monday
const at = (d: number) => new Date(MON.getTime() + d * DAY).toISOString();
/** week: the programme week it is now. */
const profile = (week: number, extra: Partial<Profile> = {}): Profile => ({
  goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
  enrollments: { run: { programId: '5k', startedAt: at(-7 * (week - 1)) } }, createdAt: at(-300), ...extra,
} as unknown as Profile);
const log = (d: number, type: string, m: number, extra: Partial<SessionLog> = {}, sprint?: [1 | 2 | 3, number, number?, number?]): SessionLog => ({
  id: `${d}${type}`, module: 'run', type, title: type, startedAt: at(d), minutes: m, feel: 2,
  data: { kind: 'run', segmentsDone: 3, runMin: m, longestRun: type === 'long' ? m : 10, ...(sprint ? { sprint: { phase: sprint[0], step: sprint[1], reps: sprint[2] ?? 5, done: sprint[3] ?? sprint[2] ?? 5 } } : {}) }, ...extra,
});
/** Three runs a week the last weeks; the easy one with n sprint sessions of phase 2+ behind it, one a week. */
const history = (later = 0, first = 0): SessionLog[] => {
  const out: SessionLog[] = [];
  for (let w = 1; w <= Math.max(4, later + first); w++) {
    const s: [1 | 2 | 3, number] | undefined = w <= later ? [later - w < 4 ? 2 : 3, later - w] : w <= later + first ? [1, later + first - w] : undefined;
    out.push(log(-7 * w + 5, 'long', 30), log(-7 * w + 2, 'intervals', 27), log(-7 * w, 'easy', 21, {}, s));
  }
  return out;
};
const ctx = (p: Profile, logs: SessionLog[], c: Partial<CheckIn> = {}, now = MON): ModuleCtx => ({
  profile: p, logs: [...logs].sort((a, b) => b.startedAt.localeCompare(a.startedAt)), tests: [], now, checkin: { date: now.toISOString().slice(0, 10), feeling: 'okej', minutes: 60, place: 'gym', ...c }, recentCheckins: [],
});
const segs = (s: ReturnType<typeof next>) => (s.content.kind === 'run' ? s.content.segments : []);

describe('Sprint i det lugna passet (Snabbare 5 km)', () => {
  it('inget före vecka 6, sedan stegringslopp – tre i testveckan', () => {
    expect(next(ctx(profile(5), history())).title).toBe('Lugn runda');
    const s = next(ctx(profile(6), history()));
    expect(s).toMatchObject({ title: 'Sprint + lugnt', type: 'easy', effort: 'lugnt', sprint: { phase: 1, reps: 4, rest: 75, pct: '80–85 % av max' } });
    expect(segs(s).some((x) => x.part === 'stride')).toBe(false);
    expect(next(ctx(profile(8), history())).sprint?.reps).toBe(3);
  });

  it('fas 2 och 3 följer planen och fortsätter sedan med en lätt vecka var fjärde', () => {
    const p = profile(1);
    const what = Array.from({ length: 12 }, (_, n) => { const s = sprintStep(p, history(n, 1), MON)!; return `${stepText(s)} ${s.pct} ${s.rest}`; });
    expect(what.slice(0, 8)).toEqual([
      '5 × 8 s i backe 80 % 120', '6 × 8 s i backe 85 % 120', '6 × 10 s i backe 85–90 % 120', '4 × 8 s i backe 80 % 120',
      '4 × 30 m på plan mark 85 % 180', '5 × 30 m på plan mark 90 % 180', '5 × 40 m på plan mark 90–95 % 180', '3 × 40 m på plan mark 85 % 180']);
    expect(sprintStep(p, history(11, 1), MON)!.light).toBe(true);
    expect(sprintAhead(profile(6), history(), MON, 4).map((x) => x && `${x.phase}.${x.reps}`)).toEqual(['1.4', '1.3', '2.5', '2.6']);
  });

  it('löptiden är exakt densamma som det lugna passets och under Skadevaktens tak, i alla faser', () => {
    for (let n = 0; n < 12; n++) for (const long of [27, 30, 36, 40]) {
      const logs = history(n, 1).map((l) => (l.type === 'long' && l.data?.kind === 'run' ? { ...l, data: { ...l.data, runMin: long, longestRun: long } } : l));
      const on = ctx(profile(1), logs), off = ctx(profile(1, { sprint: false }), logs);
      const a = next(on), b = next(off), g = guard(on.profile, on.logs, MON);
      expect(a.sprint, `steg ${n}`).toBeTruthy();
      expect(segs(a).filter((x) => x.effort !== 'gå').reduce((t, x) => t + x.seconds, 0)).toBe(easyMinutes(on, g) * 60);
      expect(segStats(segs(a)).runMin).toBe(segStats(segs(b)).runMin);
      expect(segStats(segs(a)).runMin).toBeLessThanOrEqual(g.maxMin);
      expect(a.minutes - b.minutes).toBeLessThanOrEqual(15);
    }
  });

  it('avstängd: precis som förut', () => {
    const s = next(ctx(profile(7, { sprint: false }), history()));
    expect(s.title).toBe('Lugn runda');
    expect(MODULE.run.program(ctx(profile(7, { sprint: false }), history())).thisWeek[0].title).toBe('Lugnt');
    expect(MODULE.run.program(ctx(profile(7), history())).thisWeek[0].title).toBe('Sprint + lugnt');
  });

  it('ingen sprint: valt bort i dag, trött, för lite tid, ont i baksida lår eller vad – steget ligger kvar', () => {
    const h = history(2, 1);
    for (const c of [
      ctx(profile(1, { sprintSkip: '2026-11-16' }), h), ctx(profile(1), h, { feeling: 'trott' }), ctx(profile(1), h, { minutes: 20 }),
      ctx(profile(1), h, { pain: { spot: 'baksida', level: 1 } }),
      ctx(profile(1), h.map((l) => (l.id === '-2long' ? { ...l, pain: 2, painSpot: 'halsena' as const } : l))),
    ]) {
      const s = next(c);
      expect(s.sprint, s.reasons[0].text).toBeUndefined();
      expect(s.title).toBe('Lugn runda');
      expect(sprintStep(c.profile, c.logs, c.now)!.step).toBe(2);
    }
    // Pain elsewhere, or a pain-free run after it: sprints again.
    expect(next(ctx(profile(1), h, { pain: { spot: 'rygg', level: 1 } })).sprint).toBeTruthy();
    expect(next(ctx(profile(1), h.map((l) => (l.id === '-5intervals' ? { ...l, pain: 2, painSpot: 'halsena' as const } : l)))).sprint).toBeTruthy();
  });

  it('en hel dag mellan intervaller och sprint, åt båda hållen, och aldrig två sprintpass samma vecka', () => {
    const h = history(2, 1);
    const wed = new Date(MON.getTime() + 2 * DAY);
    const swapped = (c: ModuleCtx) => weekSwaps(c, { ...next(c), type: 'long' }).find((x) => x.session.type === 'easy')!.session;
    expect(swapped(ctx(profile(1), [...h, log(1, 'intervals', 27)], {}, wed)).sprint).toBeUndefined();
    expect(swapped(ctx(profile(1), [...h, log(0, 'intervals', 27)], {}, wed)).sprint).toBeTruthy();
    // The day after the sprints: no intervals.
    const c = ctx(profile(1), [...h, log(0, 'easy', 21, {}, [2, 2])], {}, new Date(MON.getTime() + DAY));
    expect(coach(c, MODULE_LIST).primary.type).not.toBe('intervals');
    expect(swapped(ctx(profile(1), [...h, log(0, 'easy', 21, {}, [2, 2])], {}, wed)).sprint).toBeUndefined();
  });

  it('missad vecka eller mindre än hälften gjort: samma steg igen; minst 10 dagars uppehåll: fas 2 från början', () => {
    const p = profile(1), h = history(5, 1);
    expect(sprintStep(p, h, new Date(MON.getTime() + 7 * DAY))!.step).toBe(5);
    expect(sprintStep(p, [...h, log(0, 'easy', 21, {}, [3, 5, 5, 2])], new Date(MON.getTime() + 7 * DAY))!.step).toBe(5);
    expect(sprintStep(p, [...h, log(0, 'easy', 21, {}, [3, 5, 5, 3])], new Date(MON.getTime() + 7 * DAY))!.step).toBe(6);
    const back = [...h, log(12, 'easy', 15)];
    expect(sprintStep(p, back, new Date(MON.getTime() + 14 * DAY))).toMatchObject({ phase: 2, step: 0 });
  });

  it('tunga ben: påminnelsen bara efter ett riktigt tungt benpass dagen före', () => {
    const gym = (id: string, reps: number, sets = 3, d = -1): SessionLog => ({ id: 'g', module: 'gym', type: 'x', title: 'x', startedAt: at(d), minutes: 60, data: { kind: 'strength', exercises: [{ id, name: id, sets: Array.from({ length: sets }, () => ({ kg: 80, reps })) }] } });
    const says = (l: SessionLog) => next(ctx(profile(1), [...history(2, 1), l])).reasons.some((r) => /tunga ben/.test(r.text));
    expect(says(gym('squat', 6))).toBe(true);
    expect(says(gym('squat', 12))).toBe(false);
    expect(says(gym('leg_curl', 6))).toBe(false);
    expect(says(gym('squat', 6, 3, -2))).toBe(false);
  });

  it('gymmet: lika många pass, övningar och set med sprintdelen som utan, även om passet känns som 8 av 10', () => {
    expect(runIsHard(log(0, 'easy', 28, { effort: 9 }, [3, 6]))).toBe(false);
    for (const gymDays of [2, 3] as const) for (const who of ['Följsam', 'Ojämn'] as const) {
      const a = simulateRun({ program: '5k', gymDays, who, weeks: 18 }), b = simulateRun({ program: '5k', gymDays, who, weeks: 18, sprint: false });
      const gym = (r: typeof a) => r.weeks.reduce((x, w) => x + w.gym, 0);
      expect(gym(a), `${who} ${gymDays}`).toBeGreaterThanOrEqual(gym(b));
      expect(a.gymExercises).toBeGreaterThanOrEqual(b.gymExercises);
      expect(a.gymSets).toBeGreaterThanOrEqual(b.gymSets);
      expect(b.sprints).toHaveLength(0);
      if (who === 'Följsam') expect(a.sprints.map((x) => x.label)).toEqual(['1.0', '1.1', '1.2', '2.0', '2.1', '2.2', '2.3', '3.4', '3.5', '3.6', '3.7', '3.8', '3.9']);
    }
  }, 120000);
});
