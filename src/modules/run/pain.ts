// Krav 3: pain. A simplified, more careful version of the pain-monitoring model from tendon rehabilitation
// (Silbernagel 2007 [83]): there pain could reach 5 of 10 with a physiotherapist following up; without
// follow-up the app uses 3 of 10. The app never makes a diagnosis and names no injuries.
import type { CheckIn, PainSpot, Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { RUN_PAIN } from './config';

/**
 * Krav 2 and 3: illness, pain of 4 or more, or pain the same or worse the morning after lowers the running
 * level – once a week at most. Returns the profile with the drop, or null when nothing changes.
 */
export function withDrop(p: Profile, c: CheckIn): Profile | null {
  if (c.feeling !== 'sjuk' && (c.pain?.level ?? 0) < 4 && c.painTrend !== 'lika' && c.painTrend !== 'varre') return null;
  const weekAgo = new Date(new Date(`${c.date}T12:00:00`).getTime() - 7 * 864e5).toISOString();
  if ((p.runDrops ?? []).some((d) => d >= weekAgo)) return null;
  return { ...p, runDrops: [...(p.runDrops ?? []), new Date(`${c.date}T12:00:00`).toISOString()] };
}

export const PAIN_SPOTS: { value: PainSpot; label: string }[] = [
  { value: 'fot', label: 'Fot' }, { value: 'halsena', label: 'Hälsena eller vad' }, { value: 'skenben', label: 'Skenben' }, { value: 'kna', label: 'Knä' },
  { value: 'hoft', label: 'Höft eller ljumske' }, { value: 'baksida', label: 'Baksida lår' }, { value: 'rygg', label: 'Rygg' }, { value: 'annat', label: 'Annat' },
];
export const LOWER_BODY: PainSpot[] = ['fot', 'halsena', 'skenben', 'kna', 'hoft', 'baksida'];
export const spotName = (s: PainSpot) => PAIN_SPOTS.find((x) => x.value === s)!.label.toLowerCase();

const DAY = 864e5;
const isRun = (l: SessionLog) => l.module === 'run' && !['walk', 'bike'].includes(l.type);

/** The last run, if it hurt (more than 0) and was yesterday or the day before: ask how it feels this morning. */
export function askTrend(ctx: ModuleCtx): SessionLog | null {
  const last = ctx.logs.filter(isRun).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
  if (!last || !last.pain || ctx.checkin.painTrend) return null;
  const t = ctx.now.getTime() - new Date(last.startedAt).getTime();
  return t > 6 * 3600e3 && t < 2 * DAY && new Date(last.startedAt).toDateString() !== ctx.now.toDateString() ? last : null;
}

export type PainMode = 'ok' | 'easy' | 'bike' | 'none';
export interface PainState { mode: PainMode; hardLocked: boolean; text?: string; seeCare?: string }

/**
 * Today's running under the pain rules:
 * - pain 6 or more (or limping, swelling, pain at rest or at night): no running, contact care or a physiotherapist
 * - 4–5: cycling or cross-trainer in easy tempo, the same time
 * - 0–3 but the same or worse the morning after: only easy runs, and no hard ones until two runs in a row
 *   are without pain over 3
 * - the same spot for 14 days without getting better: suggest a physiotherapist
 */
export function painState(ctx: ModuleCtx): PainState {
  const today = ctx.checkin.pain;
  const recent = [...(ctx.recentCheckins ?? []), ctx.checkin].filter((c, i, a) => a.findIndex((x) => x.date === c.date) === i);
  // Same spot 14 days without getting better.
  let seeCare: string | undefined;
  if (today && today.level > 0) {
    const same = recent.filter((c) => c.pain?.spot === today.spot && c.pain.level > 0).sort((a, b) => a.date.localeCompare(b.date));
    const first = same[0];
    if (first && (new Date(`${ctx.checkin.date}T12:00`).getTime() - new Date(`${first.date}T12:00`).getTime()) / DAY >= RUN_PAIN.careDays - 1 && today.level >= first.pain!.level)
      seeCare = `Ont i ${spotName(today.spot)} i två veckor utan att det blivit bättre. Kontakta gärna en fysioterapeut – det går ofta fortare att bli av med med rätt övningar.`;
  }
  // Hard runs locked after "the same or worse" the morning after, until two runs in a row are fine.
  const worse = recent.filter((c) => c.painTrend === 'lika' || c.painTrend === 'varre').map((c) => c.date).sort().pop();
  const after = worse ? ctx.logs.filter(isRun).filter((l) => l.startedAt.slice(0, 10) >= worse).sort((a, b) => b.startedAt.localeCompare(a.startedAt)) : [];
  const hardLocked = !!worse && !(after.length >= 2 && after.slice(0, 2).every((l) => (l.pain ?? 0) <= RUN_PAIN.ok));
  if (today && today.level >= RUN_PAIN.none)
    return { mode: 'none', hardLocked: true, seeCare, text: `Ont ${today.level} av 10 i ${spotName(today.spot)}: ingen löpning i dag. Är det så illa, haltar du, är det svullet eller gör det ont i vila eller på natten – kontakta vården eller en fysioterapeut.` };
  if (today && today.level >= RUN_PAIN.bike)
    return { mode: 'bike', hardLocked: true, seeCare, text: `Ont ${today.level} av 10 i ${spotName(today.spot)}: cykel eller crosstrainer i lugnt tempo i dag i stället för löpning – samma tid, utan stötarna. Nivån sänks 20 %.` };
  if (ctx.checkin.painTrend === 'lika' || ctx.checkin.painTrend === 'varre' || hardLocked)
    return { mode: 'easy', hardLocked: true, seeCare, text: 'Det gjorde ont efter förra passet och har inte släppt: bara lugna pass tills två pass i rad är utan smärta över 3. Nivån sänks 20 %.' };
  return { mode: 'ok', hardLocked: false, seeCare };
}
