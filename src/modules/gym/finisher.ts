// Magpass: the last question of every session, after hängövningar. Cable crunches (with weight) and leg
// raises, run in the gym player and saved as a session of its own – so the weight is followed from time to
// time and the sets count for the abs, but it never counts as a gym session of the week (type core_…).
import { isSameDay } from '../../core/format';
import type { PlannedSession, Profile, SessionLog, StrengthItem } from '../../core/types';
import type { ModuleCtx } from '../types';
import { canDo, equipmentAt } from './equipment';
import { EX } from './exercises';
import { muscleTargets, swapItem, weekVolume } from './planner';

export const FINISHER = 'core_finish';

const trainsAbs = (l: SessionLog) => l.data?.kind === 'circuit' || (l.data?.kind === 'strength' && l.data.exercises.some((e) => e.sets.length > 0 && EX[e.id]?.primary.includes('abs')));

/** Asked after every session, but not in the hip programme, after a core session or twice the same day. */
export function askAbs(profile: Profile, logs: SessionLog[], now: Date, session: { module: string; type: string }, rehab: boolean): boolean {
  if (profile.absAsk === false || rehab || session.module === 'rest' || /^(hip|core)/.test(session.type)) return false;
  return !logs.some((l) => l.type === FINISHER && isSameDay(l.startedAt, now));
}

/** Crunches in the cable and leg raises – three sets each, two when the week's target is already met. Without a cable, the first replacement today's equipment allows. */
export function absPlan(ctx: ModuleCtx, done?: SessionLog['data']): PlannedSession {
  const s = absStatus(ctx, done);
  const sets = s.sets >= s.goal ? 2 : 3;
  const place = ctx.checkin.place;
  const eq = equipmentAt(ctx.profile, place);
  const crunch = ['cable_crunch', ...(EX.cable_crunch.alt ?? [])].find((id) => canDo(EX[id], eq)) ?? 'hollow';
  const items = [crunch, 'lying_leg_raise'].map((id) => swapItem({ sets } as StrengthItem, id, ctx.logs, ctx.profile, place)).filter((x): x is StrengthItem => !!x);
  return { id: `abs:${ctx.now.toISOString().slice(0, 10)}`, module: 'gym', type: FINISHER, title: 'Magpass', minutes: sets === 3 ? 10 : 7, effort: 'medel', summary: items.map((i) => i.name).join(' och '), reasons: [], content: { kind: 'strength', items } };
}

/** This week's sets for the abs against the target, counting the session just done, and when they were last trained. */
export function absStatus(ctx: ModuleCtx, done?: SessionLog['data']): { sets: number; goal: number; today: boolean; last?: string } {
  const now = done?.kind === 'strength' ? done.exercises.filter((e) => EX[e.id]?.primary.includes('abs')).reduce((a, e) => a + e.sets.length, 0) : 0;
  return {
    sets: Math.round((weekVolume(ctx).abs + now) * 10) / 10, goal: muscleTargets(ctx).per.abs?.goal ?? 0, today: now > 0,
    last: ctx.logs.find((l) => l.module === 'gym' && trainsAbs(l))?.startedAt,
  };
}
