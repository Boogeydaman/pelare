// Kravspec för löpdelen: acceptance tests per requirement.
import { describe, expect, it } from 'vitest';
import type { Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { DISTANCE, STAGES, easyShare, intervals, runIsHard, sessionLoad, guard, next, programWeek, testDistance, runLevel, runMin, segStats, stage, walkRun, walkRunRestDay } from './planner';
import { MODULE, MODULE_LIST } from '../registry';
import { coach } from '../../core/coach';
import { painState } from './pain';
import { abcTemplate, bodyPartFatigue, fatigue, lightLegs, muscleTargets } from '../gym/planner';
import { EX } from '../gym/exercises';
import { mainGoal, runsPerWeekOf } from '../common';
import { weekProposal } from '../hybrid';
import { TIRED_AT } from '../gym/config';
import type { RunSegment } from '../../core/types';
import { easyPace, plannedLongs, programProgress, raceFit, raceMinutes } from './race';
import { fiveKPace, paceZones } from './pace';
import { paceStatus } from './Player';
import { RULES } from '../../engine/rules';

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

describe('Krav 3: smärta', () => {
  const base = [log(2, 'easy', 25), log(5, 'intervals', 30, 10), log(7, 'long', 33), log(9, 'easy', 25), log(12, 'easy', 25)];
  const withCheckin = (c: Partial<ModuleCtx['checkin']>, logs = base, recent: ModuleCtx['recentCheckins'] = []) => {
    const x = ctx(profile('5k'), logs);
    return { ...x, checkin: { ...x.checkin, ...c }, recentCheckins: recent };
  };

  it('smärta 5/10 i vaden ger cykel, inte löpning', () => {
    const s = next(withCheckin({ pain: { spot: 'halsena', level: 5 } }));
    expect(s.type).toBe('bike');
    expect(runMin({ ...log(0, 'bike', 30), data: { kind: 'run', runMin: 30 } })).toBe(0);
  });

  it('smärta 6/10: ingen löpning och uppmaning att kontakta vården', () => {
    const c = withCheckin({ pain: { spot: 'kna', level: 7 } });
    expect(next(c).type).toBe('painrest');
    expect(painState(c).text).toMatch(/fysioterapeut/);
  });

  it('smärta 2/10 som är värre nästa morgon: lugnt nästa löppass och nivån 20 % lägre', () => {
    // A hard session would be next (intervals not done this week, three runs in 30 days, one this week).
    const logs = [{ ...log(1, 'easy', 25), pain: 2, painSpot: 'halsena' as const }, ...base.slice(2)];
    const before = next(withCheckin({}, logs));
    expect(before.effort).toBe('hårt');
    const after = next(withCheckin({ painTrend: 'varre' }, logs));
    expect(after.effort).not.toBe('hårt');
    expect(runLevel(profile('5k'), logs, NOW)).toBe(Math.floor(33 * 1.1));
    expect(runLevel(profile('5k', { runDrops: [NOW.toISOString()] }), logs, NOW)).toBe(Math.floor(33 * 0.8 * 1.1));
    // Still locked until two runs in a row are without pain over 3.
    const later = [{ ...log(-1, 'easy', 25) }, ...logs];
    const c = { ...withCheckin({}, later, [{ date: NOW.toISOString().slice(0, 10), feeling: 'okej', minutes: 60, place: 'gym', painTrend: 'varre' }]), now: new Date(NOW.getTime() + 2 * DAY) };
    expect(painState(c).hardLocked).toBe(true);
    const twice = { ...c, logs: [{ ...log(-1.5, 'easy', 25) }, ...later] };
    expect(painState(twice).hardLocked).toBe(false);
  });

  it('ont på samma plats i 14 dagar utan förbättring ger förslag om fysioterapeut', () => {
    const day = (d: number) => new Date(NOW.getTime() - d * DAY).toISOString().slice(0, 10);
    const recent = [13, 9, 5, 2].map((d) => ({ date: day(d), feeling: 'okej' as const, minutes: 45, place: 'gym' as const, pain: { spot: 'skenben' as const, level: 2 } }));
    expect(painState(withCheckin({ pain: { spot: 'skenben', level: 2 } }, base, recent)).seeCare).toMatch(/fysioterapeut/);
    expect(painState(withCheckin({ pain: { spot: 'skenben', level: 1 } }, base, recent)).seeCare).toBeUndefined();
  });
});

describe('Krav 8: gå-spring med tak per vecka och vilodag', () => {
  const p = profile('start', { enrollments: { run: { programId: 'start', startedAt: '2026-01-01' } } } as Partial<Profile>);
  const at = (iso: string, extra: Partial<SessionLog> = {}): SessionLog => ({ id: iso, module: 'run', type: 'walkrun', title: 'Gå-spring', startedAt: iso, minutes: 30, feel: 2, data: { kind: 'run', segmentsDone: 9, runMin: 12, longestRun: 3 }, ...extra });

  it('fem gå-spring-pass i veckan ger högst 3 steg per 7 dygn', () => {
    // Every day for three weeks (the rule against back-to-back days aside: logged anyway).
    const logs = Array.from({ length: 21 }, (_, d) => at(new Date(Date.UTC(2026, 1, 2 + d, 17)).toISOString()));
    expect(stage(p, logs)).toBeLessThanOrEqual(9);
    // Mon, Wed, Fri, Sat, Sun: no step the day after a run, max 3 a week.
    const five = [0, 2, 4, 5, 6, 7, 9, 11, 12, 13].map((d) => at(new Date(Date.UTC(2026, 1, 2 + d, 17)).toISOString()));
    expect(stage(p, five)).toBeLessThanOrEqual(6);
  });

  it('inget steg upp vid ansträngning över 6, smärta över 3 eller värre nästa morgon', () => {
    expect(stage(p, [at('2026-02-02T17:00:00Z', { effort: 7 })])).toBe(0);
    expect(stage(p, [at('2026-02-02T17:00:00Z', { pain: 4 })])).toBe(0);
    expect(stage(p, [at('2026-02-02T17:00:00Z')], [{ date: '2026-02-03', feeling: 'okej', minutes: 45, place: 'gym', painTrend: 'varre' }])).toBe(0);
    expect(stage(p, [at('2026-02-02T17:00:00Z', { effort: 6, pain: 3 })])).toBe(1);
  });

  it('inget föreslaget gå-spring-pass ligger dagen efter ett löppass', () => {
    const logs = [at('2026-02-02T17:00:00Z')];
    const c = ctx(p, logs, new Date('2026-02-03T17:00:00Z'));
    expect(walkRunRestDay(c)).toBe(true);
    const today = coach(c, MODULE_LIST);
    expect([today.primary, ...today.alternatives].some((s) => s.type === 'walkrun')).toBe(false);
    expect(MODULE.run.candidates(ctx(p, logs, new Date('2026-02-04T17:00:00Z')))[0].type).toBe('walkrun');
  });

  it('löpminuter per vecka: högst 30 % mer än två veckor tidigare över 60 min, annars högst 15 min mer per vecka', () => {
    const per = STAGES.map((_, i) => { const w = walkRun(i); return w.content.kind === 'run' ? segStats(w.content.segments).runMin : 0; });
    const weeks: number[] = [];
    for (let i = 0; i < per.length; i += 3) weeks.push(per.slice(i, i + 3).reduce((a, b) => a + b, 0));
    for (let w = 2; w < weeks.length; w++) {
      const before = weeks[w - 2];
      if (before > 60) expect(weeks[w], `vecka ${w + 1}`).toBeLessThanOrEqual(before * 1.3);
      else expect(weeks[w] - before, `vecka ${w + 1}`).toBeLessThanOrEqual(30);
    }
  });
});

describe('Krav 4: lugnt tempo, 5 km-tempot och rösten', () => {
  const test5 = (min: number) => ({ id: 't', module: 'run' as const, testId: '5k', value: min, unit: 'min', date: ago(10) });
  it('med 5 km-tempo 5:30/km är den lugna zonen 7:00/km eller långsammare, tempo 5–9 %', () => {
    const z = paceZones({ ...ctx(profile('5k'), []), tests: [test5(27.5)] })!;
    expect(z.easy[0]).toBeGreaterThanOrEqual(420);
    expect(z.tempo[0] / 330).toBeCloseTo(1.05, 2);
    expect(z.tempo[1] / 330).toBeCloseTo(1.09, 2);
  });

  it('ett vanligt lugnt pass på 6 km ändrar aldrig 5 km-tempot – ett markerat testpass gör det, en GPS-glitch inte', () => {
    const easyRun: SessionLog = { ...log(3, 'easy', 30), data: { kind: 'run', runMin: 30, longestRun: 30, distanceKm: 6, segmentsDone: 3 } };
    expect(fiveKPace(ctx(profile('5k'), [easyRun]))).toBeNull();
    const testRun: SessionLog = { ...log(3, 'test', 25), data: { kind: 'run', runMin: 25, longestRun: 0, distanceKm: 5, segmentsDone: 3, splits: [300, 300, 300, 300, 300] } };
    expect(fiveKPace(ctx(profile('5k'), [testRun]))!.p5).toBeCloseTo(300, 0);
    const glitch: SessionLog = { ...testRun, data: { ...testRun.data, splits: [300, 240, 300, 300, 300] } as SessionLog['data'] };
    expect(fiveKPace(ctx(profile('5k'), [glitch]))).toBeNull();
    const cooper = { id: 'c', module: 'run' as const, testId: 'cooper', value: 2400, unit: 'm', date: ago(20) };
    expect(fiveKPace({ ...ctx(profile('5k'), []), tests: [cooper] })!.source).toMatch(/12-minuters/);
  });

  it('på ett lugnt pass säger rösten aldrig "för långsamt", och är tyst i uppförsbacke', () => {
    for (const x of [1.5, 3, 10]) expect(paceStatus(x, 'green', true, null)).not.toBe('slow');
    expect(paceStatus(-3, 'green', true, null)).toBe('fast');
    expect(paceStatus(-3, 'green', true, 0.06)).toBeNull();
    expect(paceStatus(3, 'green', false, null)).toBe('slow');
  });
});

describe('Krav 9: ärliga texter', () => {
  it('ingen text om puls i löpdelen, och 20 km kallas inte halvmara', () => {
    const texts = JSON.stringify([MODULE.run.library, MODULE.run.programs, RULES.intervals, RULES.distribution]);
    // Heart rate only where it says the app does not measure it.
    expect(texts.replace(/Studien styrde (intensiteten )?med puls/g, '')).not.toMatch(/puls|zon 2/i);
    expect(texts).not.toMatch(/halvmara/i);
    expect(RULES.distribution.level).toBe('D');
  });
});

describe('Krav 5 och krav 1, andra delen: programveckor och loppet', () => {
  const START = '2026-09-07T10:00:00'; // a Monday
  const prof = (id: string, e: Record<string, unknown> = {}) => profile(id, { enrollments: { run: { programId: id, startedAt: START, ...e } } } as Partial<Profile>);
  const at = (iso: string, type: string, run: number, longest = run, kmv?: number): SessionLog => ({
    id: iso + type, module: 'run', type, title: type, startedAt: iso, minutes: run + 5, feel: 2, data: { kind: 'run', segmentsDone: 3, runMin: run, longestRun: longest, ...(kmv ? { distanceKm: kmv } : {}) },
  });

  it('ett missat långpass i programvecka 5 ger vecka 5 igen nästa kalendervecka', () => {
    const longs = plannedLongs('10k', []);
    expect(DISTANCE['10k'].weeks.length).toBe(8);
    const logs: SessionLog[] = [];
    // Weeks 1–4 done (long run on Saturday), week 5 only easy runs.
    for (let w = 0; w < 4; w++) logs.push(at(new Date(new Date(START).getTime() + (w * 7 + 5) * DAY).toISOString(), 'long', longs[w] as number));
    logs.push(at(new Date(new Date(START).getTime() + (4 * 7 + 2) * DAY).toISOString(), 'easy', 30));
    const week6 = new Date(new Date(START).getTime() + 5 * 7 * DAY + 3600e3);
    expect(programWeek(prof('10k'), week6, logs)).toBe(4);
    expect(programProgress(prof('10k'), logs, week6).repeats).toBe(1);
  });

  it('10 km med lugnt tempo 7:00/km: loppveckan visar 70 min, sista långpasset minst 59', () => {
    const longs = plannedLongs('10k', []);
    expect(raceMinutes('10k', [])).toBe(70);
    expect(longs[6]).toBeGreaterThanOrEqual(59);
    // At most 10 % more from one long run to the next (the lighter week 4 aside).
    // Raised step by step backwards from 59, the lighter week 4 as it was.
    expect(longs.slice(0, 7)).toEqual([39, 42, 46, 35, 50, 54, 59]);
    const build = [0, 1, 2, 4, 5, 6].map((i) => longs[i] as number);
    for (let i = 1; i < build.length; i++) expect(build[i] / build[i - 1]).toBeLessThanOrEqual(1.1);
    const t = testDistance(10, raceMinutes('10k', []), 59);
    expect(t.minutes).toBe(80); // 70 + 10 min walking
    expect(t.reasons.some((r) => /cirka 19 % längre/.test(r.text))).toBe(true);
  });

  it('med eget lugnt tempo från långpassen: 6:30/km ger 65 min', () => {
    const logs = [at('2026-11-14T10:00:00', 'long', 52, 52, 8), at('2026-11-07T10:00:00', 'long', 48, 48, 7.4), at('2026-10-31T10:00:00', 'long', 45, 45, 6.9)];
    expect(Math.round(easyPace(logs))).toBe(390);
    expect(raceMinutes('10k', logs)).toBe(65);
  });

  it('10 km (8 veckor) med ett lopp om 6 veckor ger en varning vid start', () => {
    const now = new Date('2026-11-16T10:00:00');
    const p = profile('10k', { enrollments: { run: { programId: '10k', startedAt: now.toISOString() } } } as Partial<Profile>);
    const f = raceFit(p, [], now, { index: 0, raceDate: '2026-12-26' })!;
    expect(f.weeksLeft).toBe(6);
    expect(f.behind).toBe(2);
    expect(raceFit(p, [], now, { index: 0, raceDate: '2027-01-09' })!.behind).toBe(0);
  });

  it('loppet läggs inte i loppveckan när planen inte hunnits – bara om du har valt att fortsätta', () => {
    const now = new Date('2026-12-21T10:00:00');
    const e = { raceDate: '2026-12-26' };
    expect(programWeek(prof('10k', e), now, [])).toBeLessThan(7);
    expect(programWeek(prof('10k', { ...e, raceAccepted: true }), now, [])).toBe(7);
  });
});

describe('Krav 6: belastning = ansträngning × minuter, gemensam med gymmet', () => {
  const r = (iso: string, type: string, run: number, extra: Partial<SessionLog> = {}, hard?: number): SessionLog => ({
    id: iso + type, module: 'run', type, title: type, startedAt: iso, minutes: run, ...extra,
    data: { kind: 'run', segmentsDone: 3, runMin: run, longestRun: run, ...(hard !== undefined ? { hardMin: hard } : {}) },
  });
  it('långpass på 49 och 51 minuter med samma ansträngning får nästan samma belastning; 60 min lugnt, 80 min hårt', () => {
    const a = sessionLoad(r('2026-12-01T10:00:00', 'long', 49)), b = sessionLoad(r('2026-12-01T10:00:00', 'long', 51));
    expect(b / a).toBeLessThan(1.05);
    expect(runIsHard(r('2026-12-01T10:00:00', 'long', 60))).toBe(false);
    expect(runIsHard(r('2026-12-01T10:00:00', 'long', 80))).toBe(true);
    expect(runIsHard(r('2026-12-01T10:00:00', 'easy', 30, { effort: 7 }))).toBe(true);
    expect(sessionLoad({ id: 'g', module: 'gym', type: 'A', title: 'A', startedAt: '2026-12-01T10:00:00', minutes: 50 })).toBe(300);
  });

  it('en vecka med lugn runda 30 min, 4 × 4 och långpass 45 min är cirka 15 % hårt, inte 35 %', () => {
    const ivs = segStats(intervals(10).content.kind === 'run' ? (intervals(10).content as { segments: RunSegment[] }).segments : []);
    expect(ivs.hardMin).toBe(16);
    const logs = [r('2026-12-14T17:00:00', 'easy', 30), r('2026-12-16T17:00:00', 'intervals', ivs.runMin, {}, ivs.hardMin), r('2026-12-19T10:00:00', 'long', 45)];
    const hard = 1 - easyShare(logs, new Date('2026-12-20T10:00:00'))!;
    expect(hard).toBeGreaterThan(0.12);
    expect(hard).toBeLessThan(0.17);
  });

  it('efter ett intervallpass räknas vaden som trött i gymmets passval nästa dag', () => {
    const iv = r('2026-12-16T17:00:00', 'intervals', 40, {}, 16);
    const f = fatigue([iv], new Date('2026-12-17T16:00:00'));
    expect(f.calves).toBeGreaterThan(TIRED_AT);
    expect(f.quads).toBeGreaterThan(TIRED_AT / 2);
    // …and the coach takes its leg load from the same model.
    expect(bodyPartFatigue([iv], new Date('2026-12-17T16:00:00')).legs).toBeGreaterThan(0.2);
  });
});

describe('Krav 7: hybridveckan styrs av ett huvudmål', () => {
  // NOW is a Friday; the week started Monday 16 November.
  const gymP = (run: string, extra: Partial<Profile> = {}) => profile(run, {
    gymDays: 3, enrollments: { run: { programId: run, startedAt: '2026-11-16T08:00:00' }, gym: { programId: 'rolling', startedAt: '2026-10-01T08:00:00' } }, ...extra,
  } as Partial<Profile>);

  it('startvärden: Löpning i 10, 15 och 20 km, Muskler annars – och det går att byta', () => {
    expect(mainGoal(gymP('10k'))).toBe('run');
    expect(mainGoal(gymP('20k'))).toBe('run');
    expect(mainGoal(gymP('5k'))).toBe('muscle');
    expect(mainGoal(gymP('10k', { mainGoal: 'muscle' }))).toBe('muscle');
  });

  it('Muskler: högst tre löppass och högst ett hårt – med hårt långpass blir fartpasset stegringar', () => {
    const p = gymP('20k', { mainGoal: 'muscle' });
    expect(runsPerWeekOf(p)).toBe(3);
    expect(runsPerWeekOf(gymP('20k'))).toBe(4);
    // Programme week 9 of 20 km: a 103-minute long run (hard) and intervals.
    const c = ctx({ ...p, enrollments: { ...p.enrollments, run: { programId: '20k', startedAt: '2026-11-16T08:00:00', week0: 8 } } } as Profile,
      [log(4, 'easy', 60, 60), log(9, 'long', 95, 95), log(16, 'long', 90, 90), log(23, 'long', 86, 86)]);
    const s = next(c);
    expect(s.type).toBe('strides');
  });

  it('Löpning: benmålen i gymmet × 0,6, och gympasset före långpasset får lätta ben', () => {
    const goal = (p: Profile) => muscleTargets({ profile: p, logs: [], tests: [], now: NOW, checkin: { date: '2026-11-20', feeling: 'okej', minutes: 60, place: 'gym' } } as ModuleCtx).per;
    const run = goal(gymP('10k')), mus = goal(gymP('10k', { mainGoal: 'muscle' }));
    expect(run.quads!.goal / mus.quads!.goal).toBeCloseTo(0.6, 1);
    expect(run.chest!.goal).toBe(mus.chest!.goal);
    // This week's easy and quality runs are done, so the long run is next: light legs today.
    const c = ctx(gymP('10k'), [log(4, 'easy', 30, 30), log(2, 'tempo', 30, 10), log(10, 'long', 40, 40)]);
    expect(lightLegs(c)).toBe(true);
    const s = MODULE.gym.nextSession(c);
    const items = s.content.kind === 'strength' ? s.content.items : [];
    const legSets = items.filter((i) => ['quads', 'hamstrings', 'glutes', 'calves'].some((m) => EX[i.id]?.primary.includes(m as never))).reduce((a, i) => a + i.sets, 0);
    expect(legSets).toBeLessThanOrEqual(4);
    expect(items.some((i) => ['squat', 'hack_squat', 'rdl', 'front_squat', 'deadlift', 'leg_press'].includes(i.id))).toBe(false);
    expect(lightLegs(ctx(gymP('10k', { mainGoal: 'muscle' }), c.logs))).toBe(false);
  });

  it('sittande vadpress ersätter stående i pass C med ett aktivt löpprogram', () => {
    expect(EX.seated_calf.primary).toEqual(['calves']);
    expect(abcTemplate(gymP('5k'), 'C').slots.some((x) => x.ex === 'seated_calf')).toBe(true);
    expect(abcTemplate(gymP('5k'), 'A').slots.some((x) => x.ex === 'calf')).toBe(true);
    expect(abcTemplate({ ...gymP('5k'), enrollments: { gym: { programId: 'rolling', startedAt: '2026-10-01' } } } as unknown as Profile, 'C').slots.some((x) => x.ex === 'seated_calf')).toBe(false);
  });

  it('veckoförslaget: samma dag med minst 6 timmar emellan bara när inget annat går', () => {
    expect(weekProposal(gymP('5k'))!.sameDay).toBe(false);
    expect(weekProposal(gymP('10k'))!.sameDay).toBe(false);
    expect(weekProposal(gymP('20k', { mainGoal: 'muscle' }))!.sameDay).toBe(false);
    const w = weekProposal(gymP('20k'))!;
    expect(w.sameDay).toBe(true);
    expect(w.text).toMatch(/6 timmar/);
    // The gym session closest before the long run has light legs.
    expect(w.days.some((d) => d.light)).toBe(true);
  });
});
