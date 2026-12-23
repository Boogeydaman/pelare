import { ArrowLeftRight, ArrowUpDown, Check, ChevronLeft, Info, ListOrdered, Minus, Plus, Timer } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { beep, unlockAudio } from '../../shared/ui/sound';
import { fmtClock, fmtNum, vibrate } from '../../core/format';
import type { ExerciseResult, Feel, LogData, PrimerLog, StrengthItem } from '../../core/types';
import { Dim, ON, ON_DIM, ON_LINE, OnButton, RoundButton, ACCENT, ON_ACCENT } from '../../shared/player/parts';
import { useCountdown } from '../../shared/ui/hooks';
import { ExerciseVisual } from '../../shared/ui/ExerciseVisual';
import { Primary, Ring, Sheet } from '../../shared/ui/kit';
import { HOWTO } from './howto';
import { FORM } from './form';
import { TechniqueVideos } from '../../shared/ui/TechniqueVideos';
import { useCtx } from '../../core/ctx';
import { EX, EXERCISES, MUSCLE_NAME, loadUnit, type Muscle } from './exercises';
import { canDo } from './equipment';
import { Form as CustomForm, registerCustom, type CustomExercise } from './custom';
import { saveCustomExercises, saveTest, uid, useCustomExercises } from '../../core/db';
import { TextInput, parseNum } from '../../shared/ui/fields';
import { DRILLS } from './primer';
import { JUMP } from './body';
import { adjustKg, canPair, equipmentAt, extraExercises, muscleWeek, resultOf, similar, supersetMinutes, supersetPairs, swapItem, timeModel } from './planner';
import type { PlayerProps } from '../types';

interface Saved { ex: number; set: number; phase: 'primer' | 'work' | 'feel' | 'extra'; prim?: Record<string, boolean>; primLog?: PrimerLog; primT0?: number; kg: number; reps: number; results: ExerciseResult[]; swaps?: Record<number, string>; warm?: Record<string, boolean>; order?: number[]; added?: StrengthItem[]; asked?: boolean; pairs?: [number, number][]; skipped?: number[] }

/**
 * Do the exercise at position `j` now (a machine is busy): the new order as a list of old positions. A
 * superset moves as a pair, and the current exercise (with its partner) comes right after.
 */
export function reorder(n: number, pairs: [number, number][], ex: number, j: number): number[] {
  const unit = (p: number) => [...(pairs.find((x) => x.includes(p)) ?? [p])].sort((a, b) => a - b);
  const all = Array.from({ length: n }, (_, k) => k);
  const move = unit(j), now = unit(ex);
  if (move.includes(ex)) return all;
  const rest = all.filter((p) => !move.includes(p));
  const at = rest.indexOf(now[0]);
  return [...rest.slice(0, at), ...move, ...rest.slice(at)];
}
const KEY = 'pelare.gymplayer';

function restore(storageKey: string): Saved | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    return raw && raw.key === storageKey ? (raw.state as Saved) : null;
  } catch { return null; }
}

/** What a session closed early had saved so far (and clears it) – "Spara det jag har gjort". */
export function takeSaved(storageKey: string): LogData | undefined {
  const s = restore(storageKey);
  if (!s) return undefined;
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  const exercises = s.results.filter((x) => x.sets.length);
  return exercises.length || s.primLog ? { kind: 'strength', exercises, ...(s.primLog ? { primer: s.primLog } : {}) } : undefined;
}

export function GymPlayer({ plan, storageKey, onProgress, onFinish: finishOuter }: PlayerProps) {
  const ctx = useCtx();
  const saved = useMemo(() => restore(storageKey), [storageKey]);
  const [swaps, setSwaps] = useState<Record<number, string>>(saved?.swaps ?? {});
  // Ticked warm-up sets, keyed "exercise:set" (and "exercise:done" when the warm-up is finished).
  const [warm, setWarm] = useState<Record<string, boolean>>(saved?.warm ?? {});
  // Exercises swapped during the session get their own target from the history.
  // The order can change during the session (a machine is busy): positions → the plan's exercises.
  // Exercises added at the end ("Har du extra tid?") come after the plan's own.
  const [added, setAdded] = useState<StrengthItem[]>(saved?.added ?? []);
  const [asked, setAsked] = useState(saved?.asked ?? false);
  const [noExtra, setNoExtra] = useState(false);
  // Supersets (positions done back to back, rest after the pair) and exercises skipped on purpose.
  const [pairs, setPairs] = useState<[number, number][]>(saved?.pairs ?? (plan.content.kind === 'strength' ? plan.content.pairs ?? [] : []));
  const [skipped, setSkipped] = useState<number[]>(saved?.skipped ?? []);
  const [flash, setFlash] = useState<string | null>(null);
  const [ssOpen, setSsOpen] = useState(false);
  const nextKg = useRef<Record<number, number>>({});
  const base = useMemo(() => [...(plan.content.kind === 'strength' ? plan.content.items : []), ...added], [plan, added]);
  const [order, setOrder] = useState<number[]>(saved?.order ?? base.map((_, i) => i));
  const items: StrengthItem[] = useMemo(() => order.map((k) => base[k]).filter(Boolean)
    .map((it, i) => (swaps[order[i]] ? swapItem(it, swaps[order[i]], ctx?.logs ?? [], ctx?.profile, ctx?.checkin.place) ?? it : it)), [base, order, swaps, ctx?.logs, ctx?.profile, ctx?.checkin.place]);
  const [ex, setEx] = useState(saved?.ex ?? 0);
  const [set, setSet] = useState(saved?.set ?? 0);
  // The explosive start (jumps with full intent) comes first when the plan has one.
  const primer = plan.content.kind === 'strength' ? plan.content.primer ?? [] : [];
  const [phase, setPhase] = useState<'primer' | 'work' | 'rest' | 'feel' | 'check' | 'extra'>(saved?.phase ?? (primer.length ? 'primer' : 'work'));
  const [prim, setPrim] = useState<Record<string, boolean>>(saved?.prim ?? {});
  const [primLog, setPrimLog] = useState<PrimerLog | undefined>(saved?.primLog);
  const primT0 = useRef(saved?.primT0 ?? Date.now());
  const [primHelp, setPrimHelp] = useState<number | null>(null);
  const [jump, setJump] = useState('');
  // After the first set: how many reps were left – the next sets' weight is adjusted if it was clearly off.
  const [adjusted, setAdjusted] = useState<string | null>(null);
  const [kg, setKg] = useState(saved?.kg ?? items[0]?.kg ?? 20);
  const [reps, setReps] = useState(saved?.reps ?? items[0]?.target ?? items[0]?.reps[0] ?? 8);
  const place = ctx?.checkin.place;
  const initialPairs = plan.content.kind === 'strength' ? plan.content.pairs ?? [] : [];
  const [results, setResults] = useState<ExerciseResult[]>(saved?.results ?? items.map((i, k) => resultOf(i, place, initialPairs.some((pr) => pr.includes(k)))));
  // When the current set's work started – each set's start and end are saved to learn how long sessions take (krav 5).
  const workStart = useRef(Date.now());

  // Save after every change so a locked phone or reload does not lose the session.
  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify({ key: storageKey, state: { ex, set, phase: phase === 'rest' || phase === 'check' ? 'work' : phase, prim, primLog, primT0: primT0.current, kg, reps, results, swaps, warm, order, added, asked, pairs, skipped } })); } catch { /* ignore */ }
  }, [storageKey, ex, set, phase, prim, primLog, kg, reps, results, swaps, warm, order, added, asked, pairs, skipped]);
  const onFinish: typeof finishOuter = (data) => { try { localStorage.removeItem(KEY); } catch { /* ignore */ } finishOuter(data); };
  /** The session as done: the exercises with sets, and the explosive start when it was done. */
  const doneData = (res: ExerciseResult[]): LogData => ({ kind: 'strength', exercises: res.filter((x) => x.sets.length), ...(primLog ? { primer: primLog } : {}) });
  const [help, setHelp] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  // Add an exercise during the session, or make your own (saved for later sessions too).
  const [addOpen, setAddOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [makeOwn, setMakeOwn] = useState<null | 'swap' | 'add'>(null);
  const customList = useCustomExercises();
  const options = useMemo(() => (ctx && items[ex] ? similar(items[ex].id, equipmentAt(ctx.profile, ctx.checkin.place)) : []), [ctx, items, ex]);
  const swapTo = (id: string) => {
    const next = { ...swaps, [order[ex]]: id };
    setSwaps(next);
    const n = swapItem(items[ex], id, ctx?.logs ?? [], ctx?.profile, place);
    if (n) { setKg(n.kg ?? 20); setReps(n.targets?.[0] ?? n.target ?? n.reps[0]); setResults((r) => r.map((x, i) => (i === ex ? resultOf(n, place, partnerOf(ex) >= 0) : x))); }
    setSwapOpen(false);
  };
  const rest = useCountdown(useCallback(() => { vibrate([200, 100, 200]); beep(3, 1046, 160); setPhase('work'); }, []));
  // Ten seconds left of the rest: a short signal so you have time to get into position.
  const warned = useRef(false);
  useEffect(() => {
    if (phase !== 'rest' || !rest.running) { warned.current = false; return; }
    if (!warned.current && rest.total > 15 && rest.left <= 10) { warned.current = true; vibrate(120); beep(1, 660, 120); }
  }, [phase, rest.running, rest.left, rest.total]);
  const it = items[ex];
  const totalSets = items.reduce((a, i) => a + i.sets, 0);
  useEffect(() => { if (phase === 'work') workStart.current = Date.now(); }, [phase, ex, set]);

  useEffect(() => {
    const done = results.reduce((a, r) => a + r.sets.length, 0);
    onProgress(totalSets ? done / totalSets : 0);
  }, [results, totalSets, onProgress]);

  if (!it) return null;

  const partnerOf = (p: number) => { const pr = pairs.find((x) => x.includes(p)); return pr ? (pr[0] === p ? pr[1] : pr[0]) : -1; };
  const isOpen = (p: number, res: ExerciseResult[]) => !!items[p] && !skipped.includes(p) && (res[p]?.sets.length ?? 0) < items[p].sets;
  // Krav 5: after a superset pair, the longer of the two rests.
  const pairRest = (a: number, b: number) => Math.max(items[a].restSec, items[b].restSec);
  /** After a set (or the last set's feel question): in a superset, straight on to the partner if it is a set
   *  behind, otherwise rest and then the partner; alone, rest and the next set. */
  const route = (res: ExerciseResult[], stayRest: number) => {
    const p = partnerOf(ex);
    if (p >= 0 && isOpen(p, res)) {
      const behind = (res[p]?.sets.length ?? 0) < (res[ex]?.sets.length ?? 0);
      goTo(p, res);
      if (behind) { setFlash(`Superset: direkt vidare till ${items[p].name} – ingen vila emellan.`); setPhase('work'); return; }
      setFlash(null); setPhase('rest'); rest.start(pairRest(ex, p)); return;
    }
    // The partner is done: the sets left are alone, with this exercise's own rest.
    setFlash(null); setPhase('rest'); rest.start(stayRest);
  };
  const done = () => {
    vibrate(30);
    unlockAudio();
    const pp = partnerOf(ex);
    const res = results.map((x, i) => (i === ex ? { ...x, sets: [...x.sets, { kg: it.bodyweight ? 0 : kg, reps, t0: workStart.current, t1: Date.now() }], ...(pp >= 0 ? { paired: true, restPlan: pairRest(ex, pp) } : {}) } : x));
    setResults(res);
    delete nextKg.current[ex];
    setAdjusted(null);
    if (set + 1 >= it.sets) { setPhase('feel'); return; }
    setSet(set + 1);
    // Krav 1: each set has its own floor – the next set starts from its target, not from what you just did.
    if (it.targets?.[set + 1] !== undefined) setReps(it.targets[set + 1]);
    const check = set === 0 && !it.bodyweight && kg > 0 && it.unit !== 'sek' && reps <= 15;
    if (check) setPhase('check'); else route(res, it.restSec);
  };

  /** The answer to "how many reps were left?" after the first set. */
  const checked = (left: number | null) => {
    if (left !== null) {
      setResults((r) => r.map((x, i) => (i === ex ? { ...x, firstRir: Math.min(4, left) } : x)));
      const w = adjustKg(kg, results[ex]?.sets[0]?.reps ?? reps, left, it.target ?? it.reps[0], it.step);
      if (w !== null) { setKg(w); nextKg.current[ex] = w; setAdjusted(`${it.name}: ${w > kg ? 'höjt' : 'sänkt'} till ${fmtNum(w)} kg – du hade ${left >= 5 ? '4 eller fler' : left} reps kvar, målet är 2–3.`); }
    }
    route(results, it.restSec);
  };

  /** Go to an exercise, continuing where it was left (a skipped one starts from set 1). */
  const goTo = (j: number, res: ExerciseResult[]) => {
    const n = items[j];
    const doneSets = res[j]?.sets ?? [];
    setEx(j); setSet(Math.min(doneSets.length, n.sets - 1));
    setKg(nextKg.current[j] ?? (doneSets.length ? doneSets[doneSets.length - 1].kg : n.kg ?? 20)); setReps(n.targets?.[Math.min(doneSets.length, n.sets - 1)] ?? n.target ?? n.reps[0]);
  };
  /** The next exercise not yet done after `from` (exercises done before going back are passed by). */
  /** In a superset: the one of the two that is a set behind (left halfway when a machine was busy), else the first. */
  const firstOf = (j: number, res: ExerciseResult[]) => {
    const p = partnerOf(j), n = (x: number) => res[x]?.sets.length ?? 0;
    return p >= 0 && isOpen(p, res) && (n(p) < n(j) || (n(p) === n(j) && p < j)) ? p : j;
  };
  const nextAfter = (from: number, res: ExerciseResult[]) => {
    for (let j = from + 1; j < items.length; j++) if ((res[j]?.sets.length ?? 0) < items[j].sets && !skipped.includes(j)) return firstOf(j, res);
    return -1;
  };
  // Gym sessions can get one or two extra exercises at the end (not the hip rehab or the short ab sessions).
  const canExtend = plan.module === 'gym' && !plan.type.startsWith('hip') && !plan.type.startsWith('core');
  const end = (res: ExerciseResult[]) => {
    if (canExtend && !asked && ctx) { setPhase('extra'); return; }
    onFinish(doneData(res));
  };
  /** Krav 7: reps left in the last set, 0–4 (4 = four or more); the old easy/moderate/hard follows from it. */
  const feel = (f: Feel, rir?: number) => {
    const updated = results.map((x, i) => (i === ex ? { ...x, feel: f, ...(rir !== undefined ? { rir } : {}) } : x));
    setResults(updated);
    const p = partnerOf(ex);
    if (p >= 0 && isOpen(p, updated)) { route(updated, 90); return; }
    const j = nextAfter(p >= 0 ? Math.min(ex, p) : ex, updated);
    if (j < 0) { end(updated); return; }
    goTo(j, updated);
    setPhase('rest'); rest.start(90);
  };
  /** Extra time: the coach adds one or two exercises for what lags this week. */
  const [focus, setFocus] = useState<Muscle | undefined>(undefined);
  const extend = (minutes: number | null, superset = false) => {
    setAsked(true);
    if (minutes === null || !ctx) { onFinish(doneData(results)); return; }
    const x = extraExercises(ctx, results, superset ? 20 : minutes, focus, superset);
    if (!x.items.length) { setNoExtra(true); return; }
    const from = base.length;
    const more = x.items.map((it, k) => ({ ...it, note: [x.why[k], it.note].filter(Boolean).join(' ') }));
    setAdded([...added, ...more]);
    setOrder([...order, ...more.map((_, k) => from + k)]);
    const res = [...results, ...more.map((i, k) => resultOf(i, place, superset && more.length === 2 && canPair(more[0], more[1]) && k < 2))];
    setResults(res);
    // Two extra exercises in about ten minutes: done as a superset when they train different muscles.
    if (superset && more.length === 2 && canPair(more[0], more[1])) setPairs([...pairs, [from, from + 1]]);
    const n = more[0];
    setEx(items.length); setSet(0); setKg(n.kg ?? 20); setReps(n.targets?.[0] ?? n.target ?? n.reps[0]);
    setPhase('rest'); rest.start(60);
  };
  /** Back to an earlier exercise that is not done – skipped by mistake, or left halfway. */
  const prevOpen = (() => { for (let j = ex - 1; j >= 0; j--) if ((results[j]?.sets.length ?? 0) < items[j].sets) return j; return -1; })();
  const back = () => { if (prevOpen >= 0 && set === 0) goTo(prevOpen, results); };

  /** An extra exercise last in the session (3 sets, its own target from your history). */
  const addExercise = (id: string) => {
    const n = swapItem({ ...items[ex], sets: 3 }, id, ctx?.logs ?? [], ctx?.profile, place);
    if (!n) return;
    const from = base.length;
    setAdded([...added, n]);
    setOrder([...order, from]);
    setResults([...results, resultOf(n, place)]);
    setAddOpen(false); setQuery('');
  };
  /** Your own exercise: saved with the others (library, swap lists, later sessions), then used right away. */
  const saveOwn = async (e: CustomExercise) => {
    const list = [...(customList ?? []).filter((x) => x.id !== e.id), e];
    registerCustom(list);
    await saveCustomExercises(list);
    const mode = makeOwn;
    setMakeOwn(null);
    if (mode === 'swap') swapTo(e.id); else addExercise(e.id);
  };
  // Short on time: the rest of the session as supersets.
  const leftPos = items.map((_, i) => i).filter((i) => i >= ex && isOpen(i, results) && partnerOf(i) < 0);
  const ssPlan = supersetPairs(items, leftPos);
  const ssTime = supersetMinutes(items, leftPos, ssPlan, ctx ? timeModel(ctx.logs.slice(0, 30)) : undefined);
  const startSupersets = () => { setPairs([...pairs, ...ssPlan]); setSsOpen(false); setListOpen(false); };
  const eqToday = ctx ? equipmentAt(ctx.profile, ctx.checkin.place) : null;
  const addable = eqToday ? EXERCISES.filter((e) => canDo(e, eqToday) && e.group !== 'Höftrehab' && !items.some((i) => i.id === e.id)
    && (!query.trim() || `${e.name} ${e.group} ${e.primary.map((m) => MUSCLE_NAME[m]).join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()))) : [];

  /** Open exercises outside the current one and its superset partner: can be done now instead. Skipped ones too. */
  const canDoNow = (j: number) => j !== ex && !!items[j] && (results[j]?.sets.length ?? 0) < items[j].sets;
  /** The machine is busy: do another exercise (or superset) now; the current one comes right after, with its sets kept. */
  const doNow = (j: number) => {
    if (!canDoNow(j)) return;
    const p = partnerOf(j);
    if (skipped.includes(j)) setSkipped(skipped.filter((x) => x !== j));
    // Within a superset only the turn changes: the pair takes every other set by itself.
    if (p === ex) { goTo(j, results); setFlash(null); setListOpen(false); return; }
    const perm = reorder(items.length, pairs, ex, j);
    const to = (old: number) => perm.indexOf(old);
    const start = firstOf(j, results);
    const name = (x: number) => { const q = partnerOf(x); return q >= 0 && isOpen(q, results) ? `${items[Math.min(x, q)].name} + ${items[Math.max(x, q)].name}` : items[x].name; };
    goTo(start, results);
    setEx(to(start));
    setFlash(`Bytt ordning: ${name(j)} nu, sedan ${name(ex)}.`);
    setOrder(perm.map((k) => order[k]));
    setResults(perm.map((k) => results[k]));
    setPairs(pairs.map(([a, b]) => [to(a), to(b)]));
    setSkipped(skipped.filter((x) => x !== j).map(to));
    // The ticked warm-up sets and suggested weights follow their exercise.
    setWarm(Object.fromEntries(Object.entries(warm).map(([k, v]) => { const [pos, ...r] = k.split(':'); return [[to(Number(pos)), ...r].join(':'), v]; })));
    nextKg.current = Object.fromEntries(Object.entries(nextKg.current).map(([k, v]) => [to(Number(k)), v]));
    setListOpen(false);
  };
  /** The next exercise or superset after the current one – for "Upptaget? Ta nästa först". */
  const nextUnit = items.findIndex((_, i) => i > ex && i !== partnerOf(ex) && isOpen(i, results));

  const skip = () => {
    setSkipped([...skipped, ex]);
    const p = partnerOf(ex);
    if (p >= 0 && isOpen(p, results)) { goTo(p, results); setFlash(null); setPhase('work'); return; }
    const j = nextAfter(p >= 0 ? Math.min(ex, p) : ex, results);
    if (j < 0) { end(results); return; }
    goTo(j, results); setPhase('work');
  };

  /** Done with the explosive start: the ticked sets (all of them when none were ticked), or skipped. */
  const primerDone = (skip: boolean) => {
    const ticked = primer.map((d, k) => ({ id: d.id, sets: Array.from({ length: d.sets }, (_, j) => prim[`${k}:${j}`]).filter(Boolean).length }));
    const any = ticked.some((d) => d.sets > 0);
    const done = skip || any ? ticked : primer.map((d) => ({ id: d.id, sets: d.sets }));
    setPrimLog(done.some((d) => d.sets > 0) ? { done, t0: primT0.current, t1: Date.now() } : undefined);
    const cm = parseNum(jump);
    if (cm && cm >= 30 && cm <= 400) void saveTest({ id: uid(), module: 'gym', testId: JUMP, value: Math.round(cm), unit: 'cm', date: new Date().toISOString() });
    setPhase('work');
  };
  if (phase === 'primer') {
    const mins = plan.content.kind === 'strength' ? plan.content.primerMin : undefined;
    // The broad jump doubles as a test: offered when it is today's jump and was not measured the last four weeks.
    const measure = primer.some((d) => d.id === 'broad_jump') && !(ctx?.tests ?? []).some((t) => t.testId === JUMP && Date.now() - new Date(t.date).getTime() < 28 * 864e5);
    return (
      <div className="fade flex flex-1 flex-col">
        <Dim>Explosivstart{mins ? ` · cirka ${mins} min` : ''}</Dim>
        <h1 className="mt-1 font-serif text-title">Snabbt först</h1>
        <Dim className="mt-2 text-[15px] leading-snug">Full kraft i varje rep och vila tills du är pigg igen – sluta innan det blir tungt. Det är snabbheten som tränas, inte konditionen.</Dim>
        <ol className="mt-4 flex flex-col gap-3">
          {primer.map((d, k) => (
            <li key={d.id} className="rounded-2xl px-4 py-3" style={{ background: 'rgb(var(--onpillar) / 0.12)' }}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[17px] font-semibold">{d.name}</span>
                <button onClick={() => setPrimHelp(primHelp === k ? null : k)} aria-expanded={primHelp === k} className="flex min-h-[36px] shrink-0 items-center gap-1 text-[13px] underline underline-offset-4" style={{ color: ON_DIM }}>
                  <Info size={14} aria-hidden="true" /> Hur gör man?
                </button>
              </div>
              <div className="text-[14px] leading-snug" style={{ color: ON_DIM }}>{d.cue}</div>
              {primHelp === k && DRILLS[d.id] && (
                <div className="mt-2">
                  <div className="mx-auto w-full max-w-[10rem]"><ExerciseVisual exercise={d.id} anim={DRILLS[d.id].anim} kind="gym" label={d.name} size="sm" /></div>
                  <ol className="mt-2">{DRILLS[d.id].how.map((t, j) => <li key={j} className="flex gap-3 py-1.5 text-[14px] leading-snug"><span className="num w-4 shrink-0" style={{ color: ON_DIM }}>{j + 1}</span><span>{t}</span></li>)}</ol>
                </div>
              )}
              <div className="mt-2 flex gap-2">
                {Array.from({ length: d.sets }, (_, j) => {
                  const on = !!prim[`${k}:${j}`];
                  return (
                    <button key={j} aria-pressed={on} onClick={() => setPrim((x) => ({ ...x, [`${k}:${j}`]: !on }))}
                      className="num flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl text-[15px] font-semibold"
                      style={on ? { background: ACCENT, color: ON_ACCENT } : { border: '1.5px solid rgb(var(--onpillar) / 0.45)' }}>
                      {on && <Check size={15} aria-hidden="true" />}{d.reps}{d.sides ? ' / sida' : ''}
                    </button>
                  );
                })}
              </div>
            </li>
          ))}
        </ol>
        {measure && (
          <label className="mt-3 flex items-center justify-between gap-3 rounded-2xl px-4 py-3" style={{ border: '1.5px solid rgb(var(--onpillar) / 0.35)' }}>
            <span className="text-[14px] leading-snug">Mät ditt längsta hopp, bästa av tre<span className="block text-[12px]" style={{ color: ON_DIM }}>Valfritt – en gång i månaden visar om du blir mer explosiv.</span></span>
            <span className="flex items-baseline gap-1.5">
              <input value={jump} onChange={(e) => setJump(e.target.value)} inputMode="numeric" aria-label="Längsta hoppet i centimeter"
                className="num h-11 w-20 rounded-xl px-3 text-right text-[18px] font-semibold outline-none" style={{ background: 'rgb(var(--onpillar) / 0.14)', color: ON }} />
              <span className="text-[14px]" style={{ color: ON_DIM }}>cm</span>
            </span>
          </label>
        )}
        <div className="mt-auto pt-5">
          <OnButton onClick={() => primerDone(false)}>Klart – till första övningen</OnButton>
          <button onClick={() => primerDone(true)} className="mt-2 min-h-[44px] w-full text-center text-[14px] underline underline-offset-4" style={{ color: ON_DIM }}>Hoppa över explosivstarten</button>
        </div>
      </div>
    );
  }

  if (phase === 'check') {
    return (
      <div className="fade flex flex-1 flex-col">
        <Dim>{it.name} · set 1 klart</Dim>
        <h1 className="mt-2 font-serif text-title">Hur många reps hade du kvar?</h1>
        <Dim className="mt-2 text-[15px] leading-snug">{it.firstTime ? 'Första gången med övningen – svaret behövs för att resten av seten och nästa pass ska få rätt vikt.' : 'Ärligt svar ger rätt vikt i resten av seten. Målet är 2–3 kvar.'}</Dim>
        <div className="mt-auto grid grid-cols-5 gap-2">
          {[0, 1, 2, 3, 5].map((v) => (
            <button key={v} onClick={() => checked(v)} className="num flex h-[72px] items-center justify-center rounded-2xl text-[22px] font-semibold transition active:scale-[0.97]"
              style={{ border: '1.5px solid rgb(var(--onpillar) / 0.4)' }} aria-label={v >= 5 ? '4 eller fler' : `${v} reps kvar`}>{v >= 5 ? '4+' : v}</button>
          ))}
        </div>
        {!it.firstTime && <button onClick={() => checked(null)} className="mt-3 min-h-[44px] text-[14px] underline underline-offset-4" style={{ color: ON_DIM }}>Hoppa över</button>}
      </div>
    );
  }

  const sheets = (
    <>
      <Sheet open={swapOpen} onClose={() => setSwapOpen(false)} title="Byt övning">
        <div className="pb-4">
          <p className="mb-2 text-[15px] text-ink2">Liknande övningar som tränar {(EX[it.id]?.primary ?? []).map((m) => MUSCLE_NAME[m].toLowerCase()).join(' och ') || 'samma muskler'} och fungerar med utrustningen du har i dag.</p>
          {options.map((o) => (
            <button key={o.id} onClick={() => swapTo(o.id)} className="flex min-h-[60px] w-full items-center justify-between gap-3 border-t border-rule py-3 text-left">
              <span>
                <span className="block text-[17px] font-medium">{o.name}</span>
                <span className="block text-[13px] text-ink2">{[...o.primary, ...o.secondary].map((m) => MUSCLE_NAME[m]).join(', ')}</span>
              </span>
              <ArrowLeftRight size={18} className="shrink-0 text-ink2" aria-hidden="true" />
            </button>
          ))}
          <button onClick={() => { setSwapOpen(false); setMakeOwn('swap'); }} className="mt-2 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-rule text-[15px] font-medium">
            <Plus size={16} aria-hidden="true" /> Finns inte här? Skapa en egen övning
          </button>
        </div>
      </Sheet>

      <Sheet open={listOpen} onClose={() => setListOpen(false)} title="Passets övningar">
        <ol className="pb-4">
          {items.some((_, i) => canDoNow(i)) && <li className="pb-2 text-[14px] text-ink2">Upptagen maskin? Tryck på en övning för att köra den nu – den här kommer direkt efter.{pairs.length > 0 ? ' Ett superset flyttas som par.' : ''}</li>}
          {items.map((x, i) => (
            <li key={i} onClick={() => doNow(i)} role={canDoNow(i) ? 'button' : undefined} className={`flex items-center justify-between gap-3 border-t border-rule py-3 ${i === ex ? 'font-semibold' : ''} ${canDoNow(i) ? 'cursor-pointer' : ''}`}>
              <span className="flex items-center gap-3">
                <span className="num w-5 text-ink2">{i !== ex && (results[i]?.sets.length ?? 0) >= x.sets ? <Check size={16} aria-label="Klar" /> : i + 1}</span>
                <span>
                  <span className="block text-[16px]">{x.name}{i === ex ? ' · nu' : ''}{canDoNow(i) ? <span className="ml-2 text-[13px] font-medium underline underline-offset-4">Kör nu</span> : null}{partnerOf(i) >= 0 ? <span className="ml-2 text-[12px] font-normal text-ink2">superset med {partnerOf(i) + 1}</span> : null}</span>
                  <span className="num block text-[13px] font-normal text-ink2">{x.sets} set × {x.reps[0]}{x.reps[1] !== x.reps[0] ? `–${x.reps[1]}` : ''}{x.unit === 'sek' ? ' s' : ''}{x.kg ? ` · ${fmtNum(x.kg)} ${loadUnit(EX[x.id]).short}` : ''}</span>
                </span>
              </span>
            </li>
          ))}
        </ol>
        {ssPlan.length > 0 && (
          <button onClick={() => { setListOpen(false); setSsOpen(true); }} className="mb-3 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-rule text-[15px] font-medium">
            <Timer size={16} aria-hidden="true" /> Ont om tid? Kör resten som superset
          </button>
        )}
        <button onClick={() => { setListOpen(false); setAddOpen(true); }} className="mb-4 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-rule text-[15px] font-medium">
          <Plus size={16} aria-hidden="true" /> Lägg till en övning i passet
        </button>
      </Sheet>

      <Sheet open={ssOpen} onClose={() => setSsOpen(false)} title="Kör resten som superset">
        <div className="pb-4">
          <p className="text-[15px] leading-snug text-ink2">Två övningar för olika muskler direkt efter varandra, med vilan efter paret. Samma set och vikter – det tar ungefär halva tiden och ger i studier lika bra resultat.</p>
          <ol className="mt-3">
            {ssPlan.map(([a, b]) => (
              <li key={`${a}-${b}`} className="border-t border-rule py-3 text-[16px]">
                <span className="font-medium">{items[a].name}</span> <span className="text-ink2">+</span> <span className="font-medium">{items[b].name}</span>
              </li>
            ))}
            {leftPos.filter((p) => !ssPlan.flat().includes(p)).map((p) => (
              <li key={p} className="border-t border-rule py-3 text-[15px] text-ink2">{items[p].name} – ensam, passar inte ihop med någon av de andra</li>
            ))}
          </ol>
          <p className="num mt-2 text-[15px]">Ungefär {ssTime.after} min i stället för {ssTime.before} min.</p>
          <div className="mt-4"><Primary kind="gym" onClick={startSupersets}>Kör som superset</Primary></div>
        </div>
      </Sheet>

      <Sheet open={addOpen} onClose={() => setAddOpen(false)} title="Lägg till en övning">
        <div className="pb-4">
          <p className="mb-3 text-[15px] text-ink2">Den läggs sist i passet. Vill du köra den direkt: öppna Kommande och tryck Kör nu.</p>
          <TextInput value={query} onChange={setQuery} placeholder="Sök, t.ex. curl eller bröst" ariaLabel="Sök övning" />
          <div className="mt-2 max-h-[40vh] overflow-y-auto">
            {addable.slice(0, 40).map((o) => (
              <button key={o.id} onClick={() => addExercise(o.id)} className="flex min-h-[56px] w-full items-center justify-between gap-3 border-t border-rule py-2 text-left">
                <span>
                  <span className="block text-[16px] font-medium">{o.name}</span>
                  <span className="block text-[13px] text-ink2">{o.primary.map((m) => MUSCLE_NAME[m]).join(', ')}</span>
                </span>
                <Plus size={18} className="shrink-0 text-ink2" aria-hidden="true" />
              </button>
            ))}
            {addable.length === 0 && <p className="py-3 text-[15px] text-ink2">Ingen övning matchar.</p>}
          </div>
          <button onClick={() => { setAddOpen(false); setMakeOwn('add'); }} className="mt-3 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full border border-rule text-[15px] font-medium">
            <Plus size={16} aria-hidden="true" /> Finns inte här? Skapa en egen övning
          </button>
        </div>
      </Sheet>

      <Sheet open={makeOwn !== null} onClose={() => setMakeOwn(null)} title="Egen övning">
        <div className="max-h-[70vh] overflow-y-auto">
          {makeOwn && <CustomForm inline onSave={saveOwn} preset={makeOwn === 'swap' && EX[it.id] ? { group: EX[it.id].group, muscles: EX[it.id].primary, needs: EX[it.id].needs } : undefined} />}
        </div>
      </Sheet>

      <Sheet open={help} onClose={() => setHelp(false)} title={it.name}>
        <div className="pb-4">
          <ExerciseVisual exercise={it.id} anim={HOWTO[it.id]?.anim} kind="gym" label={it.name} />
          <ol className="mt-4">
            {HOWTO[it.id]?.how.map((t, i) => (
              <li key={i} className="flex gap-4 border-t border-rule py-3 text-[16px] leading-snug"><span className="num w-4 shrink-0 text-ink2">{i + 1}</span><span>{t}</span></li>
            ))}
          </ol>
          {FORM[it.id] && (
            <>
              <h3 className="mt-5 text-[13px] font-semibold uppercase tracking-[0.1em] text-ink2">Tänk på för perfekt form</h3>
              <ul className="mt-1">
                {FORM[it.id].map((t, i) => <li key={i} className="border-t border-rule py-3 text-[15px] leading-snug">{t}</li>)}
              </ul>
            </>
          )}
          <TechniqueVideos exercise={it.id} name={it.name} />
        </div>
      </Sheet>
    </>
  );

  const mw = phase === 'extra' && ctx ? muscleWeek(ctx, results) : null;
  const sugg = phase === 'extra' && ctx ? extraExercises(ctx, results, 20, focus, true) : { items: [], why: [] };
  if (phase === 'extra' && mw) {
    return (
      <div className="fade flex flex-1 flex-col">
        <Dim>Passet är klart</Dim>
        {noExtra ? (
          <>
            <h1 className="mt-2 font-serif text-title">Inget som släpar</h1>
            <Dim className="mt-2 text-[15px] leading-snug">Musklerna du inte tränat i dag ligger redan på veckans mål, eller är inte återhämtade än. Gå hem nöjd – vilan bygger också.</Dim>
            <div className="mt-auto"><OnButton onClick={() => extend(null)}>Avsluta passet</OnButton></div>
          </>
        ) : (
          <>
            <h1 className="mt-2 font-serif text-title">Har du extra tid?</h1>
            <Dim className="mt-2 text-[15px] leading-snug">{focus ? `Fokus: ${MUSCLE_NAME[focus].toLowerCase()}.` : 'Förslaget tar det som ligger mest efter veckans mål.'} Aldrig något du redan tränat i dag.</Dim>
            {sugg.items.length > 0 && (
              <button onClick={() => extend(10, sugg.items.length === 2)} className="mt-4 rounded-2xl px-5 py-4 text-left transition active:scale-[0.98]" style={{ background: 'rgb(var(--onpillar) / 0.14)', border: '1.5px solid rgb(var(--onpillar) / 0.4)' }}>
                <span className="block text-[13px] font-semibold uppercase tracking-[0.1em]" style={{ color: ON_DIM }}>Förslag · cirka 10 min</span>
                <span className="mt-1 block text-[20px] font-semibold leading-snug">{sugg.items.map((x) => x.name).join(' + ')}</span>
                <span className="mt-1 block text-[14px] leading-snug" style={{ color: ON_DIM }}>{sugg.items.length === 2 ? 'Superset – varannan set, vila efter paret. ' : ''}{sugg.why[0]}</span>
              </button>
            )}
            <div className="mt-3 grid grid-cols-2 gap-3">
              {([[10, 'En övning', 'cirka 10 min'], [20, 'Två övningar', 'cirka 20 min']] as const).map(([m, t, h]) => (
                <button key={m} onClick={() => extend(m)} className="rounded-2xl px-4 py-3 text-left transition active:scale-[0.98]" style={{ border: '1.5px solid rgb(var(--onpillar) / 0.4)' }}>
                  <span className="block text-[17px] font-semibold">{t}</span>
                  <span className="text-[13px]" style={{ color: ON_DIM }}>{h}</span>
                </button>
              ))}
            </div>
            <h2 className="mt-6 text-[13px] font-semibold uppercase tracking-[0.1em]" style={{ color: ON_DIM }}>Hellre något annat? Välj fokus</h2>
            <Dim className="mt-1 text-[13px] leading-snug">Ringen visar veckans set mot målet. Förslaget ovan byts till ett superset med den motsatta muskeln.</Dim>
            <div className="mt-3 grid grid-cols-4 gap-x-2 gap-y-4">
              {mw.muscles.map(({ m, done, goal, off }) => (
                <button key={m} disabled={!!off} onClick={() => setFocus(focus === m ? undefined : m)} aria-pressed={focus === m}
                  className="flex flex-col items-center gap-1 disabled:opacity-40" aria-label={`${MUSCLE_NAME[m]}: ${Math.round(done)} av ${goal} set${off ? `, ${off === 'i dag' ? 'tränad i dag' : 'fortfarande trött'}` : ''}`}>
                  <span className="rounded-full p-0.5" style={focus === m ? { boxShadow: '0 0 0 2px rgb(var(--onpillar))' } : undefined}>
                    <Ring progress={Math.min(1, done / goal)} size={56}>
                      <span className="num text-[13px] font-semibold">{Math.round(done)}</span>
                    </Ring>
                  </span>
                  <span className="text-center text-[12px] leading-tight">{MUSCLE_NAME[m]}</span>
                  {off && <span className="text-[11px] leading-none" style={{ color: ON_DIM }}>{off === 'i dag' ? 'i dag' : 'trött'}</span>}
                </button>
              ))}
            </div>
            <div className="mt-6 pb-2">
              <OnButton onClick={() => extend(null)}>Nej, avsluta passet</OnButton>
            </div>
          </>
        )}
      </div>
    );
  }

  if (phase === 'rest') {
    const next = items[ex];
    return (
      <div className="fade flex flex-1 flex-col items-center">
        <Dim>Vila</Dim>
        <div className="mt-6">
          <Ring progress={rest.total ? rest.left / rest.total : 0} size={248}>
            <div className="num text-[76px] font-semibold leading-none tracking-tight">{fmtClock(rest.left)}</div>
          </Ring>
        </div>
        {adjusted && <div className="mt-4 rounded-2xl px-4 py-2 text-center text-[14px] font-semibold" style={{ background: 'rgb(var(--onpillar) / 0.12)' }}>{adjusted}</div>}
        <Dim className="mt-4 max-w-[30ch] text-center text-[13px] leading-snug">
          {next.restSec >= 180 ? 'Tung basövning: 3–5 minuter låter dig orka lika mycket nästa set – det ger mer muskler och styrka än kort vila.' : next.restSec >= 60 ? '1–2 minuter räcker för den här övningen.' : ''}
        </Dim>
        <div className="mt-8 text-center">
          <Dim className="text-[14px]">Sedan</Dim>
          <div className="mt-1 font-serif text-[28px] leading-tight">{next.name}</div>
          <Dim className="num">Set {set + 1} av {next.sets}{next.bodyweight ? '' : ` · ${fmtNum(kg)} ${loadUnit(EX[next.id]).short}`} × {reps}{next.unit === 'sek' ? ' s' : ''}</Dim>
        </div>
        {set === 0 && (next.last || next.aim) && (
          <div className="num mt-3 grid w-full grid-cols-2 gap-3 rounded-2xl px-4 py-3 text-[14px]" style={{ background: 'rgb(var(--onpillar) / 0.12)' }}>
            <div><div style={{ color: ON_DIM }}>Förra gången</div><div className="font-semibold">{next.last?.replace(/^[^·]*· /, '') ?? '–'}</div></div>
            <div><div style={{ color: ON_DIM }}>Sikta på i dag</div><div className="font-semibold">{next.aim ?? '–'}</div></div>
          </div>
        )}
        <div className="mt-3 flex flex-wrap justify-center gap-x-5">
          {(HOWTO[next.id] || FORM[next.id]) && (
            <button onClick={() => setHelp(true)} className="flex min-h-[44px] items-center gap-1.5 text-[15px] font-medium underline underline-offset-4" style={{ color: ON_DIM }}>
              <Info size={16} aria-hidden="true" /> Hur gör man?
            </button>
          )}
          <button onClick={() => setListOpen(true)} className="flex min-h-[44px] items-center gap-1.5 text-[15px] font-medium underline underline-offset-4" style={{ color: ON_DIM }}>
            <ListOrdered size={16} aria-hidden="true" /> Kommande
          </button>
        </div>
        {sheets}
        <div className="mt-auto grid w-full grid-cols-3 gap-3">
          <OnButton ghost onClick={() => rest.add(-Math.min(30, Math.max(0, Math.ceil(rest.left) - 1)))}>−30 s</OnButton>
          <OnButton ghost onClick={() => rest.add(30)}>+30 s</OnButton>
          <OnButton onClick={() => { rest.stop(); setPhase('work'); }}>Kör</OnButton>
        </div>
      </div>
    );
  }

  // Krav 7: reps left as a number (0–4+) for exercises counted in reps; timed holds and the hip rehab keep easy/moderate/hard.
  const rirAsk = it.unit !== 'sek' && EX[it.id]?.group !== 'Höftrehab';
  if (phase === 'feel') {
    return (
      <div className="fade flex flex-1 flex-col">
        <Dim>{it.name}</Dim>
        <h1 className="mt-2 font-serif text-title">{rirAsk ? 'Hur många reps hade du kvar i sista setet?' : 'Hur kändes sista setet?'}</h1>
        {rirAsk && <Dim className="mt-2 text-[15px] leading-snug">0 = inget kvar. Svaret styr hur mycket vikten ökar nästa gång.</Dim>}
        {rirAsk ? (
          <div className="mt-auto grid grid-cols-5 gap-2">
            {[0, 1, 2, 3, 4].map((v) => (
              <button key={v} onClick={() => feel(v === 0 ? 3 : v >= 4 ? 1 : 2, v)} className="num flex h-[72px] items-center justify-center rounded-2xl text-[22px] font-semibold transition active:scale-[0.97]"
                style={{ border: '1.5px solid rgb(var(--onpillar) / 0.4)' }} aria-label={v >= 4 ? '4 eller fler reps kvar' : `${v} reps kvar`}>{v >= 4 ? '4+' : v}</button>
            ))}
          </div>
        ) : <div className="mt-auto flex flex-col gap-3">
          {((it.unit === 'sek'
            ? [[1, 'Lätt', 'Kunde hållit klart längre'], [2, 'Lagom', 'Lite till hade gått'], [3, 'Tungt', 'Höll precis eller släppte']]
            : [[1, 'Lätt', 'Fyra reps eller fler kvar'], [2, 'Lagom', 'Ett till tre kvar'], [3, 'Tungt', 'Inget kvar']]) as [Feel, string, string][]).map(([v, t, h]) => (
            <button key={v} onClick={() => feel(v)} className="flex h-[72px] items-center justify-between rounded-2xl px-6 text-left transition active:scale-[0.98]"
              style={{ border: '1.5px solid rgb(var(--onpillar) / 0.4)' }}>
              <span className="text-[20px] font-semibold">{t}</span>
              <span className="text-[14px]" style={{ color: ON_DIM }}>{h}</span>
            </button>
          ))}
        </div>}
      </div>
    );
  }

  return (
    <div key={`${ex}-${set}`} className="fade flex flex-1 flex-col">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1">
          {prevOpen >= 0 && set === 0 && (
            <button onClick={back} aria-label={`Tillbaka till ${items[prevOpen].name}`} className="-ml-2 flex min-h-[44px] items-center pr-1 text-[14px] underline underline-offset-4" style={{ color: ON_DIM }}>
              <ChevronLeft size={18} aria-hidden="true" />Föregående
            </button>
          )}
          <Dim className="num">Övning {ex + 1} av {items.length}</Dim>
        </span>
        <button onClick={skip} className="min-h-[44px] text-right text-[14px] underline underline-offset-4" style={{ color: ON_DIM }}>
          {set > 0 ? <>Hoppa över resten<span className="block text-[12px] no-underline">{set} set sparas</span></> : 'Hoppa över övningen'}
        </button>
      </div>
      <h1 className="mt-1 font-serif text-title">{it.name}</h1>
      {(HOWTO[it.id] || FORM[it.id]) && (
        <button onClick={() => setHelp(true)} className="mt-1 flex min-h-[40px] items-center gap-1.5 text-[15px] font-medium underline underline-offset-4" style={{ color: ON_DIM }}>
          <Info size={16} aria-hidden="true" /> Hur gör man?
        </button>
      )}
      <div className="-mx-1 mt-1 flex flex-wrap gap-x-4">
        {set === 0 && options.length > 0 && (
          <button onClick={() => setSwapOpen(true)} className="flex min-h-[40px] items-center gap-1.5 px-1 text-[15px] font-medium underline underline-offset-4" style={{ color: ON_DIM }}>
            <ArrowLeftRight size={16} aria-hidden="true" /> Byt övning
          </button>
        )}
        {set === 0 && nextUnit >= 0 && (
          <button onClick={() => doNow(nextUnit)} className="flex min-h-[40px] items-center gap-1.5 px-1 text-[15px] font-medium underline underline-offset-4" style={{ color: ON_DIM }}>
            <ArrowUpDown size={16} aria-hidden="true" /> Upptaget? Ta nästa först
          </button>
        )}
        <button onClick={() => setListOpen(true)} className="flex min-h-[40px] items-center gap-1.5 px-1 text-[15px] font-medium underline underline-offset-4" style={{ color: ON_DIM }}>
          <ListOrdered size={16} aria-hidden="true" /> Kommande ({items.filter((_, i) => i !== ex && isOpen(i, results)).length})
        </button>
        {ssPlan.length > 0 && (
          <button onClick={() => setSsOpen(true)} className="flex min-h-[40px] items-center gap-1.5 px-1 text-[15px] font-medium underline underline-offset-4" style={{ color: ON_DIM }}>
            <Timer size={16} aria-hidden="true" /> Ont om tid?
          </button>
        )}
      </div>
      {(flash || partnerOf(ex) >= 0) && (
        <div className="mt-2 rounded-2xl px-4 py-2 text-[14px] leading-snug" style={{ background: 'rgb(var(--onpillar) / 0.12)' }}>
          {flash ?? `Superset med ${items[partnerOf(ex)].name} – varannan set, vila efter paret.`}
        </div>
      )}
      {set === 0 && it.warmup && it.warmup.length > 0 && !warm[`${ex}:done`] && (
        <div className="mt-3 rounded-2xl px-4 py-3" style={{ background: 'rgb(var(--onpillar) / 0.12)' }}>
          <div className="flex items-baseline justify-between">
            <span className="text-[15px] font-semibold">Uppvärmning först</span>
            <span className="text-[12px]" style={{ color: ON_DIM }}>~1 min vila mellan</span>
          </div>
          <div className="mt-0.5 text-[13px] leading-snug" style={{ color: ON_DIM }}>Lyft varje uppvärmningsset så snabbt du kan – kontrollerat ner, explosivt upp. Det tränar snabbheten utan extra tid.</div>
          <div className="mt-2 flex gap-2">
            {it.warmup.map((w, k) => {
              const on = !!warm[`${ex}:${k}`];
              return (
                <button key={k} aria-pressed={on} onClick={() => setWarm((x) => {
                  const next = { ...x, [`${ex}:${k}`]: !on };
                  if (it.warmup!.every((_, j) => next[`${ex}:${j}`])) next[`${ex}:done`] = true;
                  return next;
                })}
                  className="num flex h-12 flex-1 items-center justify-center gap-1.5 rounded-xl text-[15px] font-semibold"
                  style={on ? { background: ACCENT, color: ON_ACCENT } : { border: '1.5px solid rgb(var(--onpillar) / 0.45)' }}>
                  {on && <Check size={15} aria-hidden="true" />}{fmtNum(w.kg)} × {w.reps}
                </button>
              );
            })}
          </div>
          <button onClick={() => setWarm((x) => ({ ...x, [`${ex}:done`]: true }))} className="mt-2 min-h-[36px] text-[13px] underline underline-offset-4" style={{ color: ON_DIM }}>Hoppa över uppvärmningen</button>
        </div>
      )}
      {(it.last || it.aim) && (
        <div className="num mt-2 grid grid-cols-2 gap-3 rounded-2xl px-4 py-3 text-[14px]" style={{ background: 'rgb(var(--onpillar) / 0.12)' }}>
          <div><div style={{ color: ON_DIM }}>Förra gången</div><div className="font-semibold">{it.last?.replace(/^[^·]*· /, '') ?? '–'}</div></div>
          <div><div style={{ color: ON_DIM }}>Sikta på i dag</div><div className="font-semibold">{it.aim ?? '–'}</div></div>
          {it.load && <div className="col-span-2 text-[12px] leading-snug" style={{ color: ON_DIM }}>Ny startvikt: {it.load}</div>}
        </div>
      )}
      {it.plateau && (
        <details className="mt-2 rounded-2xl px-4 py-2 text-[13px] leading-snug" style={{ border: '1.5px solid rgb(var(--onpillar) / 0.35)' }}>
          <summary className="cursor-pointer py-1 text-[14px] font-semibold">Platå – så bryter du den</summary>
          <p className="pb-1">{it.plateau.replace(/^Platå: /, '')}</p>
        </details>
      )}
      <Dim className="mt-2">{it.cue}</Dim>
      {it.note && <div className="mt-3 rounded-2xl px-4 py-3 text-[14px] leading-snug" style={{ background: 'rgb(var(--onpillar) / 0.12)' }}>{it.note}</div>}

      <div className="mt-6 flex gap-2" aria-label={`Set ${set + 1} av ${it.sets}`}>
        {Array.from({ length: it.sets }, (_, i) => (
          <div key={i} className="h-1.5 flex-1 rounded-full" style={{ background: i <= set ? ACCENT : ON_LINE, opacity: i < set ? 0.55 : 1 }} />
        ))}
      </div>

      <div className="flex flex-1 flex-col justify-center gap-6 py-6">
        {!it.bodyweight && (
          <>
            <Adjust label={loadUnit(EX[it.id]).label} value={kg} onChange={setKg} step={it.step} fine hint={it.kg === null ? `Välj en vikt du klarar ungefär ${it.reps[0] + 2} gånger (${loadUnit(EX[it.id]).label})` : undefined} />
            <div className="h-px" style={{ background: 'rgb(var(--onpillar) / 0.2)' }} />
          </>
        )}
        <Adjust label={it.unit === 'sek' ? `sekunder · mål ${it.reps[0]}${it.reps[1] !== it.reps[0] ? `–${it.reps[1]}` : ''}` : rirAsk ? `reps · intervall ${it.reps[0]}–${it.reps[1]}` : `reps · mål ${it.reps[0]}–${it.reps[1]}`} value={reps} onChange={setReps} step={it.unit === 'sek' ? 5 : 1}
          hint={rirAsk ? `Minst ${it.targets?.[set] ?? it.target ?? it.reps[0]} reps – fortsätt tills du har 1–2 kvar.` : undefined} />
      </div>

      <OnButton onClick={done}>Set {set + 1} klart</OnButton>

      {sheets}
    </div>
  );
}

const FINE = [-1, -0.5, 0.5, 1];
/** fine: for the weight – small buttons under it, and a tap on the number to type it exactly. */
function Adjust({ label, value, onChange, step, hint, fine }: { label: string; value: number; onChange: (v: number) => void; step: number; hint?: string; fine?: boolean }) {
  const [text, setText] = useState<string | null>(null);
  const by = (d: number) => onChange(Math.max(0, Math.round((value + d) * 100) / 100));
  // Counts as it is typed, so "Set klart" straight from the keyboard never uses the old weight.
  const type = (t: string) => {
    setText(t);
    const v = parseNum(t);
    if (v !== undefined && v >= 0 && v <= 999) onChange(Math.round(v * 100) / 100);
  };
  const size = fmtNum(value).length > 4 ? 'text-[64px]' : 'text-[88px]';
  return (
    <div>
      <div className="flex items-center justify-between">
        <RoundButton label={`Minska ${label}`} onClick={() => { setText(null); by(-step); }}><Minus size={22} /></RoundButton>
        {text !== null ? (
          <input autoFocus value={text} inputMode="decimal" enterKeyHint="done" aria-label={`${label}, skriv exakt`} onChange={(e) => type(e.target.value)} onFocus={(e) => e.target.select()}
            onBlur={() => setText(null)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            className="num h-[88px] w-[180px] rounded-2xl text-center text-[56px] font-semibold leading-none tracking-tight outline-none" style={{ color: ON, background: 'rgb(var(--onpillar) / 0.12)' }} />
        ) : fine ? (
          <button onClick={() => setText(fmtNum(value))} aria-label={`${fmtNum(value)} ${label}, tryck för att skriva exakt`} className={`num flex h-[88px] items-center text-center font-semibold leading-none tracking-tight ${size}`} style={{ color: ON }}>{fmtNum(value)}</button>
        ) : (
          <div className="num text-center text-[88px] font-semibold leading-none tracking-tight" style={{ color: ON }} aria-live="polite">{fmtNum(value)}</div>
        )}
        <RoundButton label={`Öka ${label}`} onClick={() => { setText(null); by(step); }}><Plus size={22} /></RoundButton>
      </div>
      <div className="mt-1 text-center text-[14px]" style={{ color: ON_DIM }}>{hint ?? label}</div>
      {fine && (
        <div className="mt-2 flex justify-center gap-2" role="group" aria-label="Finjustera vikten">
          {FINE.map((d) => (
            <button key={d} onClick={() => { setText(null); by(d); }} aria-label={`${d < 0 ? 'Minska' : 'Öka'} vikten med ${fmtNum(Math.abs(d))} kg`}
              className="num h-10 min-w-[56px] rounded-full px-3 text-[14px] font-medium transition active:scale-95" style={{ border: `1px solid ${ON_LINE}`, color: ON_DIM }}>{d < 0 ? '−' : '+'}{fmtNum(Math.abs(d))}</button>
          ))}
        </div>
      )}
    </div>
  );
}
