import { FORM } from './form';
import { Dumbbell } from 'lucide-react';
import { createElement } from 'react';
import type { LibraryItem, Metric } from '../../core/types';
import { QuickLog } from '../../shared/ui/fields';
import { fmt1, gymDaysOf, isMinWeek, logsOf, thisWeek, weeklySeries } from '../common';
import type { LogFormProps, ModuleCtx, TrainingModule } from '../types';
import { EX, EXERCISES, GROUPS, MUSCLES, MUSCLE_NAME, type Exercise, type Need } from './exercises';
import { PROGRAMS, PROGRAM_BY_ID } from './programs';
import { abcMode, bodyPartFatigue, build, gymRestUntil, muscleList, muscleTargets, nextTemplate, programOf, weekVolume } from './planner';
import { HOWTO } from './howto';
import { GymDiary, GymProgramExtra, GymSplitNotice } from './diary';
import { DeloadCard, DietCard } from './checkin';
import { jumpSeries, keyLifts, maxTrend, weightPerMonth } from './body';
import { DRILLS, type Drill } from './primer';

function GymNotice() {
  return createElement('div', null, createElement(GymSplitNotice), createElement(DeloadCard), createElement(DietCard));
}
import { coreSession, nextAbWorkout } from './core';
import { AB_WORKOUTS, abSession } from './abs';
import { GymOrCircuit } from './GymOrCircuit';
import { hipAdjust } from './hip';
import { GymLibraryActions, isCustom } from './custom';
import { Link } from 'react-router-dom';
import { ExerciseProgress, GymExerciseList, gymRecords } from './progress';
import { ExerciseSettings } from './exerciseSettings';

const NEED_NAME: Record<Need, string> = {
  barbell: 'Skivstång', machine: 'Maskin', cable: 'Kabel', dumbbell: 'Hantlar', bench: 'Bänk',
  pullup_bar: 'Chinsstång', dip_bars: 'Dipsställning', band: 'Gummiband',
};

function libraryItem(e: Exercise): LibraryItem {
  const link = (id?: string) => (id && EX[id] ? EX[id].name : undefined);
  const extra: LibraryItem['extra'] = [
    { label: 'Muskler', value: [...e.primary, ...e.secondary].map((m) => MUSCLE_NAME[m]).join(', ') },
    { label: 'Reps', value: `${e.reps[0]}–${e.reps[1]}${e.unit === 'sek' ? ' s' : ''} · vila ${String(Math.round(e.rest / 30) / 2).replace('.', ',')} min` },
  ];
  if (e.easier) extra.push({ label: 'Lättare', value: link(e.easier)!, to: e.easier });
  if (e.harder) extra.push({ label: 'Svårare', value: link(e.harder)!, to: e.harder });
  if (e.alt?.length) extra.push({ label: 'Ersätts av', value: e.alt.map(link).filter(Boolean).join(', ') });
  if (e.why) extra.push({ label: 'Varför', value: e.why });
  return {
    id: e.id, name: e.name, group: e.group, tips: e.tips, extra, anim: HOWTO[e.id]?.anim, how: HOWTO[e.id]?.how, form: FORM[e.id],
    meta: `${e.needs.length ? e.needs.map((n) => NEED_NAME[n]).join(' + ') : 'Kroppsvikt'} · ${e.primary.map((m) => MUSCLE_NAME[m].toLowerCase()).join(', ')}`,
  };
}

/** The explosive start's drills in the library, a group of their own. */
function drillItem(d: Drill): LibraryItem {
  return {
    id: d.id, name: d.name, group: 'Explosivt', tips: d.tips, anim: d.anim, how: d.how, meta: 'Kroppsvikt · explosivstart',
    extra: [{ label: 'Dos', value: 'Få reps med full kraft och full vila – aldrig till trötthet.' }, { label: 'Varför', value: d.why }],
  };
}

function nextSession(ctx: ModuleCtx) {
  if (programOf(ctx.profile).id === 'hip_rehab') return hipAdjust(ctx, build(ctx, nextTemplate(ctx, programOf(ctx.profile)).tpl, { reasons: [''] }));
  const program = programOf(ctx.profile);
  const { tpl } = nextTemplate(ctx, program);
  const done = thisWeek(ctx, 'gym').length;
  const target = gymDaysOf(ctx.profile);
  return build(ctx, tpl, {
    reasons: [done < target ? `Pass ${done + 1} av ${target} den här veckan i ${program.name}.` : `Veckans ${target} pass är gjorda – det här är extra i ${program.name}.`],
  });
}



function LogForm({ onSave }: LogFormProps) {
  return createElement(QuickLog, {
    types: [{ value: 'strength', label: 'Styrka' }, { value: 'bodyweight', label: 'Kroppsvikt' }, { value: 'circuit', label: 'Cirkel' }, { value: 'other', label: 'Annat' }],
    onSave: (v) => onSave({ type: v.type, title: v.title, minutes: v.minutes, feel: v.feel }),
  });
}

function GymLibraryExtra({ id }: { id: string }) {
  return createElement('div', null,
    isCustom(id) ? createElement(Link, { to: `/gym/egen-ovning/${id}`, className: 'mt-6 flex min-h-[48px] items-center justify-center rounded-full border border-rule text-[15px] font-medium' }, 'Ändra din övning') : null,
    createElement(ExerciseProgress, { id }),
    createElement(ExerciseSettings, { id }));
}

export const gym: TrainingModule = {
  id: 'gym', slug: 'gym', name: 'Gym', noun: 'gympass', icon: Dumbbell,

  nextSession,
  candidates(ctx) {
    const next = nextSession(ctx);
    const short = build(ctx, PROGRAM_BY_ID.minimal.sessions[0], { minutes: 25, reasons: ['Kort om tid? Få set nära failure räcker långt.'] });
    return [next, { ...short, id: 'gym:short', title: 'Kort helkropp' }];
  },
  quickStarts: (ctx) => [
    { id: 'short', label: 'Kort pass', hint: '25 min · få set nära failure', session: { ...build(ctx, PROGRAM_BY_ID.minimal.sessions[0], { minutes: 25 }), id: 'gym:short', title: 'Kort helkropp' } },
    { id: 'travel', label: 'Dagens pass utan utrustning', hint: 'Samma pass i kroppsvikt – räknas i programmet', session: (() => {
      const t = { ...ctx, checkin: { ...ctx.checkin, place: 'travel' as const } };
      return build(t, nextTemplate(t, programOf(ctx.profile)).tpl, { reasons: ['Dagens programpass med kroppsviktsövningar, för resor eller när gymmet inte passar.'] });
    })() },
    { id: 'bw', label: 'Kort hemmapass', hint: '20 min · 40 s arbete, 20 s vila', session: build({ ...ctx, checkin: { ...ctx.checkin, place: 'travel' } }, PROGRAM_BY_ID.home20.sessions[0]) },
    { id: 'core', label: 'Bålpass', hint: '6–10 min · mage och rygg', session: coreSession(ctx) },
    { id: 'abs', label: 'Bålpass – följ med', hint: `${nextAbWorkout(ctx).minutes} min · på tid, utan redskap`, session: abSession(nextAbWorkout(ctx)) },
    { id: 'abs20', label: 'Hela magen', hint: '20 min · 20 övningar, 45 s arbete och 15 s vila', session: abSession(AB_WORKOUTS[3]) },
    { id: 'log', label: 'Logga i efterhand', hint: 'Ett pass du redan har gjort', to: '/gym/logga' },
  ],
  weekly: (ctx) => ({ done: thisWeek(ctx, 'gym').length, target: isMinWeek(ctx.profile, ctx.now) ? Math.min(2, gymDaysOf(ctx.profile)) : gymDaysOf(ctx.profile), unit: 'pass' }),
  restUntil(ctx) {
    const r = gymRestUntil(ctx);
    return r && { until: r.until, title: r.title, why: `${muscleList(r.muscles)[0].toUpperCase()}${muscleList(r.muscles).slice(1)} är fortfarande trötta efter senaste gympasset` };
  },

  programs: PROGRAMS,
  program(ctx) {
    const program = programOf(ctx.profile);
    const started = new Date(ctx.profile.enrollments.gym?.startedAt ?? ctx.now);
    const week = Math.min(program.weeks, Math.max(1, Math.floor((ctx.now.getTime() - started.getTime()) / (7 * 864e5)) + 1));
    const done = thisWeek(ctx, 'gym').length;
    const { index } = nextTemplate(ctx, program);
    const first = index - Math.min(done, index);
    return {
      program, week, label: `Vecka ${week} av ${program.weeks}`,
      thisWeek: Array.from({ length: gymDaysOf(ctx.profile) }, (_, i) => {
        // A/B/C (krav 3): the letters in order – what you did this week, then what comes.
        if (abcMode(ctx.profile)) {
          const mine = thisWeek(ctx, 'gym').filter((l) => l.type.startsWith('abc_')).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
          const next = nextTemplate(ctx, program).tpl.type.slice(4);
          const L = ['A', 'B', 'C'];
          const title = i < mine.length ? `Pass ${mine[i].type.slice(4)}` : `${i === done ? 'Nästa: ' : ''}Pass ${L[(L.indexOf(next) + i - done + 3) % 3]}`;
          return { title, done: i < done };
        }
        return { title: program.id === 'rolling' ? (i === done ? `Nästa: ${nextTemplate(ctx, program).tpl.title}` : `Pass ${i + 1}`) : program.sessions[(first + i) % program.sessions.length].title, done: i < done };
      }),
      milestones: Array.from({ length: program.weeks }, (_, i) => ({ label: `V${i + 1}`, done: i + 1 < week })),
    };
  },

  metrics(ctx): Metric[] {
    const logs = logsOf(ctx, 'gym');
    const program = programOf(ctx.profile);
    // Krav 9: estimated max for every key compound lift (your core list's, else the last six weeks'), as the
    // median of three sessions – the trend, not one day's form. The programme's main lifts when there is no history.
    const ids = keyLifts(ctx);
    const fallback = [...new Set(program.sessions.flatMap((s) => s.slots.map((x) => x.ex)))].filter((id) => EX[id]?.compound && EX[id].step > 0);
    const mains = (ids.length ? ids : fallback).map((id) => ({ id, s: maxTrend(ctx, id) })).filter((x) => x.s.length).slice(0, 10);
    const lifts: Metric[] = mains.map(({ id, s }) => ({
      id, label: `${EX[id].name}, beräknat max`, value: fmt1(s[s.length - 1]), unit: 'kg', series: s,
      change: s.length > 1 && Math.abs(s[s.length - 1] - s[0]) >= 0.5 ? `${s[s.length - 1] >= s[0] ? '+' : ''}${fmt1(s[s.length - 1] - s[0])} kg sedan start` : undefined,
    }));
    const wpm = weightPerMonth(ctx.tests, ctx.now);
    const body: Metric[] = wpm === null ? [] : [{ id: 'weight_trend', label: 'Vikt, förändring per månad (7-dagarsmedel)', value: `${wpm >= 0 ? '+' : ''}${fmt1(wpm)}`, unit: '%',
      change: ctx.profile.goals.gym === 'muscle' ? 'För att bygga muskler: +0,5–1 % i månaden' : undefined }];
    // The explosive start's test: the standing broad jump, best of three, about once a month.
    const jumps = jumpSeries(ctx.tests);
    const jd = jumps.length > 1 ? jumps[jumps.length - 1].value - jumps[0].value : 0;
    const jump: Metric[] = jumps.length ? [{ id: 'broad_jump', label: 'Längdhopp jämfota', value: String(jumps[jumps.length - 1].value), unit: 'cm', series: jumps.slice(-12).map((t) => t.value),
      change: jumps.length > 1 ? `${jd >= 0 ? '+' : ''}${jd} cm sedan första` : undefined }] : [];
    const T = muscleTargets(ctx);
    const v = weekVolume(ctx);
    const withT = MUSCLES.filter((m) => T.per[m]);
    const atGoal = withT.filter((m) => v[m] >= T.per[m]!.min).length;
    const sets = weeklySeries(logs, ctx.now, 6, (l) => (l.data?.kind === 'strength' ? l.data.exercises.reduce((a, e) => a + e.sets.length, 0) : 0));
    return [
      ...lifts,
      ...body,
      ...jump,
      { id: 'volume', label: 'Muskler i målet, senaste 7 dagarna', value: `${atGoal}`, unit: `av ${withT.length}`,
        bars: withT.map((m) => ({ label: MUSCLE_NAME[m], value: Math.round(v[m] * 2) / 2, target: T.per[m]!.goal })) },
      { id: 'sets', label: 'Set per vecka', value: String(sets[sets.length - 1]), series: sets },
    ];
  },

  // A getter: your own exercises are added to EXERCISES at runtime.
  get library() { return { title: 'Övningar', groups: [...GROUPS, 'Explosivt'], items: [...EXERCISES.map(libraryItem), ...Object.values(DRILLS).map(drillItem)] }; },
  describe: (l) => (l.data?.kind === 'strength' ? `${l.data.exercises.length} övningar · ${l.data.exercises.reduce((a, e) => a + e.sets.length, 0)} set` : `${l.minutes} min`),
  fatigue: bodyPartFatigue,
  load(l) {
    if (l.type.startsWith('core')) return { upper: 0.1 }; // short core session: not a hard day
    if (/^hip[1-3]_/.test(l.type)) return { legs: 0.3 }; // early hip rehab: gentle, not a hard day
    if (l.data?.kind === 'circuit') return {}; // follow-along abs: light, quick recovery
    if (l.data?.kind !== 'strength') return { hard: true };
    const m = l.data.exercises.flatMap((e) => EX[e.id]?.primary ?? []);
    return { legs: m.some((x) => ['quads', 'hamstrings', 'glutes'].includes(x)) ? 0.8 : 0.1, upper: m.some((x) => ['chest', 'lats', 'upper_back'].includes(x)) ? 0.8 : 0.1, hard: true };
  },

  Player: GymOrCircuit,
  LogForm,
  ProgressExtra: GymExerciseList,
  LibraryExtra: GymLibraryExtra,
  LibraryActions: GymLibraryActions,
  Diary: { label: 'Dagbok', Component: GymDiary },
  ProgramExtra: GymProgramExtra,
  Notice: GymNotice,
  records: gymRecords,
};
