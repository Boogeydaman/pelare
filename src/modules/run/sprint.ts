// The sprint part of the easy run in Snabbare 5 km: close to top speed once a week, without an extra session.
// The week's easy run keeps its running minutes – jog, drills, strides and sprints all fit inside them – and only
// the walking rest makes it longer. Steered by feel (% of max), never by GPS pace. Three phases: strides on the
// flat (weeks 6–8 of the first block), hills (4 weeks), flat sprints (4 weeks, then on). A step is done when the
// session is, so a missed week repeats it. The rules are the user's own brief, starting values rather than
// research results.
import type { PlannedSession, Profile, RunSegment, SessionLog, SprintPlan } from '../../core/types';
import { weekStart } from '../../core/format';
import { runProgramId } from '../common';
import type { ModuleCtx } from '../types';
import { RUN } from './config';
import { painState } from './pain';
import { easy, runMin, runs, type Guard } from './planner';

const DAY = 864e5;
export interface SprintStep { phase: 1 | 2 | 3; step: number; reps: number; work: number; meters?: number; pct: string; rest: number; light?: boolean; label: string }

const STRIDES = { reps: 4, testReps: 3, work: 20, pct: '80–85 %', rest: 75, from: 6, to: 8 };
const HILL = [[5, 8, '80 %'], [6, 8, '85 %'], [6, 10, '85–90 %'], [4, 8, '80 %']] as const;
const FLAT = [[4, 30, '85 %'], [5, 30, '90 %'], [5, 40, '90–95 %'], [3, 40, '85 %']] as const;
/** After phase 3: the same kind of session week after week, every fourth one light. */
const KEEP = [[4, 30, '90–95 %'], [5, 40, '90–95 %'], [6, 50, '90–95 %'], [3, 40, '85 %']] as const;
/** Time for a distance: GPS is too coarse for 30–50 m, so the sprint gets a short time with some margin. */
const SECONDS: Record<number, number> = { 30: 6, 40: 7, 50: 9 };

export const sprintOn = (p: Profile) => runProgramId(p) === '5k' && p.sprint !== false;
/** Local date, for the "easy run today" choice. */
export const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const sprintOf = (l: SessionLog) => (l.data?.kind === 'run' ? l.data.sprint : undefined);

/** Which week of the current block it is (1 = the first), not capped at the programme's length. */
const blockWeek = (p: Profile, now: Date) => Math.max(1, Math.floor((now.getTime() - new Date(p.enrollments.run?.startedAt ?? now).getTime()) / (7 * DAY)) + 1);

/** Where you are: sprint sessions done in each phase. At most one a week counts, and only when at least half was done. */
function progress(p: Profile, logs: SessionLog[]) {
  const all = runs(logs).filter((l) => runMin(l) > 0).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  // 10+ days without running: phase 2 starts over from the run that ended the break.
  let cut = 0;
  for (let i = 1; i < all.length; i++) {
    const t = new Date(all[i].startedAt).getTime();
    if (t - new Date(all[i - 1].startedAt).getTime() >= RUN.breakDays * DAY) cut = t;
  }
  const done = all.filter((l) => { const s = sprintOf(l); return !!s && s.done > 0 && s.done * 2 >= s.reps; });
  const weeks = (ls: SessionLog[]) => new Set(ls.map((l) => weekStart(new Date(l.startedAt)).getTime())).size;
  const block = new Date(p.enrollments.run?.startedAt ?? 0).getTime();
  const later = done.filter((l) => sprintOf(l)!.phase > 1);
  return {
    ever: done.length > 0, everLater: later.length > 0,
    before: done.some((l) => sprintOf(l)!.phase === 1 && new Date(l.startedAt).getTime() < block),
    first: weeks(done.filter((l) => sprintOf(l)!.phase === 1)),
    count: weeks(later.filter((l) => new Date(l.startedAt).getTime() >= cut)),
  };
}

const row = (phase: 2 | 3, k: number, step: number, r: readonly [number, number, string], label: string): SprintStep => ({
  phase, step, reps: r[0], work: phase === 2 ? r[1] : SECONDS[r[1]], ...(phase === 3 ? { meters: r[1] } : {}), pct: r[2],
  rest: phase === 2 ? 120 : 180, ...(k === 3 ? { light: true } : {}), label,
});

function stepFor(week: number, s: { ever: boolean; everLater: boolean; before: boolean; first: number; count: number }): SprintStep | null {
  if (!s.everLater && !s.before && week <= STRIDES.to) {
    if (week < STRIDES.from) return null;
    // Week 8 is the test week: three only.
    return { phase: 1, step: s.first, reps: week === STRIDES.to ? STRIDES.testReps : STRIDES.reps, work: STRIDES.work, pct: STRIDES.pct, rest: STRIDES.rest, label: `Fas 1 av 3 · vecka ${week} av ${STRIDES.to}` };
  }
  const n = s.count;
  if (n < 4) return row(2, n, n, HILL[n], `Fas 2 av 3 · vecka ${n + 1} av 4${n === 3 ? ' (lätt)' : ''}`);
  if (n < 8) return row(3, n - 4, n, FLAT[n - 4], `Fas 3 av 3 · vecka ${n - 3} av 4${n === 7 ? ' (lätt)' : ''}`);
  const k = (n - 8) % 4;
  return row(3, k, n, KEEP[k], `Sprint varje vecka${k === 3 ? ' · lätt vecka' : ''}`);
}

/** The next sprint step, or null before week 6 of the first block. */
export const sprintStep = (p: Profile, logs: SessionLog[], now: Date): SprintStep | null =>
  (sprintOn(p) ? stepFor(blockWeek(p, now), progress(p, logs)) : null);

const thisWeekDone = (logs: SessionLog[], now: Date) => runs(logs).some((l) => !!sprintOf(l) && new Date(l.startedAt) >= weekStart(now));

/** The steps for the coming weeks if every session gets done, for "Planen framåt": week 1 = next week. */
export function sprintAhead(p: Profile, logs: SessionLog[], now: Date, weeks: number): (SprintStep | null)[] {
  if (!sprintOn(p)) return Array(weeks).fill(null);
  const s = progress(p, logs), w = blockWeek(p, now);
  const add = (x: SprintStep | null) => { if (!x) return; s.ever = true; if (x.phase === 1) s.first++; else { s.everLater = true; s.count++; } };
  if (!thisWeekDone(logs, now)) add(stepFor(w, s));
  return Array.from({ length: weeks }, (_, k) => { const x = stepFor(w + k + 1, s); add(x); return x; });
}

export const workText = (s: Pick<SprintStep, 'reps' | 'work' | 'meters'>) => `${s.reps} × ${s.meters ? `${s.meters} m` : `${s.work} s`}`;
const PLACE = { 1: 'stegringslopp', 2: 'i backe', 3: 'på plan mark' } as const;
export const stepText = (s: SprintStep) => `${workText(s)} ${PLACE[s.phase]}`;

// ---------------------------------------------------------------- When not to sprint

/** Pain in the back of the thigh, the calf or the Achilles: no sprint until a run after it was free from pain. */
export function sprintPain(ctx: ModuleCtx): boolean {
  const spots = ['baksida', 'halsena'];
  const done = runs(ctx.logs).filter((l) => runMin(l) > 0);
  const free = (after: (l: SessionLog) => boolean) => done.some((l) => after(l) && !l.pain);
  const today = ctx.checkin.pain;
  if (today && today.level > 0 && spots.includes(today.spot)) return true;
  const hurt = done.filter((l) => (l.pain ?? 0) > 0 && l.painSpot && spots.includes(l.painSpot));
  if (hurt.some((h) => !free((l) => l.startedAt > h.startedAt))) return true;
  return (ctx.recentCheckins ?? []).some((c) => c.pain && c.pain.level > 0 && spots.includes(c.pain.spot) && !free((l) => dayKey(new Date(l.startedAt)) >= c.date));
}

/** Truly heavy legs yesterday: three or more sets of a big squat, hinge or leg press at 8 reps or fewer, or a session at effort 8+. */
const HEAVY = ['squat', 'front_squat', 'hack_squat', 'deadlift', 'rdl', 'leg_press'];
export function heavyLegsYesterday(ctx: ModuleCtx): boolean {
  const y = dayKey(new Date(ctx.now.getFullYear(), ctx.now.getMonth(), ctx.now.getDate() - 1));
  return ctx.logs.some((l) => l.module === 'gym' && l.data?.kind === 'strength' && dayKey(new Date(l.startedAt)) === y
    && l.data.exercises.some((e) => HEAVY.includes(e.id) && !e.deload && e.sets.length >= 3
      && ((l.effort ?? 0) >= 8 || e.sets.reduce((a, x) => a + x.reps, 0) / e.sets.length <= 8)));
}

/** Why today's easy run has no sprints ('' = nothing to say), or null when it can have them. */
function whyNot(ctx: ModuleCtx): string | null {
  const { now, logs, profile, checkin } = ctx;
  if (profile.sprintSkip === dayKey(now)) return 'Ingen sprint i dag, du valde ett vanligt lugnt pass. Steget ligger kvar till nästa gång.';
  if (thisWeekDone(logs, now)) return '';
  if (sprintPain(ctx)) return 'Ingen sprint: ont i baksida lår eller vad. Den kommer tillbaka när du har sprungit ett lugnt pass utan smärta.';
  if (painState(ctx).hardLocked) return 'Ingen sprint förrän smärtan har släppt.';
  if (checkin.feeling === 'trott') return 'Du är trött i dag, så sprinten väntar till nästa gång.';
  const sick = (ctx.recentCheckins ?? []).filter((c) => c.feeling === 'sjuk' && now.getTime() - new Date(c.date).getTime() <= 7 * DAY).map((c) => c.date).sort().pop();
  if (sick && !runs(logs).some((l) => runMin(l) > 0 && dayKey(new Date(l.startedAt)) > sick)) return 'Första passet efter att du varit sjuk är lugnt. Sprinten väntar till nästa gång.';
  // 48 h between sprint and intervals = at least one whole day between.
  const near = [0, 1].map((k) => dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - k)));
  if (runs(logs).some((l) => ['intervals', 'tempo', 'test'].includes(l.type) && near.includes(dayKey(new Date(l.startedAt))))) return 'Ingen sprint så nära ett hårt löppass – det ska vara minst en hel dag emellan.';
  return null;
}

// ---------------------------------------------------------------- The session

const WHY = {
  1: 'Korta ökningar vänjer benen vid högre fart innan det blir riktig sprint.',
  2: 'I backe får du full kraft med lägre fart och kortare steg, så baksida lår och vader hinner vänja sig.',
  3: 'Nära maxfart en gång i veckan håller sprintförmågan vid liv och förbereder kroppen för fotboll.',
} as const;
const CUE = {
  1: 'Öka mjukt hela vägen, avslappnade axlar.',
  2: 'Uppför en kort backe, kraftiga steg. Gå ner igen i vilan.',
  3: 'Torr och plan mark. Öka mjukt och spring avslappnat.',
} as const;
export const SPRINT_STOP = 'Avsluta sprintdelen om farten tydligt sjunker.';
export const SPRINT_CARE = 'Smärta eller tryck i bröst, hals eller käke, eller känns det som att du ska svimma: avbryt och kontakta vården. Släpper det inte i vila, ring 112.';

/** The easy run with today's sprint part, the same running minutes. Null when it does not fit. */
export function sprintSession(st: SprintStep, minutes: number, timeMin: number): PlannedSession | null {
  const seg = (label: string, seconds: number, effort: RunSegment['effort'], extra: Partial<RunSegment> = {}): RunSegment => ({ label, seconds, effort, ...extra });
  const make = (reps: number): RunSegment[] | null => {
    const nStr = st.phase === 1 ? 0 : st.light ? 2 : 3;
    const drills = minutes >= 25 ? 5 : minutes >= 20 ? 4 : 3;
    const fast = nStr * 15 + reps * st.work;
    let jog = minutes >= 25 ? 10 : 8;
    let tail = minutes * 60 - (jog + drills) * 60 - fast;
    if (tail < 180) { tail += (jog - 8) * 60; jog = 8; }
    if (tail < 180) return null;
    const name = st.phase === 1 ? 'Stegringslopp' : st.phase === 2 ? 'Sprint i backe' : `Sprint ${st.meters} m`;
    return [
      seg('Lugn jogg', jog * 60, 'lugnt'),
      seg('Löpskolning', drills * 60, 'lugnt', { part: 'drill', cue: 'Höga knän, hälkick och lätta skutt, 20–30 meter i taget.' }),
      ...Array.from({ length: nStr }, (_, i) => [
        seg(`Stegring ${i + 1} av ${nStr}`, 15, 'hårt', { part: 'stride', cue: 'Gradvis snabbare, inte för fullt.' }),
        seg('Gå', i < nStr - 1 ? 45 : 60, 'gå', { part: 'stride' }),
      ]).flat(),
      ...Array.from({ length: reps }, (_, i) => [
        seg(`${name}, ${i + 1} av ${reps}`, st.work, 'hårt', { part: 'sprint', feel: `${st.pct} av max`, cue: CUE[st.phase], ...(st.meters ? { info: `${st.meters} m` } : {}) }),
        seg('Gå och vila', i < reps - 1 ? st.rest : 60, 'gå', { part: 'sprint' }),
      ]).flat(),
      seg('Lugn jogg', tail, 'lugnt'),
    ];
  };
  const total = (s: RunSegment[]) => Math.round(s.reduce((a, x) => a + x.seconds, 0) / 60);
  // Too little time today: fewer sprints (at least three), otherwise a plain easy run.
  for (let reps = st.reps; reps >= 3; reps--) {
    const segments = make(reps);
    if (!segments || total(segments) > timeMin) continue;
    const sprint: SprintPlan = { phase: st.phase, step: st.step, reps, planned: st.reps, label: st.label, what: stepText({ ...st, reps }), pct: `${st.pct} av max`, rest: st.rest, runMin: minutes, why: WHY[st.phase] };
    return {
      id: 'run:sprint', module: 'run', type: 'easy', title: 'Sprint + lugnt', effort: 'lugnt', minutes: total(segments), sprint,
      summary: `${stepText({ ...st, reps })} · ${minutes} min löpning`,
      reasons: [{ text: `${st.label}. ${WHY[st.phase]}` }, ...(reps < st.reps ? [{ text: `${reps} sprintar i stället för ${st.reps}, så att passet ryms på ${timeMin} minuter.` }] : [])],
      content: { kind: 'run', segments },
    };
  }
  return null;
}

/** The week's easy run in Snabbare 5 km: with the sprint part when it is time for it, otherwise as before. */
export function withSprint(ctx: ModuleCtx, minutes: number, g: Guard): PlannedSession {
  const plain = easy(minutes, g);
  const st = sprintStep(ctx.profile, ctx.logs, ctx.now);
  if (!st) return plain;
  const no = whyNot(ctx);
  const m = Math.max(15, Math.min(minutes, g.maxMin)); // the easy run's own running minutes
  const s = no === null ? sprintSession(st, m, ctx.checkin.minutes) : null;
  if (!s) {
    const text = no ?? (m < 17 ? 'Ingen sprint i dag: passet är för kort för att hinna värma upp ordentligt.' : `Sprintdelen ryms inte på ${ctx.checkin.minutes} minuter i dag. Steget ligger kvar till nästa gång.`);
    return text ? { ...plain, reasons: [{ text }, ...plain.reasons] } : plain;
  }
  const heavy = heavyLegsYesterday(ctx) ? [{ text: 'Du körde riktigt tunga ben i går. Ta sprintarna lite lugnare, eller välj vanligt lugnt pass.' }] : [];
  return { ...s, reasons: [s.reasons[0], ...heavy, ...s.reasons.slice(1), { text: `Samma löptid som ett vanligt lugnt pass, ${m} min. ${plain.reasons[1].text}` }] };
}
