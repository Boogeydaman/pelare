// Krav 10: twelve weeks of gym with simulated people who do the sessions the app plans – and how their
// bodies answer. Five profiles: Perfekt (does everything, 1–2 reps left), Hårdtränande (to failure every set),
// Ojämn (misses 20 %, ±3 h, 45 or 60 minutes), Avbrott (sick week 5, ten days off from week 9) and
// Stagnerande (flat from week 6, a rep worse every session from week 9). Checks the invariants of the spec and
// reports sets per muscle, exercises, estimated max, deloads, drops and plateaus. Used by k10.test.ts.
import type { ExerciseResult, Profile, SessionLog, StrengthItem } from '../../core/types';
import type { ModuleCtx } from '../types';
import { weekKey } from '../common';
import { acceptDeload, deloadSignal, keyLifts, maxTrend } from './body';
import { coreDue, coreSession } from './core';
import { EX, MUSCLES, type Muscle } from './exercises';
import { build, coreBlock, deloadWeek, history, kgFor, muscleTargets, nextTemplate, programOf, resultOf, volume } from './planner';

export type SimName = 'Perfekt' | 'Hårdtränande' | 'Ojämn' | 'Avbrott' | 'Stagnerande';
export const SIM_NAMES: SimName[] = ['Perfekt', 'Hårdtränande', 'Ojämn', 'Avbrott', 'Stagnerande'];

export interface Violation { rule: number; detail: string }
export interface K10Result {
  name: SimName;
  sessions: number;
  /** Sets per muscle each calendar week (index 0 = week 1). */
  weeks: Partial<Record<Muscle, number>>[];
  target: Partial<Record<Muscle, { min: number; goal: number }>>;
  /** Per muscle: share of weeks 3–8 inside [min, mål + 2]; inRange = the lowest of them. */
  inRange: number;
  perMuscle: Partial<Record<Muscle, number>>;
  /** Different exercises in weeks 1–6 and 7–12 (main sessions, not Bålpass). */
  exercises: [number, number];
  /** Estimated max (median of three sessions) per key lift: first and last. */
  e1rm: Record<string, [number, number]>;
  deloads: { week: number; why: string }[];
  drops: { week: number; ex: string }[];
  plateaus: { week: number; ex: string }[];
  violations: Violation[];
}

const DAY = 864e5;
const MONDAY = new Date('2026-01-05T00:00:00').getTime();
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
/** A stable number 0–1 from an exercise id: everyone is a little stronger in some lifts than others. */
const hash = (s: string) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 1000; return h / 1000; };

/** The simulated body: true max per exercise (Epley, kg) or reps for bodyweight work, growing with training. */
class Body {
  max = new Map<string, number>();
  bw = new Map<string, number>();
  penalty = 0; // reps lost (Stagnerande from week 9)
  constructor(private grow: number) {}
  maxOf(id: string) {
    // A start where one weight step is 6–10 % of the working weight, as for most people in a gym.
    if (!this.max.has(id)) { const e = EX[id]; this.max.set(id, Math.max((e?.compound ? 70 : 25) * (0.8 + 0.5 * hash(id)), (e?.step || 2.5) * (14 + 6 * hash(id)))); }
    return this.max.get(id)!;
  }
  bwOf(id: string, lo: number) { if (!this.bw.has(id)) this.bw.set(id, lo + 3 + 4 * hash(id)); return this.bw.get(id)!; }
  /** Reps possible (to failure) at a weight in set i: a little less each set. */
  capacity(it: StrengthItem, kg: number, i: number, drop: number): number {
    const bw = it.bodyweight || EX[it.id]?.step === 0 || kg <= 0;
    const c = bw ? this.bwOf(it.id, it.reps[0]) - kg / 2.5 : 30 * (this.maxOf(it.id) / kg - 1);
    return c - drop * i - this.penalty;
  }
  train(id: string, rate = this.grow) {
    if (this.max.has(id)) this.max.set(id, this.max.get(id)! * (1 + rate));
    if (this.bw.has(id)) this.bw.set(id, this.bw.get(id)! + rate * 25);
  }
  detrain(weeks: number) { for (const [k, v] of this.max) this.max.set(k, v * (1 - 0.01 * weeks)); }
}

/** One profile's plan: which days, when, how long, how hard. */
interface Plan { days: number[]; skip: (w: number, d: number, r: () => number) => boolean; hour: (r: () => number) => number; minutes: (r: () => number, n: number) => number; rir: number; grow: (w: number) => number; penalty: (w: number) => boolean; noise: number }
const PLANS: Record<SimName, Plan> = {
  // Growth per session of an exercise: about 1 % – a rep every two to three sessions, as for someone in
  // their first years of training (the first weeks faster still).
  Perfekt: { days: [0, 2, 4], skip: () => false, hour: () => 17, minutes: () => 60, rir: 1, grow: () => 0.012, penalty: () => false, noise: 0 },
  Hårdtränande: { days: [0, 2, 4], skip: () => false, hour: () => 17, minutes: () => 60, rir: 0, grow: () => 0.012, penalty: () => false, noise: 0 },
  Ojämn: { days: [0, 2, 4], skip: (_w, _d, r) => r() < 0.2, hour: (r) => 14 + r() * 6, minutes: (r) => (r() < 0.5 ? 45 : 60), rir: 1, grow: () => 0.012, penalty: () => false, noise: 0.6 },
  Avbrott: { days: [0, 2, 4], skip: (w, d) => w === 4 || (w === 8) || (w === 9 && d < 3), hour: () => 17, minutes: () => 60, rir: 1, grow: () => 0.012, penalty: () => false, noise: 0 },
  Stagnerande: { days: [0, 2, 4], skip: () => false, hour: () => 17, minutes: () => 60, rir: 1, grow: (w) => (w < 5 ? 0.012 : 0), penalty: (w) => w >= 8, noise: 0 },
};

export function baseProfile(start = '2026-01-05T08:00:00'): Profile {
  return {
    goals: { gym: 'muscle', run: '5k', mobility: 'general' }, daysPerWeek: 6, gymDays: 3, places: ['gym'], homeEquipment: [],
    enrollments: { gym: { programId: 'rolling', startedAt: start } }, createdAt: '2026-01-01T08:00:00',
  } as unknown as Profile;
}

const stepOf = (it: StrengthItem) => (it.step > 0 ? it.step : 1);
const floorTo = (kg: number, step: number) => Math.max(step, Math.floor(kg / step + 1e-9) * step);

/** What the person does with a planned exercise. */
function perform(it: StrengthItem, body: Body, plan: Plan, r: () => number): ExerciseResult {
  const res = resultOf(it, 'gym');
  if (it.unit === 'sek') { res.sets = Array.from({ length: it.sets }, () => ({ kg: it.kg ?? 0, reps: it.target ?? it.reps[0] })); return res; }
  // First time: "a weight you can do about bottom + 2 times".
  let kg = it.kg ?? 0;
  if (it.kg === null) kg = floorTo(kgFor(body.maxOf(it.id), it.reps[0] + 2, 0), stepOf(it));
  const drop = plan.rir === 0 ? 1 : 0.5;
  for (let i = 0; i < it.sets; i++) {
    const c = body.capacity(it, kg, i, drop) + (plan.noise ? (r() - 0.5) * 2 * plan.noise : 0);
    // A deload: reps at the bottom, well short of failure. Otherwise: keep going until 1–2 are left (or none).
    const reps = it.deload ? Math.min(it.reps[0], Math.floor(c - 3)) : Math.floor(c - plan.rir);
    res.sets.push({ kg, reps: Math.max(1, reps) });
    if (i === it.sets - 1) res.rir = Math.max(0, Math.min(4, Math.round(c - Math.max(1, reps))));
    if (i === 0 && it.firstTime) res.firstRir = Math.max(0, Math.min(4, Math.round(c - Math.max(1, reps))));
  }
  return res;
}

/** The same history and day, moved k days: the session must not change (invariant 5). */
function shifted(ctx: ModuleCtx, k: number): ModuleCtx {
  const mv = (s: string) => new Date(new Date(s).getTime() + k * DAY).toISOString();
  const p = ctx.profile;
  const profile: Profile = {
    ...p, enrollments: { ...p.enrollments, gym: { ...p.enrollments.gym!, startedAt: mv(p.enrollments.gym!.startedAt) } },
    ...(p.gymBlock ? { gymBlock: { ...p.gymBlock, startedAt: mv(p.gymBlock.startedAt) } } : {}),
    ...(p.deload ? { deload: { ...p.deload, ...(p.deload.last ? { last: mv(p.deload.last) } : {}), ...(p.deload.declined ? { declined: mv(p.deload.declined) } : {}) } } : {}),
  };
  const now = new Date(ctx.now.getTime() + k * DAY);
  return { ...ctx, profile, now, logs: ctx.logs.map((l) => ({ ...l, startedAt: mv(l.startedAt) })), checkin: { ...ctx.checkin, date: now.toISOString().slice(0, 10) } };
}
const sig = (p: ReturnType<typeof build>) => JSON.stringify(p.content.kind === 'strength' ? [p.type, p.content.items.map((i) => [i.id, i.sets, i.kg, i.targets ?? i.target, i.reps]), p.content.pairs] : p.type);

const total = (r: ExerciseResult) => r.sets.reduce((a, s) => a + s.reps, 0);
const topKg = (r: ExerciseResult) => Math.max(0, ...r.sets.map((s) => s.kg));

export function simulateK10(name: SimName, weeks = 12, seed = 7): K10Result {
  const plan = PLANS[name];
  const r = rng(seed);
  let profile = baseProfile();
  const body = new Body(0.006);
  const logs: SessionLog[] = [];
  const violations: Violation[] = [];
  const deloads: K10Result['deloads'] = [], drops: K10Result['drops'] = [], plateaus: K10Result['plateaus'] = [];
  const comeback = new Set<string>(); // log ids of comeback sessions
  let sessions = 0, lastSession = 0, penaltyFrom = -1;
  const shiftR = rng(seed + 1);

  for (let w = 0; w < weeks; w++) for (const d of plan.days) {
    if (plan.skip(w, d, r)) continue;
    const now = new Date(MONDAY + (w * 7 + d) * DAY + plan.hour(r) * 3600e3);
    const minutes = plan.minutes(r, sessions);
    // Detraining over a long gap; Stagnerande loses a rep every session from week 9.
    if (lastSession && now.getTime() - lastSession > 8 * DAY) body.detrain((now.getTime() - lastSession) / (7 * DAY) - 1);
    if (plan.penalty(w)) { if (penaltyFrom < 0) penaltyFrom = sessions; body.penalty = sessions - penaltyFrom + 1; }
    const ctx: ModuleCtx = { profile, logs, tests: [], now, checkin: { date: now.toISOString().slice(0, 10), feeling: 'okej', minutes, place: 'gym' } };

    // The deload suggestion on Idag: always taken.
    const sgn = deloadSignal(ctx);
    if (sgn) { deloads.push({ week: w + 1, why: sgn.why }); profile = acceptDeload(profile, now); ctx.profile = profile; }

    const { tpl } = nextTemplate(ctx, programOf(profile));
    const p = build(ctx, tpl);
    if (p.content.kind !== 'strength') continue;
    // Invariant 4: never longer than the time you have.
    if (p.minutes > minutes) violations.push({ rule: 4, detail: `vecka ${w + 1}: ${tpl.title} ${p.minutes} min > ${minutes}` });
    // Invariant 5: the same history on another weekday gives the same session.
    const k = 1 + Math.floor(shiftR() * 6);
    const again = build(shifted(ctx, k), nextTemplate(shifted(ctx, k), programOf(profile)).tpl);
    if (sig(again) !== sig(p)) violations.push({ rule: 5, detail: `vecka ${w + 1} dag ${d}: annat pass ${k} dagar senare` });

    for (const it of p.content.items) {
      if (it.kg && it.kg > 0 && history(logs, it.id).length) {
        // What did the planner do with this exercise? Record weight drops (−7,5 %) and plateau tips.
        if (/vikten sänks/.test(it.note ?? '')) drops.push({ week: w + 1, ex: it.id });
      }
    }
    const gap = lastSession ? (now.getTime() - lastSession) / DAY : 0;
    const results = p.content.items.filter((i) => i.sets > 0).map((it) => perform(it, body, plan, r));
    const log: SessionLog = { id: `g${w}-${d}`, module: 'gym', type: tpl.type, title: tpl.title, startedAt: now.toISOString(), minutes: p.minutes, form: 'okej', data: { kind: 'strength', exercises: results, ...(p.content.primer ? { primer: { done: p.content.primer.map((d) => ({ id: d.id, sets: d.sets })) } } : {}) } };
    if (gap >= 10) comeback.add(log.id);
    for (const it of p.content.items) if ((it as StrengthItem & { plateau?: string }).plateau) plateaus.push({ week: w + 1, ex: it.id });
    logs.unshift(log);
    sessions++;
    lastSession = now.getTime();
    for (const res of results) body.train(res.id, plan.grow(w));

    // Bålpass after the session when it is due (Perfekt does every add-on; the others too – they are short).
    const after: ModuleCtx = { ...ctx, profile, logs, now: new Date(now.getTime() + p.minutes * 60e3) };
    if (coreDue(after, p)) {
      const c = coreSession(after);
      const data = c.content.kind === 'strength' ? { kind: 'strength' as const, exercises: c.content.items.map((it) => ({ ...resultOf(it, 'gym'), sets: Array.from({ length: it.sets }, () => ({ kg: it.kg ?? 0, reps: it.target ?? it.reps[0] })) })) } : undefined;
      logs.unshift({ id: `c${w}-${d}`, module: 'gym', type: c.type, title: c.title, startedAt: after.now.toISOString(), minutes: c.minutes, ...(data ? { data } : {}) });
    }
  }

  if (process.env.K10_TRACE) for (const id of process.env.K10_TRACE.split(',')) console.log(id, history(logs, id).reverse().map((h) => `${h.date.slice(5, 10)} ${h.result.sets.map((x) => `${x.kg}x${x.reps}`).join(' ')} r${h.result.rir}${h.result.deload ? ' D' : ''}`).join(' | '));
  // ---- Invariants over the whole run
  const main = logs.filter((l) => !l.type.startsWith('core')).reverse(); // oldest first
  const seq = new Map<string, { log: SessionLog; res: ExerciseResult }[]>();
  for (const l of main) if (l.data?.kind === 'strength') for (const e of l.data.exercises) { const k = `${e.id}|${e.track ?? ''}`; seq.set(k, [...(seq.get(k) ?? []), { log: l, res: e }]); }
  // 1. No lower weight after a session with more reps in total on the same weight (not after a comeback or deload).
  for (const [k, s] of seq) for (let i = 2; i < s.length; i++) {
    const a = s[i - 2].res, b = s[i - 1].res, c = s[i].res;
    if (a.deload || b.deload || c.deload || comeback.has(s[i].log.id) || comeback.has(s[i - 1].log.id)) continue;
    if (topKg(a) > 0 && topKg(a) === topKg(b) && total(b) > total(a) && topKg(c) < topKg(b)) violations.push({ rule: 1, detail: `${k}: ${topKg(b)} → ${topKg(c)} kg trots fler reps (${total(a)} → ${total(b)})` });
  }
  // 2. The same rep range in at least 95 % of an exercise's sessions.
  let same = 0, all = 0;
  for (const s of seq.values()) {
    const c = new Map<string, number>();
    for (const x of s) { const k = String(x.res.range); c.set(k, (c.get(k) ?? 0) + 1); }
    same += Math.max(...c.values()); all += s.length;
  }
  if (all && same / all < 0.95) violations.push({ rule: 2, detail: `samma repintervall i ${Math.round((same / all) * 100)} % av passen` });
  // 3. Every core exercise at least once every 7 days – for those who train every planned day.
  if (name === 'Perfekt' || name === 'Hårdtränande' || name === 'Stagnerande') {
    const ids = [...new Set(Object.values(coreBlock(profile).days).flat().map((x) => x.ex))];
    for (const id of ids) {
      const at = main.filter((l) => l.data?.kind === 'strength' && l.data.exercises.some((e) => e.id === id)).map((l) => new Date(l.startedAt).getTime());
      const pts = [MONDAY, ...at, MONDAY + weeks * 7 * DAY];
      for (let i = 1; i < pts.length; i++) if (pts[i] - pts[i - 1] > 7 * DAY + 3600e3) { violations.push({ rule: 3, detail: `${id}: ${Math.round((pts[i] - pts[i - 1]) / DAY)} dagar utan` }); break; }
    }
  }
  // 6. Stagnerande gets a deload suggestion by week 10.
  if (name === 'Stagnerande' && !deloads.some((x) => x.week >= 9 && x.week <= 10)) violations.push({ rule: 6, detail: 'inget deloadförslag vecka 9–10' });

  // ---- Report
  const endCtx: ModuleCtx = { profile, logs, tests: [], now: new Date(MONDAY + weeks * 7 * DAY), checkin: { date: '', feeling: 'okej', minutes: 60, place: 'gym' } };
  const target = muscleTargets(endCtx).per;
  const perWeek = Array.from({ length: weeks }, (_, w) => volume(logs, new Date(MONDAY + w * 7 * DAY), new Date(MONDAY + (w + 1) * 7 * DAY)));
  const perMuscle: Partial<Record<Muscle, number>> = {};
  for (const m of MUSCLES) {
    const t = target[m];
    if (!t) continue;
    const ws = perWeek.slice(2, 8);
    perMuscle[m] = ws.filter((v) => v[m] >= t.min - 0.01 && v[m] <= t.goal + 2 + 0.01).length / Math.max(1, ws.length);
  }
  const exIn = (from: number, to: number) => new Set(main.filter((l) => { const t = new Date(l.startedAt).getTime(); return t >= MONDAY + from * 7 * DAY && t < MONDAY + to * 7 * DAY; })
    .flatMap((l) => (l.data?.kind === 'strength' ? l.data.exercises.map((e) => e.id) : []))).size;
  const e1rm: K10Result['e1rm'] = {};
  for (const id of keyLifts(endCtx)) { const t = maxTrend(endCtx, id); if (t.length) e1rm[id] = [Math.round(t[0] * 10) / 10, Math.round(t[t.length - 1] * 10) / 10]; }
  const round1 = (v: Record<Muscle, number>) => Object.fromEntries(MUSCLES.filter((m) => target[m]).map((m) => [m, Math.round(v[m] * 10) / 10])) as Partial<Record<Muscle, number>>;
  return {
    name, sessions, weeks: perWeek.map(round1), target, inRange: Math.min(...Object.values(perMuscle)), perMuscle, exercises: [exIn(0, 6), exIn(6, 12)], e1rm, deloads, drops,
    plateaus: plateaus.filter((x, i, a) => a.findIndex((y) => y.ex === x.ex && y.week === x.week) === i), violations,
  };
}

/** The report as text. */
export function fmtK10(s: K10Result): string {
  const muscles = Object.keys(s.target) as Muscle[];
  const lines = [
    `## ${s.name}: ${s.sessions} pass, ${s.exercises[0]} + ${s.exercises[1]} övningar (vecka 1–6, 7–12), varje muskel inom [min, mål+2] vecka 3–8: minst ${Math.round(s.inRange * 100)} %`,
    `Set per vecka: ${muscles.map((m) => `${m} [${s.target[m]!.min}–${s.target[m]!.goal}] ${s.weeks.map((w) => w[m] ?? 0).join('/')}`).join('\n  ')}`,
    `Beräknat max: ${Object.entries(s.e1rm).map(([id, [a, b]]) => `${id} ${a}→${b}`).join(', ')}`,
    `Deload: ${s.deloads.map((d) => `v${d.week} (${d.why})`).join(', ') || 'ingen'} · Viktsänkningar: ${s.drops.map((d) => `v${d.week} ${d.ex}`).join(', ') || 'inga'} · Platåer: ${s.plateaus.map((d) => `v${d.week} ${d.ex}`).join(', ') || 'inga'}`,
    `Brott mot invarianter: ${s.violations.map((v) => `(${v.rule}) ${v.detail}`).join('; ') || 'inga'}`,
  ];
  return lines.join('\n');
}
export const weekOf = (d: Date) => weekKey(d);
export { deloadWeek };
