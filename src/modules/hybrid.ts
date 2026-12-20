// Running krav 7: a concrete week proposal for gym + running with the main goal applied – replaces the
// warning when a programme is chosen. Every rule the coach keeps holds: no running three days in a row, no
// hard run the day after a run, never three hard days in a row, hard legs and hard running not the same day.
// Only when nothing else fits do gym and a run share a day, with at least 6 hours between (Robineau 2016) –
// the main goal's session first.
import type { Profile } from '../core/types';
import { MUSCLE_GOAL_RUNS, gymDaysOf, mainGoal, runProgramId, runningActive, runsPerWeekOf } from './common';

type Run = 'easy' | 'quality' | 'long';
export interface ProposalDay { gym: boolean; run: Run | null; light?: boolean }
export interface WeekProposal { days: ProposalDay[]; sameDay: boolean; goal: 'run' | 'muscle'; text: string }

const DAY = ['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön'];
const RUN_NAME: Record<Run, string> = { easy: 'lugn löpning', quality: 'fartpass', long: 'långpass' };

function* combos(n: number, k: number, from = 0): Generator<number[]> {
  if (k === 0) { yield []; return; }
  for (let i = from; i <= n - k; i++) for (const rest of combos(n, k - 1, i + 1)) yield [i, ...rest];
}

/** The week's runs and which are hard, for the programme and main goal. */
function runsOf(profile: Profile): { runs: Run[]; hard: Set<Run> } {
  const id = runProgramId(profile);
  const n = runsPerWeekOf(profile);
  const goal = mainGoal(profile);
  if (id === 'start') return { runs: Array(n).fill('easy'), hard: new Set() };
  if (id === 'maintain') return { runs: ['easy', 'quality'], hard: new Set(['quality']) };
  const runs: Run[] = n >= 4 ? ['easy', 'quality', 'long', 'easy'] : ['easy', 'quality', 'long'];
  // The long run is hard in 15 and 20 km (75 min or more); with Muskler, at most one hard run – the quality one becomes strides.
  const longHard = ['15k', '20k'].includes(id);
  const hard = new Set<Run>(longHard ? (goal === 'muscle' ? ['long'] : ['quality', 'long']) : ['quality']);
  return { runs: runs.slice(0, goal === 'muscle' ? MUSCLE_GOAL_RUNS : runs.length), hard };
}

export function weekProposal(profile: Profile): WeekProposal | null {
  if (!runningActive(profile)) return null;
  const G = gymDaysOf(profile);
  const { runs, hard } = runsOf(profile);
  const goal = mainGoal(profile);
  const R = runs.length;
  if (!G || !R) return null;
  type Best = { days: ProposalDay[]; score: number; same: boolean };
  let best = null as Best | null;
  for (const allowSame of [false, true]) {
    for (const rd of combos(7, R)) {
      // Slots in week order (easy → quality → long), so the long run lands last – usually the weekend.
      const runOn: (Run | null)[] = Array(7).fill(null);
      rd.forEach((d, k) => { runOn[d] = runs[k]; });
      const isRun = (d: number) => runOn[(d + 7) % 7] !== null;
      // No running three days in a row; no hard run the day after a run.
      if ([...Array(7).keys()].some((d) => isRun(d) && isRun(d + 1) && isRun(d + 2))) continue;
      if ([...Array(7).keys()].some((d) => runOn[d] && hard.has(runOn[d]!) && isRun(d - 1))) continue;
      const free = [...Array(7).keys()].filter((d) => !isRun(d));
      const pool = allowSame ? [...Array(7).keys()] : free;
      if (pool.length < G) continue;
      for (const gd of combos(pool.length, G)) {
        const gymOn = Array(7).fill(false);
        gd.forEach((k) => { gymOn[pool[k]] = true; });
        const hardDay = (d: number) => gymOn[(d + 7) % 7] || (runOn[(d + 7) % 7] !== null && hard.has(runOn[(d + 7) % 7]!));
        if ([...Array(7).keys()].some((d) => hardDay(d) && hardDay(d + 1) && hardDay(d + 2))) continue;
        // Score: gym days apart (48 h for the same muscles), the long run at the weekend, few double days.
        let score = 0;
        for (let d = 0; d < 7; d++) {
          if (gymOn[d] && gymOn[(d + 1) % 7]) score -= 3;
          if (gymOn[d] && runOn[d]) score -= runOn[d] === 'long' ? 18 : hard.has(runOn[d]!) ? 15 : 10;
          if (runOn[d] === 'long' && d >= 5) score += 2;
          if (runOn[d] && hard.has(runOn[d]!) && gymOn[(d + 6) % 7] && goal === 'run') score -= 1;
        }
        if (!best || score > best.score) best = { score, same: allowSame && gymOn.some((g, d) => g && runOn[d]), days: [...Array(7).keys()].map((d) => ({ gym: gymOn[d], run: runOn[d] })) };
      }
    }
    if (best) break;
  }
  if (!best) return null;
  const b: Best = best;
  // Löpning: the gym session closest before the long run (within 48 h) gets light legs.
  if (goal === 'run') {
    const l = b.days.findIndex((d) => d.run === 'long');
    for (const k of [0, 1, 2]) { const d = b.days[(l - k + 7) % 7]; if (l >= 0 && d.gym) { d.light = true; break; } }
  }
  const sameNote = b.same ? ' Veckan går bara ihop med gym och löpning samma dag: minst 6 timmar emellan, och ' + (goal === 'run' ? 'löppasset först.' : 'gympasset först.') : '';
  const text = b.days.map((d, i) => `${DAY[i]} ${[d.gym ? (d.light ? 'gym, lätta ben' : 'gym') : null, d.run ? RUN_NAME[d.run] : null].filter(Boolean).join(' + ') || 'vila'}`).join(' · ');
  return { days: b.days, sameDay: b.same, goal, text: text + '.' + sameNote };
}
