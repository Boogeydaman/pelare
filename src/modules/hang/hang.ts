// Hängövningar efter passet: a few minutes of bar hangs offered as the last question of every session.
// Everything is derived from the hangs saved on the session logs (SessionLog.hang) – no state of its own.
import type { HangLog, Profile, SessionLog } from '../../core/types';

export type HangId = 'foot_hang' | 'dead_hang' | 'active_hang' | 'assist_hang';
export interface HangMove { name: string; anim: string; cue: string; how: string[] }

export const HANG_MOVES: Record<HangId, HangMove> = {
  foot_hang: { name: 'Häng med fötterna i golvet', anim: 'foot_hang', cue: 'Fötterna tar så mycket vikt att greppet känns lätt.', how: [
    'Ta en stång i ungefär huvudhöjd, eller stå på en låda under en hög stång. Greppa axelbrett med tummarna runt.',
    'Böj knäna och låt armarna bli raka. Fötterna står kvar och bär en del av vikten.',
    'Släpp på mer vikt när det känns lätt, ta tillbaka med benen när det känns tungt.',
  ] },
  dead_hang: { name: 'Fritt häng', anim: 'dead_hang', cue: 'Raka armar, lugn andning, ingen gung.', how: [
    'Kliv upp på en låda så att du når stången utan att hoppa. Greppa axelbrett med tummarna runt.',
    'Lyft fötterna och häng med raka armar. Håll axlarna lätt spända så att du inte sjunker ihop helt.',
    'Kliv ner på lådan innan greppet släpper. Hoppa inte ner.',
  ] },
  active_hang: { name: 'Aktivt häng', anim: 'active_hang', cue: 'Dra axlarna ner från öronen med raka armar och håll.', how: [
    'Börja i fritt häng med raka armar.',
    'Dra skulderbladen neråt så att kroppen höjs några centimeter. Armbågarna är fortfarande raka.',
    'Håll läget hela tiden. Sjunker du ihop är setet slut.',
  ] },
  assist_hang: { name: 'Enarmshäng med hjälp', anim: 'dead_hang', cue: 'En hand bär, den andra hjälper lätt runt handleden.', how: [
    'Greppa stången med en hand. Den andra handen håller runt handleden och tar en del av vikten.',
    'Håll axeln på den hängande sidan aktivt neddragen, precis som i aktivt häng.',
    'Kliv ner på lådan och byt sida. Hjälp till mer om det drar i armbågen eller axeln.',
  ] },
};

export interface HangLevel { move: HangId; sets: number; seconds: number; rest: number; sides?: 2 } // sides: every other set left and right
/** The ladder. Longer first, then harder: free, active, and last mostly one arm. Starting values. */
export const HANG_LEVELS: HangLevel[] = [
  { move: 'foot_hang', sets: 6, seconds: 10, rest: 20 },
  { move: 'foot_hang', sets: 5, seconds: 20, rest: 30 },
  { move: 'dead_hang', sets: 5, seconds: 10, rest: 40 },
  { move: 'dead_hang', sets: 4, seconds: 20, rest: 60 },
  { move: 'dead_hang', sets: 4, seconds: 30, rest: 75 },
  { move: 'active_hang', sets: 4, seconds: 20, rest: 75 },
  { move: 'active_hang', sets: 4, seconds: 30, rest: 75 },
  { move: 'assist_hang', sets: 6, seconds: 10, rest: 45, sides: 2 },
];
/** up: good sessions in a row before the next step; gap: days away that cost a step; stop: days without hangs after pain twice in a row. */
export const HANG = { up: 3, gap: 21, stop: 7, held: 0.9 } as const;
export const HANG_SOURCES = [85, 86, 87];

/** First time: a timed hang decides the start. max: enough to know, no need to hang to failure; tap: seconds from letting go to the tap; recover: rest before the first set. */
export const HANG_TEST = { max: 40, tap: 2, recover: 60 } as const;
/** The step from the test: well inside what you managed – tendons adapt slower than muscles. */
export const levelFromTest = (sec: number): number => (sec >= HANG_TEST.max ? 3 : sec >= 20 ? 2 : sec >= 10 ? 1 : 0);

const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysBetween = (a: string, b: Date) => Math.round((day(b) - day(new Date(a))) / 864e5);
const clamp = (n: number) => Math.max(0, Math.min(HANG_LEVELS.length - 1, n));
export const allHeld = (h: HangLog) => h.held.length >= h.sets && h.held.every((s) => s >= h.seconds * HANG.held);

export interface HangState { level: number; good: number; careful: boolean; pains: number; last?: string; lastFull?: string }

/** Where you are on the ladder, from the saved hangs. */
export function hangState(logs: SessionLog[], now: Date): HangState | null {
  const list = logs.filter((l) => l.hang).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  if (!list.length) return null;
  const s: HangState = { level: clamp(list[0].hang!.level), good: 0, careful: false, pains: 0 };
  let missed = 0;
  const away = (to: Date) => { if (s.last && daysBetween(s.last, to) > HANG.gap) { s.level = clamp(s.level - 1); s.good = 0; missed = 0; } };
  for (const l of list) {
    const h = l.hang!;
    away(new Date(l.startedAt));
    s.last = l.startedAt;
    if (h.test !== undefined) { s.level = levelFromTest(h.test); s.good = 0; missed = 0; }
    if (!h.light) s.lastFull = l.startedAt;
    if (h.pain === 'ont') { s.level = clamp(s.level - 1); s.good = 0; missed = 0; s.careful = true; s.pains++; continue; }
    s.pains = 0;
    if (h.pain === 'lite') { s.good = 0; continue; }
    s.careful = false;
    if (!h.held.length) continue; // only the test
    if (h.light) continue; // light hangs keep the place, they do not move you up
    if (allHeld(h)) { missed = 0; if (++s.good >= HANG.up) { s.level = clamp(s.level + 1); s.good = 0; } }
    else { s.good = 0; if (++missed >= 2) { s.level = clamp(s.level - 1); missed = 0; } }
  }
  away(now);
  return s;
}

export interface HangPlan extends HangLevel { level: number; light: boolean; minutes: number; why: string }

/** Today's hangs; start = the step from a test just done. Light the day after a full session and after pain, otherwise your step on the ladder. */
export function hangPlan(logs: SessionLog[], now: Date, start?: number): HangPlan {
  const saved = start === undefined ? hangState(logs, now) : null;
  const s: HangState = saved ?? { level: clamp(start ?? 0), good: 0, careful: false, pains: 0 };
  const yesterday = !!s.lastFull && daysBetween(s.lastFull, now) < 2;
  const light = s.careful || (yesterday && s.level > 0);
  const l = HANG_LEVELS[light ? 0 : s.level];
  const left = HANG.up - s.good;
  const why = s.careful ? 'Det gjorde ont senast, så i dag blir det lätt med fötterna i golvet.'
    : light ? 'Du hängde tungt senaste dygnet, så i dag blir det lätt. Senorna får belastning utan att slitas.'
    : s.level === HANG_LEVELS.length - 1 ? 'Du är på sista steget.'
    : `Steg ${s.level + 1} av ${HANG_LEVELS.length}. ${left === 1 ? 'Ett bra pass till' : `${left} bra pass`} och du går vidare.`;
  return { ...l, level: s.level, light, minutes: Math.max(2, Math.round((l.sets * l.seconds + (l.sets - 1) * l.rest + 10) / 60)), why };
}

/** Is the question asked after this session? Once a day, never in the hip programme, and a week off after pain twice in a row. */
export function askHang(profile: Profile, logs: SessionLog[], now: Date, session: { module: string; type: string }, rehab: boolean): boolean {
  if (profile.hang === false || rehab || session.module === 'rest' || /^hip/.test(session.type)) return false;
  const s = hangState(logs, now);
  if (!s?.last) return true;
  const since = daysBetween(s.last, now);
  return since > 0 && !(s.pains >= 2 && since < HANG.stop);
}

export const hangName = (h: HangLog) => HANG_MOVES[h.move as HangId]?.name ?? 'Hängövningar';
export const hangText = (h: HangLog) => `${h.held.length ? `${hangName(h)}: ${h.held.length} × ${h.seconds} s${allHeld(h) ? '' : ` (höll ${h.held.join(', ')} s)`}` : 'Hängtest'}${h.test !== undefined ? `${h.held.length ? ' · test' : ':'} ${h.test} s` : ''}${h.light ? ' · lätt dag' : ''}${h.pain === 'ont' ? ' · gjorde ont' : h.pain === 'lite' ? ' · lite ont' : ''}`;
