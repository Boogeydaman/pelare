import { PROGRAM_BY_ID } from './programs';
import { describe, expect, it } from 'vitest';
import type { ExerciseResult, Feel, Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { EX, EXERCISES, type Muscle } from './exercises';
import { gymProgramFor, weeklySplit } from '../common';
import { build, equipmentAt, extraExercises, muscleTargets, nextTemplate, resolve, rollingNext, target, volume } from './planner';
import { PROGRAMS } from './programs';
import { gymRecords } from './progress';
import { HOWTO } from './howto';
import { ANIMS } from '../../shared/ui/poses';
import { placed } from '../../shared/ui/skeleton';
import { frameAt } from '../../shared/ui/Figure';
import { STRETCH_HOW } from '../mobility/howto';
import { STRETCHES, STRETCH_ANIM } from '../mobility/stretches';

const NOW = new Date('2026-11-20T17:00:00');
const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000).toISOString();

const profile = (p: Partial<Profile> = {}): Profile => ({
  goals: { gym: 'stronger', run: '5k', mobility: 'front_split' }, daysPerWeek: 4, places: ['gym', 'home'], homeEquipment: [],
  enrollments: { gym: { programId: 'fullbody', startedAt: ago(24 * 30) }, run: { programId: '5k', startedAt: ago(24 * 30) }, mobility: { programId: 'front_split', startedAt: ago(24 * 30) } },
  createdAt: ago(24 * 60), ...p,
});
const ctx = (p: Partial<ModuleCtx> = {}): ModuleCtx => ({
  profile: profile(), logs: [], tests: [], now: NOW,
  checkin: { date: '2026-11-20', feeling: 'okej', minutes: 60, place: 'gym' }, ...p,
});
const log = (h: number, results: [id: string, kg: number, reps: number[], feel?: Feel][]): SessionLog => ({
  id: Math.random().toString(36), module: 'gym', type: 'full_a', title: 'Pass', startedAt: ago(h), minutes: 50,
  data: { kind: 'strength', exercises: results.map(([id, kg, reps, feel]): ExerciseResult => ({ id, name: EX[id].name, sets: reps.map((r) => ({ kg, reps: r })), feel: feel ?? 2 })) },
});

describe('Övningsbiblioteket', () => {
  it('alla länkar (lättare, svårare, ersättare) pekar på övningar som finns', () => {
    for (const e of EXERCISES) {
      for (const id of [e.easier, e.harder, ...(e.alt ?? [])].filter(Boolean) as string[]) {
        expect(EX[id], `${e.id} → ${id}`).toBeDefined();
      }
      if (e.harder) expect(EX[e.harder].easier, `${e.harder} ska peka tillbaka på ${e.id}`).toBe(e.id);
    }
  });

  it('har minst 60 övningar och en kroppsviktsvariant för varje grundrörelse', () => {
    expect(EXERCISES.length).toBeGreaterThanOrEqual(60);
    const home = equipmentAt(profile(), 'home');
    for (const id of ['squat', 'bench', 'pullup', 'ohp', 'rdl', 'oh_triceps', 'preacher_curl', 'cable_crunch']) {
      const r = resolve(id, home);
      expect(r, id).not.toBeNull();
      expect(r!.needs).toEqual([]);
    }
  });
});

describe('Programmen', () => {
  const groups: Record<string, Muscle[]> = { bröst: ['chest'], rygg: ['lats', 'upper_back'], framsida: ['quads'], baksida: ['hamstrings', 'glutes'] };

  it('träffar bröst, rygg och ben minst två gånger i veckan', () => {
    // The hip rehab programme is phase-based and hip-focused, tested on its own below.
    for (const p of PROGRAMS.filter((x) => x.id !== 'hip_rehab')) {
      const week = Array.from({ length: p.perWeek }, (_, i) => p.sessions[i % p.sessions.length]);
      for (const [name, muscles] of Object.entries(groups)) {
        const times = week.filter((s) => s.slots.some((x) => EX[x.ex].primary.some((m) => muscles.includes(m)))).length;
        expect(times, `${p.name}: ${name}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('håller sig under taket på cirka 10 set per muskel och pass', () => {
    for (const p of PROGRAMS) for (const s of p.sessions) {
      const v: Record<string, number> = {};
      for (const x of s.slots) {
        EX[x.ex].primary.forEach((m) => (v[m] = (v[m] ?? 0) + x.sets));
        EX[x.ex].secondary.forEach((m) => (v[m] = (v[m] ?? 0) + x.sets * 0.5));
      }
      for (const [m, n] of Object.entries(v)) expect(n, `${s.title}: ${m}`).toBeLessThanOrEqual(10);
    }
  });
});

describe('Progression', () => {
  it('alla set på toppen av intervallet → minsta viktökningen', () => {
    const t = target(EX.squat, [log(72, [['squat', 80, [10, 10, 10]]])]);
    expect(t.kg).toBe(82.5);
    expect(t.reps).toBe(6);
  });

  it('inte på toppen → samma vikt, en rep till i varje set', () => {
    const t = target(EX.squat, [log(72, [['squat', 80, [8, 8, 7]]])]);
    expect(t.kg).toBe(80);
    expect(t.targets).toEqual([9, 9, 8]);
  });

  it('två pass i rad med färre reps på samma vikt → vikten sänks 7,5 %', () => {
    const t = target(EX.squat, [log(72, [['squat', 80, [5, 5, 4], 3]]), log(168, [['squat', 80, [6, 5, 5], 3]]), log(240, [['squat', 80, [7, 6, 6]]])]);
    expect(t.kg).toBe(75);
    expect(t.note).toMatch(/Två pass i rad med färre reps/);
  });

  it('kroppsvikt: toppen nådd → nästa steg i stegen', () => {
    const t = target(EX.pushup, [log(72, [['pushup', 0, [20, 20, 20]]])]);
    expect(t.ex.id).toBe('decline_pushup');
  });

  it('kroppsvikt: fortsätter på den svåraste varianten du har gjort', () => {
    const t = target(EX.pushup, [log(72, [['decline_pushup', 0, [10, 9, 9]]]), log(168, [['pushup', 0, [20, 20, 20]]])]);
    expect(t.ex.id).toBe('decline_pushup');
    expect(t.targets).toEqual([11, 10, 10]);
  });

  it('ingen historik → kalibrering', () => {
    expect(target(EX.squat, []).kg).toBeNull();
    expect(target(EX.pushup, []).kg).toBe(0);
  });
});

describe('Passbyggaren', () => {
  it('hemma utan utrustning blir allt kroppsvikt', () => {
    const s = build(ctx({ checkin: { date: '2026-11-20', feeling: 'okej', minutes: 60, place: 'home' } }), PROGRAMS[0].sessions[0]);
    expect(s.content.kind).toBe('strength');
    if (s.content.kind === 'strength') for (const i of s.content.items) expect(EX[i.id].needs, i.id).toEqual([]);
  });

  it('ryms i tillgänglig tid', () => {
    for (const minutes of [25, 35, 45]) {
      const s = build(ctx({ checkin: { date: '2026-11-20', feeling: 'okej', minutes, place: 'gym' } }), PROGRAMS[1].sessions[0]);
      expect(s.minutes, `${minutes} min`).toBeLessThanOrEqual(minutes);
    }
  });

  it('räknar veckovolym med sekundära muskler som halva set', () => {
    const v = volume([log(10, [['bench', 60, [8, 8, 8]]])], new Date(NOW.getTime() - 7 * 864e5));
    expect(v.chest).toBe(3);
    expect(v.triceps).toBe(1.5);
  });

  it('nedprioriterar passet när musklerna fortfarande är trötta (krav 6: trötthet över 1,5)', () => {
    // 4 hard sets 20 h ago: 4 × 0.8 × e^(−20/36) ≈ 1.8 – tired. 3 sets would be 1.4 – not tired.
    const recent = log(20, [['squat', 80, [8, 8, 8, 8]], ['incline_bench', 60, [8, 8, 8, 8]], ['cs_row', 50, [10, 10, 10, 10]]]);
    expect(build(ctx({ logs: [recent] }), PROGRAMS[0].sessions[0]).penalty).toBeGreaterThan(0);
    const lighter = log(20, [['squat', 80, [8, 8, 8]], ['incline_bench', 60, [8, 8, 8]], ['cs_row', 50, [10, 10, 10]]]);
    expect(build(ctx({ logs: [lighter] }), PROGRAMS[0].sessions[0]).penalty).toBe(0);
  });

  it('krav 4: mål per muskel följer målet och prioriteten, och tiden skalar ner dem', () => {
    const at = (gym: Profile['goals']['gym'], minutes = 60, extra: Partial<Profile> = {}) => muscleTargets({ profile: profile({ goals: { gym, run: '5k', mobility: 'general' }, gymDays: 3, ...extra }), checkin: { date: '2026-11-20', feeling: 'okej', minutes, place: 'gym' } });
    expect(at('muscle').per.chest).toEqual({ min: 9, goal: 12 });
    expect(at('muscle').per.rear_delt).toEqual({ min: 4, goal: 8 });
    expect(at('muscle').per.glutes).toBeUndefined();
    expect(at('stronger').per.chest).toEqual({ min: 6.5, goal: 8.5 });
    expect(at('maintain').per.chest).toEqual({ min: 3.5, goal: 5 });
    expect(at('muscle', 60, { musclePriority: { side_delt: 'fokus', biceps: 'underhåll' } }).per.side_delt).toEqual({ min: 10.5, goal: 15.5 });
    expect(at('muscle', 60, { musclePriority: { biceps: 'underhåll' } }).per.biceps).toEqual({ min: 2.5, goal: 4 });
    // The explosive start's five minutes are not lifting time; without it 45 minutes reach 80 %.
    const short = at('muscle', 45);
    expect(short.note).toBe('Med 3 pass à 45 min räcker tiden till ungefär 70 % av målet.');
    expect(at('muscle', 45, { explosive: false }).note).toBe('Med 3 pass à 45 min räcker tiden till ungefär 80 % av målet.');
    expect(short.per.chest!.goal).toBeLessThan(12);
    expect(at('muscle', 60).note).toBeUndefined();
  });

  it('krav 4: koefficienter – knäböj bygger inte baksida lår, uppvärmning och bärövningar räknas inte', () => {
    const v = volume([log(24, [['squat', 80, [8, 8, 8]], ['multi_lunge', 0, [10, 10]], ['deadlift', 100, [5, 5]], ['chinup', 0, [8, 8]]])], new Date(0));
    expect(v.hamstrings).toBe(1); // deadlift 2 × 0.5
    expect(v.quads).toBe(3 + 1); // squat 3, deadlift 2 × 0.5
    expect(v.biceps).toBe(1); // chin-ups 2 × 0.5
  });

  it('krav 7: en övning där sista setet hade 4+ reps kvar räknas till hälften', () => {
    const l = log(24, [['bench', 60, [10, 10, 10]]]);
    if (l.data?.kind === 'strength') { l.data.exercises[0].rir = 4; delete l.data.exercises[0].feel; }
    expect(volume([l], new Date(0)).chest).toBe(1.5);
  });

  it('efter tio dagars uppehåll: 10 % lättare och ett set färre', () => {
    const old = log(24 * 12, [['squat', 100, [10, 10, 10]]]);
    const s = build(ctx({ logs: [old] }), PROGRAMS[0].sessions[0]);
    if (s.content.kind !== 'strength') throw new Error();
    const sq = s.content.items.find((i) => i.id === 'squat')!;
    expect(sq.kg).toBe(92.5); // 100 + 2.5 progression, then −10 % → 92.25 → 92.5
    expect(sq.sets).toBe(2);
    expect(s.reasons.some((r) => r.text.includes('dagar sedan senaste gympasset'))).toBe(true);
  });

  it('visar vad du gjorde förra gången', () => {
    const s = build(ctx({ logs: [log(72, [['squat', 80, [8, 8, 7]]])] }), PROGRAMS[0].sessions[0]);
    if (s.content.kind !== 'strength') throw new Error();
    expect(s.content.items.find((i) => i.id === 'squat')!.last).toMatch(/80 kg × 8, 8, 7/);
  });
});

describe('Rekord', () => {
  it('tyngre vikt än tidigare är ett rekord, första gången är det inte', () => {
    const first = log(200, [['squat', 80, [8, 8, 8]]]);
    expect(gymRecords([], first)).toEqual([]);
    const heavier = log(10, [['squat', 85, [6, 6, 6]]]);
    expect(gymRecords([first], heavier)[0].detail).toMatch(/85 kg/);
  });

  it('fler reps på samma vikt är ett rekord, och kroppsvikt räknar reps', () => {
    const a = log(200, [['squat', 80, [8, 8, 8]], ['pullup', 0, [6, 6, 5]]]);
    const b = log(10, [['squat', 80, [10, 9, 9]], ['pullup', 0, [8, 7, 6]]]);
    const r = gymRecords([a], b);
    expect(r.some((x) => x.detail.includes('80 kg × 10'))).toBe(true);
    expect(r.some((x) => x.detail.includes('8'))).toBe(true);
  });
});

describe('På resa och veckans fördelning', () => {
  it('på resa: dagens programpass i kroppsvikt, med samma typ så att det räknas i programmet', () => {
    const c = ctx({ checkin: { date: '2026-11-20', feeling: 'okej', minutes: 60, place: 'travel' } });
    const { tpl } = nextTemplate(c, PROGRAMS[0]);
    const s = build(c, tpl);
    expect(s.type).toBe(tpl.type);
    if (s.content.kind === 'strength') for (const i of s.content.items) expect(EX[i.id].needs, i.id).toEqual([]);
    // After logging it, the program moves on to the next session.
    const logged: SessionLog = { id: 'x', module: 'gym', type: s.type, title: s.title, startedAt: ago(1), minutes: 40 };
    expect(nextTemplate(ctx({ logs: [logged] }), PROGRAMS[0]).tpl.type).not.toBe(tpl.type);
  });

  it('gympass är ditt eget val och löppassen följer löpprogrammet', () => {
    for (const gymDays of [1, 2, 3, 4]) {
      const { gym, run } = weeklySplit(profile({ gymDays }), 4, 4);
      expect(gym).toBe(gymDays);
      expect(run).toBe(4);
    }
    // Older profiles without a gym choice still get at least two gym sessions.
    for (const d of [2, 3, 4, 5, 6]) expect(weeklySplit(profile({ daysPerWeek: d }), 4, 3).gym, `${d} dagar`).toBeGreaterThanOrEqual(2);
    expect(gymProgramFor(2, ['gym'], [])).toBe('minimal');
    expect(gymProgramFor(3, ['gym'], [])).toBe('fullbody');
    expect(gymProgramFor(4, ['gym'], [])).toBe('upperlower');
    expect(gymProgramFor(3, ['home'], ['dumbbell'])).toBe('home_db');
  });
});

describe('Uppvärmning', () => {
  it('rampset före första tunga lyftet: 50 %, 70 % och 85 %, och färre före nästa', () => {
    const logs = [log(48, [['squat', 100, [8, 8, 8]], ['incline_bench', 60, [8, 8, 8]]])];
    const p = build(ctx({ logs }), PROGRAMS[0].sessions[0]);
    if (p.content.kind !== 'strength') throw new Error();
    const sq = p.content.items.find((i) => i.id === 'squat')!;
    expect(sq.warmup?.map((w) => w.reps)).toEqual([8, 4, 2]);
    expect(sq.warmup?.[0].kg).toBe(50);
    expect(sq.warmup!.every((w) => w.kg < sq.kg!)).toBe(true);
    const bench = p.content.items.find((i) => i.id === 'incline_bench')!;
    expect(bench.warmup?.length).toBe(2);
    const later = p.content.items.slice(2);
    expect(later.every((i) => !i.warmup)).toBe(true);
  });
});

describe('Rullande program', () => {
  it('blandar alla pass, upprepar inte samma pass i rad och undviker trötta muskler', () => {
    const prog = PROGRAM_BY_ID.rolling;
    expect(prog.sessions.length).toBeGreaterThanOrEqual(12);
    const logs: SessionLog[] = [];
    const picked: string[] = [];
    for (let k = 0; k < 8; k++) {
      // One session every second day, oldest first.
      const now = new Date(NOW.getTime() + k * 48 * 3600_000);
      const c = ctx({ now, logs, profile: profile({ enrollments: { ...profile().enrollments, gym: { programId: 'rolling', startedAt: ago(24) } } }) });
      const tpl = nextTemplate(c, prog).tpl;
      picked.push(tpl.type);
      logs.push({ id: `r${k}`, module: 'gym', type: tpl.type, title: tpl.title, startedAt: now.toISOString(), minutes: 50,
        data: { kind: 'strength', exercises: tpl.slots.map((sl) => ({ id: sl.ex, name: EX[sl.ex].name, sets: Array.from({ length: sl.sets }, () => ({ kg: 20, reps: 8 })), feel: 2 })) } });
    }
    for (let k = 1; k < picked.length; k++) expect(picked[k], picked.join(', ')).not.toBe(picked[k - 1]);
    expect(new Set(picked).size, picked.join(', ')).toBeGreaterThanOrEqual(5);
  });
});

describe('Instruktioner och figurer', () => {
  it('varje gymövning har tre steg och en figur som finns', () => {
    for (const e of EXERCISES) {
      expect(HOWTO[e.id], e.id).toBeDefined();
      expect(HOWTO[e.id].how.length, e.id).toBe(3);
      expect(ANIMS[HOWTO[e.id].anim], `${e.id} → ${HOWTO[e.id].anim}`).toBeDefined();
    }
  });

  it('varje stretch har en egen figur och steg-för-steg-instruktioner', () => {
    for (const s of STRETCHES) {
      expect(ANIMS[STRETCH_ANIM[s.id]], `${s.id} → ${STRETCH_ANIM[s.id]}`).toBeDefined();
      expect(STRETCH_HOW[s.id]?.how.length ?? 0, s.id).toBeGreaterThanOrEqual(3);
      expect(s.cue, s.id).toBe(STRETCH_HOW[s.id].cue);
    }
  });

  it('negativ eller ogiltig fas kraschar inte (animationens första bildruta)', () => {
    for (const a of Object.values(ANIMS)) for (const ph of [-0.001, -0.5, 1, 1.2, NaN]) {
      const { i, j } = frameAt(a, ph);
      expect(a.frames[i] && a.frames[j]).toBeTruthy();
    }
  });

  it('alla figurer går att rita i varje läge och håller sig i bild', () => {
    for (const [k, a] of Object.entries(ANIMS)) {
      for (let ph = 0; ph < 1; ph += 0.05) {
        const { i, j, t } = frameAt(a, ph);
        const { pose } = placed(a, i, j, t);
        for (const [joint, [x, y]] of Object.entries(pose)) {
          expect(Number.isFinite(x) && Number.isFinite(y), `${k} ${joint}`).toBe(true);
          expect(x > -10 && x < 130 && y > -14 && y < 116, `${k} ${joint} (${x.toFixed(0)}, ${y.toFixed(0)}) @${ph.toFixed(2)}`).toBe(true);
        }
      }
    }
  });
});

describe('Bålpass att följa med', () => {
  it('varje övning har tre steg och en figur, och passen håller utlovad tid', async () => {
    const { ABS, AB_WORKOUTS, circuitMinutes } = await import('./abs');
    for (const [id, a] of Object.entries(ABS)) {
      expect(a.how.length, id).toBe(3);
      expect(ANIMS[a.anim], `${id} → ${a.anim}`).toBeDefined();
    }
    for (const w of AB_WORKOUTS) {
      for (const x of w.items) expect(ABS[x.id], `${w.type}: ${x.id}`).toBeDefined();
      expect(circuitMinutes(w.items), w.title).toBe(w.minutes);
      expect(w.type.startsWith('core_abs')).toBe(true);
      expect(w.items[w.items.length - 1].rest, `${w.title}: ingen vila efter sista`).toBe(0);
    }
  });

  it('tvåsidiga övningar delas på mitten, och bålpassen växlar mellan set och följ med', async () => {
    const { circuitSteps } = await import('./CircuitPlayer');
    const steps = circuitSteps([{ id: 'side_plank_dip', name: 'x', cue: '', seconds: 44, rest: 15, sides: 2 }]);
    expect(steps.map((s) => s.seconds)).toEqual([22, 22]);
    expect(steps[1].rest).toBe(15);
    const { coreSession } = await import('./core');
    const cx = (n: number) => ctx({ logs: Array.from({ length: n }, (_, i) => ({ id: `c${i}`, module: 'gym' as const, type: i % 2 ? 'core_abs5' : 'core_a', title: '', startedAt: '2026-11-20T10:00:00', minutes: 8 })) });
    expect(coreSession(cx(0)).content.kind).toBe('strength');
    expect(coreSession(cx(1)).content.kind).toBe('circuit');
  });
});

describe('Push/pull/ben 6×', () => {
  it('sex pass – ben, press och drag två gånger var – och väljs vid sex gympass', async () => {
    const { gymProgramFor } = await import('../common');
    const p = PROGRAMS.find((x) => x.id === 'ppl6')!;
    expect(p.sessions.length).toBe(6);
    expect(p.perWeek).toBe(6);
    for (const s of p.sessions) for (const x of s.slots) expect(EX[x.ex], `${s.type}: ${x.ex}`).toBeDefined();
    expect(gymProgramFor(6, ['gym'], [])).toBe('ppl6');
    expect(gymProgramFor(4, ['gym'], [])).toBe('upperlower');
  });
});

describe('Vila mellan set', () => {
  it('tunga basövningar 3–5 min, isolering 1–2 min, aldrig under en minut utanför rehab', async () => {
    const { restFor } = await import('./planner');
    expect(restFor(EX.squat, [3, 5])[0]).toBe(300);
    expect(restFor(EX.squat, [6, 10])[0]).toBe(240);
    expect(restFor(EX.bench, [6, 10])[0]).toBe(180);
    expect(restFor(EX.lateral_db, [12, 15])[0]).toBe(90);
    for (const e of Object.values(EX)) if (e.group !== 'Höftrehab') expect(restFor(e, e.reps)[1], e.id).toBeGreaterThanOrEqual(60);
  });
});

describe('Dynamisk progression vid nytt repintervall', () => {
  const withRange = (l: SessionLog, range: [number, number], rir?: number): SessionLog =>
    ({ ...l, data: l.data?.kind === 'strength' ? { ...l.data, exercises: l.data.exercises.map((e) => ({ ...e, range, ...(rir !== undefined ? { rir } : {}) })) } : l.data });

  it('samma intervall: vanlig dubbelprogression', () => {
    const t = target(EX.squat, [withRange(log(72, [['squat', 80, [10, 10, 10]]]), [6, 10])], [6, 10]);
    expect(t.kg).toBe(82.5);
    expect(t.load).toBeUndefined();
  });

  it('nytt intervall: vikt från beräknat max med RIR, avrundat nedåt', async () => {
    const { estMax, kgFor } = await import('./planner');
    const last = withRange(log(72, [['squat', 80, [8, 8, 7]]]), [6, 10], 2);
    const max = estMax((last.data as { exercises: ExerciseResult[] }).exercises[0]);
    expect(Math.round(max)).toBe(107); // 80 × (1 + (8 + 2)/30)
    const t = target(EX.squat, [last], [4, 4]);
    expect(t.kg).toBe(Math.floor(kgFor(max, 4, 2) / 2.5) * 2.5); // 89,1 → 87,5
    expect(t.kg).toBe(87.5);
    expect(t.load).toMatch(/beräknat max/);
    // and down to a higher range: lighter
    expect(target(EX.squat, [withRange(log(72, [['squat', 100, [4, 4, 4]]]), [3, 5], 2)], [10, 12]).kg).toBe(85); // 120 / 1,4 = 85,7
  });

  it('procent från programmet går före RIR-regeln, och träningsmax är 90 %', () => {
    const last = withRange(log(72, [['squat', 80, [8, 8, 7]]]), [6, 10], 2);
    expect(target(EX.squat, [last], [4, 4], { pct: { of: 0.8, base: '1rm' } }).kg).toBe(85); // 0,8 × 106,7 = 85,3
    const tm = target(EX.squat, [last], [4, 4], { pct: { of: 0.8, base: 'tm' } });
    expect(tm.kg).toBe(75); // 0,8 × 96 = 76,8 → 75
    expect(tm.load).toMatch(/träningsmax/);
  });

  it('övningsspecifikt: knäböjens max påverkar inte bänkpressen', () => {
    const logs = [withRange(log(72, [['squat', 140, [5, 5, 5]], ['bench', 60, [10, 10, 9]]]), [8, 10], 2)];
    const b = target(EX.bench, logs, [4, 4]);
    expect(b.kg).toBeLessThan(80);
    expect(b.load).toMatch(/beräknat max 8\d/);
  });

  it('gamla loggar utan intervall: räknas om när det som gjordes ligger långt utanför', () => {
    const t = target(EX.squat, [log(72, [['squat', 80, [8, 8, 7]]])], [4, 4]);
    expect(t.load).toBeDefined();
    expect(t.kg).toBeGreaterThan(82.5);
  });
});

describe('Justering under passet och stabilare max', () => {
  it('efter första setet: för lätt höjs, för tungt sänks, nära rätt lämnas', async () => {
    const { adjustKg } = await import('./planner');
    expect(adjustKg(80, 8, 5, 8, 2.5)).toBe(85); // 4+ kvar vid 8 → tyngre (max 15 %)
    expect(adjustKg(80, 8, 0, 8, 2.5)).toBe(75); // inget kvar → lättare
    expect(adjustKg(80, 8, 2, 8, 2.5)).toBeNull(); // rätt
    expect(adjustKg(80, 8, 3, 8, 2.5)).toBeNull(); // nära rätt – ingen ändring under 4 %
    expect(adjustKg(100, 5, 5, 5, 2.5)).toBeLessThanOrEqual(115); // aldrig mer än 15 %
  });

  it('beräknat max: medianen av de tre senaste passen inom sex veckor – en bra eller dålig dag avgör inte', async () => {
    const { recentMax, history } = await import('./planner');
    const logs = [log(24, [['squat', 70, [6, 6, 6], 3]]), log(24 * 4, [['squat', 80, [8, 8, 8]]]), log(24 * 8, [['squat', 75, [8, 8, 8]]]), log(24 * 60, [['squat', 120, [5, 5, 5]]])];
    const m = recentMax(history(logs, 'squat'));
    expect(Math.round(m)).toBe(100); // median av 84, 107 och 100 – passet från 60 dagar sedan räknas inte
  });
});

describe('Byta ordning under passet', () => {
  it('en senare övning flyttas till nu, den nuvarande kommer direkt efter', async () => {
    const { moveTo } = await import('./Player');
    expect(moveTo(['knäböj', 'benpress', 'bencurl', 'vader'], 2, 1)).toEqual(['knäböj', 'bencurl', 'benpress', 'vader']);
    expect(moveTo([0, 1, 2], 2, 0)).toEqual([2, 0, 1]);
  });
});

describe('Rullande väljer efter veckans luckor', () => {
  const profileR = { goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: 'rolling', startedAt: '2026-11-01T10:00:00' }, run: { programId: '5k', startedAt: '2026-11-01' }, mobility: { programId: 'whole', startedAt: '2026-11-01' } }, createdAt: '2026-11-01' } as Profile;
  const ex3 = (id: string, n = 3) => ({ id, name: EX[id].name, sets: Array.from({ length: n }, () => ({ kg: 40, reps: 10 })) });
  const week: SessionLog[] = [
    { id: 't', module: 'gym', type: 'upper_a', title: 'Överkropp A', startedAt: '2026-12-03T17:00:00', minutes: 55, data: { kind: 'strength', exercises: [ex3('incline_bench'), ex3('lat_pulldown'), ex3('cable_row'), ex3('lateral_cable'), ex3('oh_triceps', 2), ex3('db_curl', 2)] } },
    { id: 'w', module: 'gym', type: 'ppl_legs1', title: 'Ben 1', startedAt: '2026-12-02T17:00:00', minutes: 55, data: { kind: 'strength', exercises: [ex3('squat'), ex3('rdl'), ex3('sl_leg_press'), ex3('leg_ext'), ex3('cable_crunch', 2)] } },
  ];
  const at = (iso: string): ModuleCtx => ({ profile: profileR, logs: week, tests: [], now: new Date(iso), checkin: { date: iso.slice(0, 10), feeling: 'okej', minutes: 60, place: 'gym' } });

  it('gympass redan gjort i dag: nästa förslag gäller nästa gymdag, inte i kväll – inga pass på det du körde i dag', () => {
    // Thursday evening after the session, after midnight (Friday) and Friday morning: what the app shows as next.
    for (const iso of ['2026-12-03T21:00:00', '2026-12-04T00:30:00', '2026-12-04T08:00:00']) {
      const next = nextTemplate(at(iso), PROGRAM_BY_ID.rolling).tpl;
      const big = next.slots.flatMap((s) => EX[s.ex].primary.filter((m) => ['chest', 'lats', 'upper_back', 'quads'].includes(m)).map(() => s.sets)).reduce((a, b) => a + b, 0);
      expect(next.type, iso).not.toBe('ppl_push2');
      // Whatever it is, it is chosen for a day when the big muscles have recovered.
      expect(big, iso).toBeGreaterThan(0);
    }
  });

  it('inte ett dragpass dagen efter drag – och veckans sista pass fyller press och ben', () => {
    expect(rollingNext(at('2026-12-04T09:00:00'), PROGRAM_BY_ID.rolling).tpl.type).not.toBe('ppl_pull2');
    const last = rollingNext(at('2026-12-06T10:00:00'), PROGRAM_BY_ID.rolling).tpl;
    const prim = last.slots.flatMap((s) => EX[s.ex].primary);
    expect(prim.some((m) => ['chest', 'triceps'].includes(m))).toBe(true);
    expect(prim.some((m) => ['quads', 'hamstrings', 'glutes'].includes(m))).toBe(true);
  });
});

describe('Fjärde set när tiden räcker', () => {
  const profile4 = { goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: 'rolling', startedAt: '2026-11-02T10:00:00' } }, createdAt: '2026-11-01' } as unknown as Profile;
  const ctx4 = (minutes: number, feeling: 'okej' | 'trott' = 'okej'): ModuleCtx => ({ profile: profile4, logs: [], tests: [], now: new Date('2026-12-04T17:00:00'), checkin: { date: '2026-12-04', feeling, minutes, place: 'gym' } });
  const sets = (c: ModuleCtx) => { const p = build(c, PROGRAM_BY_ID.rolling.sessions[0]); return p.content.kind === 'strength' ? p.content.items.map((i) => i.sets) : []; };
  it('90 minuter och veckan ligger efter: basövningarna får 4 set, aldrig fler', () => {
    expect(sets(ctx4(90))[0]).toBe(4);
    expect(Math.max(...sets(ctx4(90)))).toBe(4);
  });
  it('inte när du är trött, och inte när tiden är kort', () => {
    expect(Math.max(...sets(ctx4(90, 'trott')))).toBeLessThanOrEqual(3);
    // Supersets (krav 5) leave room at 45 min; at 30 there is none.
    expect(Math.max(...sets(ctx4(30)))).toBeLessThanOrEqual(3);
  });
});

describe('Extra tid i slutet av passet', () => {
  const prof = { goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: 'rolling', startedAt: '2026-11-02T10:00:00' } }, createdAt: '2026-11-01' } as unknown as Profile;
  const ctx: ModuleCtx = { profile: prof, logs: [], tests: [], now: new Date('2026-12-07T18:00:00'), checkin: { date: '2026-12-07', feeling: 'okej', minutes: 60, place: 'gym' } };
  const today: ExerciseResult[] = ['squat', 'rdl', 'leg_curl'].map((id) => ({ id, name: EX[id].name, sets: [{ kg: 60, reps: 8 }, { kg: 60, reps: 8 }, { kg: 60, reps: 8 }] }));
  it('10 min ger en övning, 20 min två – aldrig muskler som tränats i dag', () => {
    expect(extraExercises(ctx, today, 10).items.length).toBe(1);
    const two = extraExercises(ctx, today, 20).items;
    expect(two.length).toBe(2);
    const legs: Muscle[] = ['quads', 'hamstrings', 'glutes'];
    for (const it of two) expect(EX[it.id].primary.some((m) => legs.includes(m))).toBe(false);
    expect(new Set(two.flatMap((i) => EX[i.id].primary)).size).toBeGreaterThan(1);
  });
});

describe('Samma pass från kvällen före till morgonen', () => {
  const prof = { goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: 'rolling', startedAt: '2026-11-02T10:00:00' } }, createdAt: '2026-11-01' } as unknown as Profile;
  const ex3 = (id: string, n = 3) => ({ id, name: EX[id].name, sets: Array.from({ length: n }, () => ({ kg: 40, reps: 10 })) });
  const logs: SessionLog[] = [
    { id: 'r', module: 'run', type: 'easy', title: 'Lugn', startedAt: '2026-12-07T17:00:00', minutes: 30, data: { kind: 'run', distanceKm: 5 } },
    { id: 'g', module: 'gym', type: 'full_a', title: 'Helkropp A', startedAt: '2026-12-06T17:00:00', minutes: 55, data: { kind: 'strength', exercises: [ex3('squat'), ex3('incline_bench'), ex3('cs_row'), ex3('leg_curl', 2)] } },
    { id: 'g0', module: 'gym', type: 'upper_a', title: 'Överkropp A', startedAt: '2026-12-04T17:00:00', minutes: 55, data: { kind: 'strength', exercises: [ex3('incline_bench'), ex3('lat_pulldown'), ex3('cable_row'), ex3('lateral_cable')] } },
  ];
  const pick = (iso: string) => nextTemplate({ profile: prof, logs, tests: [], now: new Date(iso), checkin: { date: iso.slice(0, 10), feeling: 'okej', minutes: 60, place: 'gym' } }, PROGRAM_BY_ID.rolling).tpl.type;
  it('morgonen, lunchen och eftermiddagen ger samma gympass (räknat för den tid du brukar träna)', () => {
    const t = pick('2026-12-08T17:00:00');
    expect(pick('2026-12-08T07:00:00')).toBe(t);
    expect(pick('2026-12-08T12:00:00')).toBe(t);
  });
});

describe('Hur vikten anges', () => {
  it('hantlar per hantel, enarmsövningar en hantel, skivstång totalt', async () => {
    const { loadUnit } = await import('./exercises');
    expect(loadUnit(EX.db_press).label).toBe('kg per hantel');
    expect(loadUnit(EX.db_row).label).toBe('kg – en hantel');
    expect(loadUnit(EX.goblet_squat).label).toBe('kg – en hantel');
    expect(loadUnit(EX.squat).label).toMatch(/totalt/);
  });
});

describe('Formtips', () => {
  it('varje gymövning utom höftrehab har minst tre formtips', async () => {
    const { FORM } = await import('./form');
    for (const e of EXERCISES.filter((x) => x.group !== 'Höftrehab' && !x.id.startsWith('c_'))) expect(FORM[e.id]?.length ?? 0, e.id).toBeGreaterThanOrEqual(3);
  });
});

describe('Superset', () => {
  const prof = { goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: 'rolling', startedAt: '2026-11-02T10:00:00' } }, createdAt: '2026-11-01' } as unknown as Profile;
  const ctx: ModuleCtx = { profile: prof, logs: [], tests: [], now: new Date('2026-12-08T17:00:00'), checkin: { date: '2026-12-08', feeling: 'okej', minutes: 60, place: 'gym' } };
  it('paras bara övningar för olika muskler – press med drag, aldrig två tunga benlyft – och tiden blir kortare', async () => {
    const { supersetPairs, supersetMinutes } = await import('./planner');
    for (const tpl of PROGRAM_BY_ID.rolling.sessions) {
      const p = build(ctx, tpl);
      if (p.content.kind !== 'strength') continue;
      const items = p.content.items;
      const pos = items.map((_, i) => i);
      const pairs = supersetPairs(items, pos);
      for (const [a, b] of pairs) {
        expect(EX[items[a].id].primary.some((m) => EX[items[b].id].primary.includes(m)), `${tpl.title}: ${items[a].name} + ${items[b].name}`).toBe(false);
      }
      if (pairs.length) { const t = supersetMinutes(items, pos, pairs); expect(t.after).toBeLessThanOrEqual(t.before); }
    }
  });
});

describe('Krav 5: supersets som standard och tider som lärs', () => {
  it('passen har supersets från start; första tunga benlyftet och tidsövningar går ensamma', () => {
    const p = build(ctx(), PROGRAM_BY_ID.fullbody.sessions[0]);
    if (p.content.kind !== 'strength') throw new Error('strength');
    const { items, pairs = [] } = p.content;
    expect(pairs.length).toBeGreaterThan(0);
    const first = items.findIndex((i) => ['squat', 'deadlift', 'rdl', 'hack_squat', 'leg_press', 'front_squat'].includes(i.id));
    for (const pr of pairs) { expect(pr).not.toContain(first); for (const k of pr) expect(items[k].unit).not.toBe('sek'); }
  });
  it('ensidiga övningar får dubbel arbetstid; ett par vilar den längre vilan', async () => {
    const { estimateMinutes, DEFAULT_TIME } = await import('./planner');
    const it0 = (id: string, restSec: number, sets = 3) => ({ id, name: id, sets, reps: [8, 12] as [number, number], kg: 20, restSec, note: '' }) as unknown as import('../../core/types').StrengthItem;
    expect(DEFAULT_TIME.work({ id: 'bulgarian', reps: [8, 12] })).toBe(80);
    expect(DEFAULT_TIME.work({ id: 'leg_ext', reps: [8, 12] })).toBe(40);
    // 3 × (40 + 40 + 15 + 120) = 645 s + 5 min = 15,75 → 16
    expect(estimateMinutes([it0('bench', 120), it0('lat_pulldown', 90)], [[0, 1]])).toBe(16);
  });
  it('arbetstid, vila och tiden runt seten lärs från dina loggade set', async () => {
    const { timeModel } = await import('./planner');
    const logs: SessionLog[] = [];
    for (let d = 1; d <= 6; d++) {
      const start = NOW.getTime() - d * 2 * 864e5;
      // 3 sets of 60 s with 240 s between them (planned 120 s); the session took 10 minutes more than its sets.
      const sets = [0, 1, 2].map((k) => ({ kg: 60, reps: 8, t0: start + 300e3 + k * 300e3, t1: start + 300e3 + k * 300e3 + 60e3 }));
      logs.push({ id: `t${d}`, module: 'gym', type: 'x', title: 'x', startedAt: new Date(start).toISOString(), minutes: 10 + 11,
        data: { kind: 'strength', exercises: [{ id: 'bench', name: 'Bänkpress', sets, rir: 2, restPlan: 120 }] } });
    }
    const tm = timeModel(logs);
    expect(tm.work({ id: 'bench', reps: [6, 10] })).toBe(60);
    expect(tm.rest('bench', 120)).toBe(240);
    expect(tm.overheadMin).toBe(10);
    // Too little data for another exercise: the defaults.
    expect(tm.work({ id: 'row', reps: [6, 10] })).toBe(40);
  });
});

describe('Krav 8: taggar och ordningen förslagen kommer i', () => {
  it('en övning på lång muskellängd föreslås före en otaggad för samma muskel och typ', async () => {
    const { suggestOrder } = await import('./planner');
    const sorted = [EX.preacher_curl, EX.bayesian_curl, EX.db_curl].sort(suggestOrder([]));
    expect(sorted[0].id).toBe('bayesian_curl');
    const tri = [EX.skullcrusher, EX.oh_triceps].sort(suggestOrder([]));
    expect(tri[0].id).toBe('oh_triceps');
    // Your core choice goes first.
    expect([EX.bayesian_curl, EX.preacher_curl].sort(suggestOrder([], new Set(['preacher_curl'])))[0].id).toBe('preacher_curl');
  });
  it('styrke- och konditionsövningar föreslås aldrig av sig själva när målet är muskler', async () => {
    const { suggestable } = await import('./planner');
    const muscle = profile({ goals: { gym: 'muscle', run: '5k', mobility: 'general' } });
    expect(suggestable(EX.shrug, muscle)).toBe(false);
    expect(suggestable(EX.farmer_carry, muscle)).toBe(false);
    expect(suggestable(EX.shrug, profile())).toBe(true);
    // Rullande for muscle: a deadlift in a session becomes a Romanian deadlift.
    const roll = profile({ goals: { gym: 'muscle', run: '5k', mobility: 'general' }, enrollments: { ...profile().enrollments, gym: { programId: 'rolling', startedAt: ago(24 * 30) } } });
    const p = build(ctx({ profile: roll }), { type: 'x', title: 'x', slots: [{ ex: 'deadlift', sets: 3 }, { ex: 'bench', sets: 3 }, { ex: 'cs_row', sets: 3 }, { ex: 'farmer_carry', sets: 2 }] });
    const ids = p.content.kind === 'strength' ? p.content.items.map((i) => i.id) : [];
    expect(ids).toContain('rdl');
    expect(ids).not.toContain('deadlift');
    expect(ids).not.toContain('farmer_carry');
  });
});

describe('Krav 9 och 7b: incheckning, nyckeltal och deload på signaler', () => {
  const W = (daysAgo: number, kg: number) => ({ id: `w${daysAgo}`, module: 'gym' as const, testId: 'bodyweight', value: kg, unit: 'kg', date: ago(24 * daysAgo) });
  it('vikt som 7-dagarsmedel, förändring per månad och protein i gram', async () => {
    const { weightMean, weightPerMonth, proteinGrams } = await import('./body');
    const tests = [W(1, 80), W(2, 81), W(3, 79), W(29, 78), W(30, 78)];
    expect(weightMean(tests, NOW)).toBe(80);
    expect(weightPerMonth(tests, NOW)).toBeCloseTo((2 / 78) * 100 * (30 / 28), 1);
    expect(proteinGrams(80)).toBe(130);
  });
  it('kostbesked när vikten stått still i fyra veckor och hälften av basövningarna står still', async () => {
    const { dietMessage } = await import('./body');
    const muscle = profile({ goals: { gym: 'muscle', run: '5k', mobility: 'general' } });
    const stuck = [1, 4, 8, 11].map((d) => log(24 * d, [['bench', 80, [8, 8, 8]], ['squat', 100, [8, 8, 8]]]));
    const flat = [W(1, 80), W(3, 80), W(29, 80), W(31, 80)];
    expect(dietMessage(ctx({ profile: muscle, logs: stuck, tests: flat }))).toMatch(/ät lite mer/);
    expect(dietMessage(ctx({ profile: muscle, logs: stuck, tests: [W(1, 81), W(29, 80)] }))).toBeNull();
    expect(dietMessage(ctx({ profile: profile(), logs: stuck, tests: flat }))).toBeNull(); // goal stronger
  });
  it('deload föreslås vid trötthet tre pass i rad, dålig sömn tre veckor och efter tolv veckor – aldrig var sjätte vecka', async () => {
    const { deloadSignal, acceptDeload, declineDeload } = await import('./body');
    const { deloadWeek } = await import('./planner');
    const fresh = profile({ enrollments: { ...profile().enrollments, gym: { programId: 'fullbody', startedAt: ago(24 * 40) } } });
    const tiredLog = (h: number) => ({ ...log(h, [['bench', 60, [8, 8, 8]]]), form: 'trott' as const });
    expect(deloadSignal(ctx({ profile: fresh }))).toBeNull();
    expect(deloadSignal(ctx({ profile: fresh, logs: [tiredLog(24), tiredLog(72), tiredLog(120)] }))?.why).toMatch(/trött/);
    const sleep = (n: number) => ({ week: `w${n}`, at: ago(24 * 7 * n), sleep: 'dålig' as const });
    expect(deloadSignal(ctx({ profile: fresh, weekly: [sleep(0), sleep(1), sleep(2)] }))?.why).toMatch(/sovit dåligt/);
    const old = profile({ enrollments: { ...profile().enrollments, gym: { programId: 'fullbody', startedAt: ago(24 * 7 * 12 + 24) } } });
    expect(deloadSignal(ctx({ profile: old }))?.why).toMatch(/12 veckor/);
    // Declined: not again within a week. Accepted: this week is a deload – half the sets, reps at the bottom.
    expect(deloadSignal(ctx({ profile: declineDeload(old, NOW) }))).toBeNull();
    const on = acceptDeload(old, NOW);
    expect(deloadWeek(ctx({ profile: on })).on).toBe(true);
    expect(deloadWeek(ctx({ profile: old })).on).toBe(false);
    const p = build(ctx({ profile: on }), { type: 'x', title: 'x', slots: [{ ex: 'bench', sets: 4 }] });
    const it0 = p.content.kind === 'strength' ? p.content.items[0] : undefined;
    expect(it0?.sets).toBe(2);
    expect(it0?.deload).toBe(true);
  });
  it('deload föreslås när minst 30 % av basövningarna gått bakåt två pass i rad', async () => {
    const { deloadSignal } = await import('./body');
    const p = profile({ enrollments: { ...profile().enrollments, gym: { programId: 'fullbody', startedAt: ago(24 * 40) } } });
    const ses = (h: number, reps: number[]) => log(h, [['bench', 80, reps], ['squat', 100, reps], ['cs_row', 60, reps], ['ohp', 40, [8, 8, 8]]]);
    const dropping = [ses(24, [6, 6, 5]), ses(96, [7, 7, 6]), ses(168, [8, 8, 7])];
    expect(deloadSignal(ctx({ profile: p, logs: dropping }))?.why).toMatch(/av 4 basövningar har gått bakåt två pass i rad/);
    const rising = [ses(24, [9, 8, 8]), ses(96, [8, 8, 7]), ses(168, [8, 7, 7])];
    expect(deloadSignal(ctx({ profile: p, logs: rising }))).toBeNull();
  });
});

describe('Extra tid med fokus', () => {
  it('väljer du biceps blir det superset med triceps; bröst ger övre rygg', async () => {
    const { extraExercises } = await import('./planner');
    const c = ctx({ now: new Date('2026-11-20T18:00:00') });
    const today: ExerciseResult[] = [{ id: 'squat', name: 'Knäböj', sets: [{ kg: 60, reps: 8 }, { kg: 60, reps: 8 }] }];
    const a = extraExercises(c, today, 20, 'biceps', true);
    expect(a.items.map((i) => EX[i.id].primary[0])).toEqual(['biceps', 'triceps']);
    const b = extraExercises(c, today, 20, 'chest', true);
    expect(EX[b.items[0].id].primary[0]).toBe('chest');
    expect(EX[b.items[1].id].primary).toContain('upper_back');
    expect(b.why[1]).toMatch(/Superset/);
  });
});

describe('Tiden räcker inte', () => {
  const prof = (pid: string) => ({ goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: pid, startedAt: '2026-12-01T10:00:00' } }, createdAt: '2026-10-01' }) as unknown as Profile;
  const at = (pid: string, m: number) => ({ profile: prof(pid), logs: [], tests: [], now: new Date('2026-12-16T17:00:00'), checkin: { date: '2026-12-16', feeling: 'okej' as const, minutes: m, place: 'gym' as const } });
  it('kortare vila och superset före strukna set: aldrig under 60 s, inga tunga ben i superset, aldrig fler set på kortare tid', () => {
    for (const pid of ['fullbody', 'upperlower', 'allmuscles', 'ppl6']) for (const tpl of PROGRAM_BY_ID[pid].sessions) {
      const sets = (m: number) => { const p = build(at(pid, m), tpl); return p.content.kind === 'strength' ? p.content.items.reduce((a, i) => a + i.sets, 0) : 0; };
      expect(sets(30), `${tpl.title}: 30 ≤ 45`).toBeLessThanOrEqual(sets(45));
      expect(sets(45), `${tpl.title}: 45 ≤ 60`).toBeLessThanOrEqual(sets(60));
      const p = build(at(pid, 30), tpl);
      if (p.content.kind !== 'strength') continue;
      const { items, pairs = [] } = p.content;
      for (const i of items) expect(i.restSec, i.name).toBeGreaterThanOrEqual(60);
      // Krav 5: the first heavy leg lift goes alone, and two heavy leg lifts are never paired.
      const heavy = ['squat', 'deadlift', 'rdl', 'hack_squat', 'leg_press', 'front_squat'];
      const first = items.findIndex((i) => heavy.includes(i.id));
      for (const [a, b] of pairs) {
        expect(EX[items[a].id].primary.some((m) => EX[items[b].id].primary.includes(m))).toBe(false);
        expect([a, b]).not.toContain(first);
        expect(heavy.includes(items[a].id) && heavy.includes(items[b].id)).toBe(false);
      }
    }
    // A full-body session in 30 minutes keeps most of its sets (it used to be 7 of 15).
    const p = build(at('fullbody', 30), PROGRAM_BY_ID.fullbody.sessions[0]);
    expect(p.content.kind === 'strength' && p.content.items.reduce((a, i) => a + i.sets, 0)).toBeGreaterThanOrEqual(11);
  });
});

describe('Krav 1: ett hårt sista set räknas inte som misslyckat', () => {
  const at = (h: number, kg: number, reps: number[], rir: number): SessionLog => {
    const l = log(h, [['squat', kg, reps]]);
    if (l.data?.kind === 'strength') { l.data.exercises[0].rir = rir; l.data.exercises[0].range = [6, 10]; delete l.data.exercises[0].feel; }
    return l;
  };
  it('10/10/10 med 0 kvar → ett viktsteg; 3 kvar → två steg; 4+ kvar → från beräknat max', () => {
    expect(target(EX.squat, [at(72, 80, [10, 10, 10], 0)], [6, 10]).kg).toBe(82.5);
    expect(target(EX.squat, [at(72, 80, [10, 10, 10], 3)], [6, 10]).kg).toBe(85);
    // 80 × (1 + 14/30) = 117 → 117 / (1 + 8/30) = 92,6 → 92,5
    expect(target(EX.squat, [at(72, 80, [10, 10, 10], 4)], [6, 10]).kg).toBe(92.5);
  });
  it('7/7/7 och sedan 8/8/8 på samma vikt med 0 kvar → ingen sänkning, sikta på 9/9/9', () => {
    const t = target(EX.squat, [at(72, 80, [8, 8, 8], 0), at(168, 80, [7, 7, 7], 0)], [6, 10]);
    expect(t.kg).toBe(80);
    expect(t.targets).toEqual([9, 9, 9]);
    expect(t.dropped).toBeFalsy();
  });
  it('9/8/7, 8/7/6, 7/7/6 på samma vikt (färre totalt två gånger i rad) → −7,5 %', () => {
    const t = target(EX.squat, [at(72, 80, [7, 7, 6], 1), at(168, 80, [8, 7, 6], 1), at(240, 80, [9, 8, 7], 1)], [6, 10]);
    expect(t.kg).toBe(75);
    expect(t.dropped).toBe(true);
  });
  it('ett pass med färre reps → samma vikt och samma reps som förra gången', () => {
    const t = target(EX.squat, [at(72, 80, [8, 7, 6], 1), at(168, 80, [9, 8, 7], 1)], [6, 10]);
    expect(t.kg).toBe(80);
    expect(t.targets).toEqual([8, 7, 6]);
  });
  it('repmålet visas som ett golv', () => {
    const p = build(ctx({ logs: [at(72, 80, [8, 8, 7], 1)] }), { type: 'x', title: 'x', slots: [{ ex: 'squat', sets: 3, reps: [6, 10] }] });
    const it0 = p.content.kind === 'strength' ? p.content.items[0] : undefined;
    expect(it0?.aim).toBe('80 kg × minst 9, 9, 8');
    expect(it0?.targets).toEqual([9, 9, 8]);
  });
});

describe('Krav 2: repintervallet hör till övningen', () => {
  const prof = (extra: Partial<Profile> = {}) => profile({ goals: { gym: 'muscle', run: '5k', mobility: 'general' }, enrollments: { ...profile().enrollments, gym: { programId: 'rolling', startedAt: ago(24 * 30) } }, ...extra });
  const withRange = (l: SessionLog, r: [number, number]) => { if (l.data?.kind === 'strength') l.data.exercises.forEach((e) => { e.range = r; }); return l; };
  it('Rullande ignorerar mallens repintervall; ändrar du intervallet gäller regeln för nytt intervall en gång', () => {
    const tpl = { type: 'x', title: 'x', slots: [{ ex: 'squat', sets: 3, reps: [3, 5] as [number, number] }] };
    const logs = [withRange(log(72, [['squat', 80, [8, 8, 8]]]), [6, 10])];
    const p = build(ctx({ profile: prof(), logs }), tpl);
    const it0 = p.content.kind === 'strength' ? p.content.items[0] : undefined;
    expect(it0?.reps).toEqual([6, 10]);
    expect(it0?.load).toBeUndefined();
    const mine = prof({ exerciseSettings: { squat: { reps: [8, 12], changedAt: ago(24) } } });
    const q = build(ctx({ profile: mine, logs }), tpl);
    const it1 = q.content.kind === 'strength' ? q.content.items[0] : undefined;
    expect(it1?.reps).toEqual([8, 12]);
    expect(it1?.note).toMatch(/Nytt repintervall/);
  });
  it('tunga dagar i fasta program är ett eget spår med egen historik', () => {
    const tpl = { type: 'x', title: 'x', slots: [{ ex: 'squat', sets: 3, reps: [4, 4] as [number, number] }] };
    const logs = [withRange(log(72, [['squat', 80, [10, 10, 10]]]), [6, 10])];
    const p = build(ctx({ logs }), tpl);
    const it0 = p.content.kind === 'strength' ? p.content.items[0] : undefined;
    expect(it0?.name).toBe('Knäböj med skivstång (tung)');
    expect(it0?.track).toBe('tung');
    expect(it0?.note).toMatch(/Tungt spår/);
  });
  it('viktsteget går att ändra per övning och plats', () => {
    const mine = profile({ exerciseSettings: { db_press: { step: { gym: 2.5 } } } });
    const logs = [log(72, [['db_press', 30, [10, 10, 10]]])];
    expect(target(EX.db_press, logs, undefined, undefined, { profile: mine, place: 'gym' }).kg).toBe(32.5);
    expect(target(EX.db_press, logs, undefined, undefined, { profile: mine, place: 'home' }).kg).toBe(32);
  });
});

describe('Krav 6: en trötthetsmodell och ett fönster på sju dygn', () => {
  it('trötthet per muskel: tre hårda set är inte trötta nästa dag, sex är det; lätta set tröttar mindre', async () => {
    const { fatigue } = await import('./planner');
    const at = (sets: number, h: number, rir?: number) => {
      const l = log(h, [['bench', 60, Array(sets).fill(8)]]);
      if (l.data?.kind === 'strength') { delete l.data.exercises[0].feel; if (rir !== undefined) l.data.exercises[0].rir = rir; }
      return fatigue([l], NOW).chest;
    };
    expect(at(3, 24)).toBeLessThan(1.5);
    expect(at(6, 24)).toBeGreaterThan(1.5);
    expect(at(6, 48)).toBeLessThan(1.5);
    expect(at(6, 24, 4)).toBeLessThan(at(6, 24, 0));
    // Small muscles recover faster (τ 24 h): the same sets for the side delts fall further.
    const l = log(24, [['lateral_db', 10, [12, 12, 12, 12, 12, 12]]]);
    expect(fatigue([l], NOW).side_delt).toBeLessThan(at(6, 24));
  });
  it('samma historik ger samma pass måndag som söndag', () => {
    const p = profile({ goals: { gym: 'muscle', run: '5k', mobility: 'general' }, gymDays: 3, enrollments: { ...profile().enrollments, gym: { programId: 'fullbody', startedAt: '2026-10-01T10:00:00' } } });
    const make = (now: Date) => {
      const ago2 = (h: number) => new Date(now.getTime() - h * 3600_000).toISOString();
      const l = (h: number, ex: string[]): SessionLog => ({ id: `x${h}`, module: 'gym', type: 'full_a', title: 'x', startedAt: ago2(h), minutes: 50,
        data: { kind: 'strength', exercises: ex.map((id) => ({ id, name: EX[id].name, sets: [{ kg: 40, reps: 10 }, { kg: 40, reps: 10 }, { kg: 40, reps: 10 }], feel: 2 as const })) } });
      const c: ModuleCtx = { profile: p, logs: [l(48, ['squat', 'bench', 'cs_row']), l(96, ['rdl', 'lat_pulldown', 'ohp']), l(144, ['squat', 'incline_bench', 'cable_row'])], tests: [], now, checkin: { date: now.toISOString().slice(0, 10), feeling: 'okej', minutes: 60, place: 'gym' } };
      const s = build(c, PROGRAMS.find((x) => x.id === 'fullbody')!.sessions[0]);
      return s.content.kind === 'strength' ? s.content.items.map((i) => `${i.id} ${i.sets} ${i.kg}`) : [];
    };
    expect(make(new Date('2026-11-23T17:00:00'))).toEqual(make(new Date('2026-11-29T17:00:00')));
  });
  it('ländryggen: högst ett tungt höftlyft med skivstång per pass, aldrig marklyft två pass i rad', () => {
    const tpl = { type: 'x', title: 'x', slots: [{ ex: 'deadlift', sets: 3 }, { ex: 'rdl', sets: 3 }, { ex: 'bench', sets: 3 }] };
    const ids = (logs: SessionLog[]) => { const s = build(ctx({ logs }), tpl); return s.content.kind === 'strength' ? s.content.items.map((i) => i.id) : []; };
    const fresh = ids([]);
    expect(fresh).toContain('deadlift');
    expect(fresh).not.toContain('rdl');
    const after = ids([log(72, [['deadlift', 100, [5, 5, 5]]])]);
    expect(after).not.toContain('deadlift');
    expect(after.filter((id) => id === 'rdl' || id === 'deadlift').length).toBeLessThanOrEqual(1);
  });
  it('coachen får gymtröttheten från samma modell', async () => {
    const { bodyPartFatigue } = await import('./planner');
    const heavy = log(20, [['squat', 100, [8, 8, 8, 8, 8, 8]], ['leg_press', 100, [10, 10, 10, 10]]]);
    const b = bodyPartFatigue([heavy], NOW);
    expect(b.legs).toBeGreaterThan(0.3);
    expect(b.legs).toBeLessThanOrEqual(1);
    expect(b.upper).toBe(0);
  });
});

describe('Rullande: dina övningar och en jämn vecka', () => {
  const prof = (pid: string) => ({ goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: pid, startedAt: '2026-11-01T10:00:00' } }, createdAt: '2026-10-01' }) as unknown as Profile;
  const now = new Date('2026-12-16T17:00:00');
  const at = (pid: string, m: number, logs: SessionLog[] = []) => ({ profile: prof(pid), logs, tests: [], now, checkin: { date: '2026-12-16', feeling: 'okej' as const, minutes: m, place: 'gym' as const } });
  const log = (daysAgo: number, ids: string[]): SessionLog => ({ id: `l${daysAgo}`, module: 'gym', type: 'x', title: 'x', startedAt: new Date(now.getTime() - daysAgo * 864e5).toISOString(), minutes: 50,
    data: { kind: 'strength', exercises: ids.map((id) => ({ id, name: EX[id].name, sets: [{ kg: 30, reps: 10 }, { kg: 30, reps: 10 }, { kg: 30, reps: 10 }], feel: 2 as const })) } });

  it('samma övning per roll kommer tillbaka: hantelpress i stället för bänkpress när det är din bröstpress', () => {
    const tpl = PROGRAM_BY_ID.rolling.sessions.find((t) => t.slots.some((s) => s.ex === 'bench'))!;
    const p = build(at('rolling', 75, [log(9, ['db_press']), log(16, ['db_press'])]), tpl);
    const ids = p.content.kind === 'strength' ? p.content.items.map((i) => i.id) : [];
    expect(ids).toContain('db_press');
    expect(ids).not.toContain('bench');
    expect(p.reasons.some((r) => /Dina övningar/.test(r.text))).toBe(true);
    // A warm-up lunge never takes a squat's place, and the rep range is the exercise's own (krav 2).
    const tb = PROGRAM_BY_ID.totalbody.sessions[0];
    const q = build(at('rolling', 90, [log(2, ['multi_lunge']), log(5, ['multi_lunge']), log(9, ['hack_squat']), log(12, ['hack_squat'])]), tb);
    const items = q.content.kind === 'strength' ? q.content.items : [];
    // Krav 8: with the goal muscle the warm-up lunge (a conditioning exercise) is not suggested at all.
    expect(items.map((i) => i.id)).not.toContain('multi_lunge');
    expect(items[0].id).toBe('hack_squat');
    expect(items[0].reps).toEqual([6, 10]);
  });

  it('avslutning för muskler som ligger efter när tiden räcker – aldrig när den inte gör det', () => {
    const tpl = PROGRAM_BY_ID.fullbody.sessions[0];
    const long = build(at('fullbody', 90), tpl);
    expect(long.content.kind === 'strength' && long.content.items.some((i) => /Avslutning/.test(i.note ?? ''))).toBe(true);
    expect(long.minutes).toBeLessThanOrEqual(90);
    const short = build(at('fullbody', 30), tpl);
    expect(short.content.kind === 'strength' && short.content.items.some((i) => /Avslutning/.test(i.note ?? ''))).toBe(false);
  });

  it('krav 3: åtta veckor med Rullande 3 dagar och målet muskler – A/B/C med kärnlistan, alla set ryms på 60 min', async () => {
    const { simulateSessions } = await import('./session.sim');
    const s = simulateSessions('rolling', [0, 2, 4], 8);
    // Before: 35 different exercises (7 only once). Now the core list: at most 18 over six weeks.
    expect(s.exercises).toBeLessThanOrEqual(18);
    expect(s.once).toBe(0);
    expect(s.perWeek.side_delt).toBeGreaterThanOrEqual(8);
    expect(s.perWeek.rear_delt).toBeGreaterThanOrEqual(4);
    expect(s.perWeek.calves).toBeGreaterThanOrEqual(6);
    expect(s.maxMinutes).toBeLessThanOrEqual(60);
    expect(s.setsPerSession).toBeGreaterThanOrEqual(20); // 19–21 in the list: nothing cut
  }, 60000);
});

describe('Krav 3: A/B/C med kärnlista', () => {
  const prof = (extra: Partial<Profile> = {}) => ({ goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: 'rolling', startedAt: '2026-11-02T10:00:00' } }, createdAt: '2026-11-01', ...extra }) as unknown as Profile;
  const at = (iso: string, logs: SessionLog[] = [], p = prof()): ModuleCtx => ({ profile: p, logs, tests: [], now: new Date(iso), checkin: { date: iso.slice(0, 10), feeling: 'okej', minutes: 60, place: 'gym' } });
  const done = (iso: string, type: string, ex: string[] = []): SessionLog => ({ id: iso, module: 'gym', type, title: type, startedAt: iso, minutes: 55,
    data: { kind: 'strength', exercises: ex.map((id) => ({ id, name: EX[id].name, sets: [{ kg: 50, reps: 8 }, { kg: 50, reps: 8 }, { kg: 50, reps: 8 }], rir: 1 })) } });
  it('fast ordning A → B → C oavsett veckodag', () => {
    expect(nextTemplate(at('2026-12-07T17:00:00'), PROGRAM_BY_ID.rolling).tpl.type).toBe('abc_A');
    expect(nextTemplate(at('2026-12-09T17:00:00', [done('2026-12-07T17:00:00', 'abc_A')]), PROGRAM_BY_ID.rolling).tpl.type).toBe('abc_B');
    // A Sunday after B: C, not A because it is a new week.
    expect(nextTemplate(at('2026-12-13T17:00:00', [done('2026-12-10T17:00:00', 'abc_B'), done('2026-12-07T17:00:00', 'abc_A')]), PROGRAM_BY_ID.rolling).tpl.type).toBe('abc_C');
  });
  it('byter ordning en gång när nästa pass skulle träffa en trött stor muskel och passet efter inte gör det', () => {
    // The standard list trains every big muscle in every session, so here a list of three different sessions:
    // B (bench) is next, but the chest got 8 hard sets last night – C (Romanian deadlifts) goes first.
    const p = prof({ gymBlock: { startedAt: '2026-11-02T10:00:00', days: { A: [{ ex: 'squat', sets: 3 }], B: [{ ex: 'bench', sets: 3 }], C: [{ ex: 'rdl', sets: 3 }] } } });
    const chest = done('2026-12-08T19:00:00', 'extra', ['bench', 'dips', 'db_press']);
    const logs = [chest, done('2026-12-07T17:00:00', 'abc_A')];
    expect(nextTemplate(at('2026-12-09T17:00:00', logs, p), PROGRAM_BY_ID.rolling).tpl.type).toBe('abc_C');
    // Without the tired chest: B as usual.
    expect(nextTemplate(at('2026-12-09T17:00:00', logs.slice(1), p), PROGRAM_BY_ID.rolling).tpl.type).toBe('abc_B');
  });
  it('ditt byte i kärnlistan gäller i passen; pass med 4+ gymdagar eller annat mål använder inte A/B/C', () => {
    const p = prof({ gymBlock: { startedAt: '2026-11-02T10:00:00', days: { A: [{ ex: 'squat', sets: 3 }, { ex: 'db_press', sets: 3, pair: 1 }, { ex: 'cs_row', sets: 3, pair: 1 }], B: [{ ex: 'rdl', sets: 3 }], C: [{ ex: 'hack_squat', sets: 3 }] } } });
    const s = build(at('2026-12-07T17:00:00', [], p), nextTemplate(at('2026-12-07T17:00:00', [], p), PROGRAM_BY_ID.rolling).tpl);
    expect(s.content.kind === 'strength' && s.content.items.map((i) => i.id)).toEqual(['squat', 'db_press', 'cs_row']);
    expect(s.content.kind === 'strength' && s.content.pairs).toEqual([[1, 2]]);
    expect(nextTemplate(at('2026-12-07T17:00:00', [], prof({ gymDays: 4 })), PROGRAM_BY_ID.rolling).tpl.type).not.toMatch(/^abc_/);
    expect(nextTemplate(at('2026-12-07T17:00:00', [], prof({ goals: { gym: 'stronger', run: '5k', mobility: 'general' } })), PROGRAM_BY_ID.rolling).tpl.type).not.toMatch(/^abc_/);
  });
  it('måndag, onsdag och fredag 17:00: ingen trött stor muskel vid nästa pass, och varje kärnövning minst en gång per sju dagar', async () => {
    const { notRecovered, nextTemplate: nt, programOf: po } = await import('./planner');
    const { STANDARD_CORE } = await import('./config');
    const p = prof();
    const logs: SessionLog[] = [];
    const mon = new Date('2026-11-02T00:00:00').getTime();
    for (let w = 0; w < 6; w++) for (const d of [0, 2, 4]) {
      const now = new Date(mon + (w * 7 + d) * 864e5 + 17 * 3600e3);
      const c: ModuleCtx = { profile: p, logs, tests: [], now, checkin: { date: now.toISOString().slice(0, 10), feeling: 'okej', minutes: 60, place: 'gym' } };
      const { tpl } = nt(c, po(p));
      const big = notRecovered(c).filter((m) => ['chest', 'lats', 'upper_back', 'quads', 'hamstrings', 'glutes'].includes(m));
      const hits = tpl.slots.flatMap((sl) => EX[sl.ex].primary).filter((m) => big.includes(m));
      if (w >= 1) expect(hits, `v${w + 1} d${d} ${tpl.title}`).toEqual([]);
      const s = build(c, tpl);
      if (s.content.kind !== 'strength') continue;
      logs.unshift({ id: `${w}${d}`, module: 'gym', type: tpl.type, title: tpl.title, startedAt: now.toISOString(), minutes: s.minutes,
        data: { kind: 'strength', exercises: s.content.items.map((i) => ({ id: i.id, name: i.name, sets: Array.from({ length: i.sets }, () => ({ kg: i.kg ?? 0, reps: i.reps[0] })), rir: 1 })) } });
    }
    const core = new Set(Object.values(STANDARD_CORE).flat().map((x) => x.ex));
    for (let t = mon + 14 * 864e5; t < mon + 42 * 864e5; t += 864e5) {
      const from = t - 7 * 864e5;
      const seen = new Set(logs.filter((l) => { const x = new Date(l.startedAt).getTime(); return x >= from && x < t; }).flatMap((l) => l.data?.kind === 'strength' ? l.data.exercises.map((e) => e.id) : []));
      for (const id of core) expect(seen.has(id), `${id} senaste 7 dagarna före ${new Date(t).toISOString().slice(0, 10)}`).toBe(true);
    }
  });
});
