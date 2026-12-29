// Shared domain types. Modules add their own detail inside `content` (plans) and `data` (logs).

export type ModuleId = 'gym' | 'run' | 'mobility';
export type LogModule = ModuleId | 'other';
export const MODULES: ModuleId[] = ['gym', 'run', 'mobility'];

export type Feeling = 'pigg' | 'okej' | 'trott' | 'sjuk';
export type Place = 'gym' | 'home';
/** Where you train today: a profile place, or travelling with no equipment at all. */
export type Where = Place | 'travel';
export type Effort = 'lugnt' | 'medel' | 'hårt';
export type Feel = 1 | 2 | 3; // lätt, lagom, tungt
export type Equip = 'dumbbell' | 'band' | 'pullup_bar' | 'bench' | 'kettlebell';

export interface Goals {
  gym: 'stronger' | 'muscle' | 'maintain';
  run: 'start' | '5k' | '10k' | '15k' | '20k' | 'walk';
  mobility: 'front_split' | 'side_split' | 'hips' | 'general';
}

/** Extra mobility focus on top of the whole-body base. Empty = whole body only. */
export type MobilityFocus = 'front_split' | 'side_split' | 'hips' | 'shoulders' | 'back' | 'ankles';

export interface Enrollment {
  programId: string; startedAt: string;
  /** Running, krav 5: the programme week you started in, dates you went back a week, the race date and that you chose to go on anyway. */
  week0?: number; back?: string[]; raceDate?: string; raceAccepted?: boolean;
}

export interface Profile {
  goals: Goals;
  daysPerWeek: number; // total sessions a week (gym + running), kept in step with gymDays and the running program
  /** Gym sessions a week, chosen by the user. Running follows the running program. */
  gymDays?: number;
  /** Minimum weeks (Monday as YYYY-MM-DD): 2 gym + 2 runs, the programmes pause and continue the week after. */
  minWeeks?: string[];
  places: Place[];
  homeEquipment: Equip[];
  enrollments: Record<ModuleId, Enrollment>;
  mobilityFocus?: MobilityFocus[];
  /** Preferred days for gym and running, 0 = Monday. Empty = spread automatically. */
  trainingDays?: number[];
  /** Training after a hip replacement: phases follow the weeks since surgery. */
  rehab?: HipRehab;
  /** Start screen: shown when the app starts. Off = skip it; text = your own line, e.g. a goal. */
  splash?: { off?: boolean; text?: string };
  /** Your settings per gym exercise: own rep range (changedAt: when), weight step per place. */
  exerciseSettings?: Record<string, ExerciseSetting>;
  /** Gym muscles you prioritise: focus (more sets) or maintenance (a third). Others are normal. */
  musclePriority?: Record<string, 'fokus' | 'underhåll'>;
  /** Rullande A/B/C: the core list for the current block (absent = the standard list from the start). */
  gymBlock?: GymBlock;
  /** Running krav 7: the main goal of the block when gym and running share the week – unset = from the running programme. */
  mainGoal?: 'run' | 'muscle';
  /** Deload suggested on signals: accepted for a week (Monday), declined on a day, and when the last one was. */
  deload?: { week?: string; declined?: string; last?: string };
  /** Explosivstart – a few minutes of jumps first in every gym session. On unless set to false. */
  explosive?: boolean;
  /** Running (krav 2): times the running level dropped – illness, pain or lowered by you. Each drop lowers it 20 %. */
  runDrops?: string[];
  /** Running, Underhåll (krav 2): the easy run's length in minutes (20–60). */
  runEasyMin?: number;
  /** Running, Snabbare 5 km: sprints in the easy run. On unless set to false. */
  sprint?: boolean;
  /** The day (YYYY-MM-DD) you chose a plain easy run instead of the sprints. */
  sprintSkip?: string;
  /** Hängövningar offered as the last question of every session. On unless set to false. */
  hang?: boolean;
  /** Magpass (cable crunches and leg raises) offered after every session. On unless set to false. */
  absAsk?: boolean;
  createdAt: string;
}

export interface ExerciseSetting { reps?: [number, number]; changedAt?: string; step?: Partial<Record<Where, number>> }
export interface GymBlock { startedAt: string; days: Record<'A' | 'B' | 'C', { ex: string; sets: number; pair?: number }[]>; reviewed?: string }

export type HipApproach = 'bakre' | 'sido' | 'framre' | 'okand';
export type HipFixation = 'cementerad' | 'ocementerad' | 'hybrid' | 'omvand' | 'okand';
/** Walking aid, stepped down when you walk without a limp: rollator → two crutches → one → cane → none. */
export type HipAid = 'rollator' | 'tva' | 'en' | 'kapp' | 'ingen';
export interface HipRehab {
  kind: 'hip';
  surgery: string; // date of the operation, YYYY-MM-DD (a future date = before the operation, prehab)
  side: 'höger' | 'vänster';
  approach: HipApproach;
  fixation?: HipFixation;
  capsule?: 'ja' | 'nej' | 'okand'; // posterior approach: capsule repaired
  dualMobility?: boolean;
  restrictions?: 'inga' | 'ordinerade' | 'okand'; // movement restrictions from the hospital
  weightBearing?: 'full' | 'partiell';
  abdCleared?: boolean; // lateral approach: cleared for abduction against resistance
  heavy?: boolean; // heavy strength early (4×5, Husby/Winther) in phase 3
  aid?: HipAid;
  /** Phase n's exit criteria confirmed (date). The phase follows these – not the calendar. */
  passed?: Record<number, string>;
  prep?: string[]; // done items on the before-surgery checklist
  holdPhase?: number; // stay in this phase even if the criteria say the next one
  cleared?: boolean; // surgeon/physio has cleared free training (running etc.)
  ended?: boolean; // back to normal training
  read?: string[]; // lessons read in the rehab course
}

/** Krav 3 (running): where it hurts. */
export type PainSpot = 'fot' | 'halsena' | 'skenben' | 'kna' | 'hoft' | 'baksida' | 'rygg' | 'annat';
export interface Pain { spot: PainSpot; level: number }
export interface CheckIn { date: string; feeling: Feeling; minutes: number; place: Where; hipPain?: number; swelling?: boolean; pain?: Pain; /** Krav 3: the morning after a run that hurt. */ painTrend?: 'battre' | 'lika' | 'varre' }
/** Krav 9: the weekly check-in: sleep. */
export interface WeeklyCheck { week: string; at: string; sleep?: 'bra' | 'okej' | 'dålig'; skipped?: boolean }

// ---------- Plans ----------

export interface Reason { text: string; source?: string }

export interface StrengthItem {
  id: string; name: string; sets: number; reps: [number, number]; kg: number | null;
  step: number; restSec: number; restMin?: number; cue: string; bodyweight?: boolean; // restMin: shortest rest when the session must fit the time
  unit?: 'reps' | 'sek'; note?: string; target?: number; // planned reps for the first set
  last?: string; // what was done last time, e.g. "tis 17 nov · 60 kg × 8, 8, 7"
  aim?: string; // what to aim for today, e.g. "62,5 kg × 6–8"
  plateau?: string; // a tip when the exercise has stalled
  warmup?: { kg: number; reps: number }[]; // ramp-up sets before the first working set
  load?: string; // how the weight was set when the rep range or load target changed, e.g. "80 % av beräknat max (101 kg)"
  targets?: number[]; // the least reps per set today (a floor – keep going until 1–2 are left)
  track?: 'tung'; // a heavy track with its own history (same exercise for volume and fatigue)
  deload?: boolean; // a deload session: not used to judge progress
  firstTime?: boolean; // never done before: the reps-left question after the first set is required
}
/** Explosivstart: a jump or push done with full intent and full rest – no weight, not counted as sets. */
export interface PrimerItem { id: string; name: string; sets: number; reps: number; sides?: 2; cue: string }
/** The explosive start as done: sets per drill, and when it started and ended (to learn how long it takes). */
export interface PrimerLog { done: { id: string; sets: number }[]; t0?: number; t1?: number }
/** part: belongs to the sprint part of an easy run (no pace target); feel and cue: shown instead of the usual effort text; info: shown instead of the time (a distance). */
export interface RunSegment { label: string; seconds: number; effort: 'gå' | 'lugnt' | 'hårt' | 'vila'; part?: 'drill' | 'stride' | 'sprint'; feel?: string; cue?: string; info?: string }
/** The sprint part of an easy run in Snabbare 5 km: phase, step, sprints today (planned: in the step) and what the card shows. */
export interface SprintPlan { phase: 1 | 2 | 3; step: number; reps: number; planned: number; label: string; what: string; pct: string; rest: number; runMin: number; why: string }
/** One interval in a follow-along workout: work for `seconds` (split per side when sides = 2), then rest. */
export interface CircuitItem { id: string; name: string; cue: string; seconds: number; rest: number; sides?: 2; label?: string }
export interface HoldItem { id: string; name: string; seconds: number; sides: 1 | 2; rounds: number; cue: string }

export type Content =
  | { kind: 'strength'; items: StrengthItem[]; pairs?: [number, number][]; primer?: PrimerItem[]; primerMin?: number } // pairs: positions done as supersets; primer: the explosive start
  | { kind: 'run'; segments: RunSegment[] }
  | { kind: 'mobility'; holds: HoldItem[] }
  | { kind: 'circuit'; items: CircuitItem[] }
  | { kind: 'rest'; text: string };

export interface PlannedSession {
  id: string;
  module: ModuleId | 'rest';
  type: string; // module-specific, e.g. 'upper', 'easy', 'front_split'
  title: string;
  minutes: number;
  effort: Effort;
  summary: string;
  reasons: Reason[];
  content: Content;
  sprint?: SprintPlan;
  penalty?: number; // 0–1, lowers the coach's score (e.g. muscles not recovered)
}

// ---------- Logs ----------

/** t0/t1: when the set started and ended (ms since 1970), to learn how long sets and rests take. */
export interface SetResult { kg: number; reps: number; t0?: number; t1?: number }
/** range: the planned rep range that session (to see when the range changes); rir: reps in reserve on the last set, if known. */
export interface ExerciseResult {
  id: string; name: string; sets: SetResult[]; feel?: Feel; unit?: 'sek'; range?: [number, number]; rir?: number;
  firstRir?: number; // reps left after the first set, when answered
  track?: 'tung'; place?: Where; deload?: boolean;
  restPlan?: number; paired?: boolean; // planned rest (s) and whether it was done in a superset – for the time model
}

export type LogData =
  | { kind: 'strength'; exercises: ExerciseResult[]; primer?: PrimerLog }
  | { kind: 'run'; runMin?: number; longestRun?: number; hardMin?: number; distanceKm?: number; segmentsDone?: number; zone?: { green: number; fast: number; slow: number }; splits?: number[]; intervals?: { seconds: number; meters: number }[]; sprint?: { phase: 1 | 2 | 3; step: number; reps: number; done: number } } // sprint: sprints in the step and done; zone: seconds in/over/under the target pace; splits: seconds per km
  | { kind: 'mobility'; holdsDone: number }
  | { kind: 'circuit'; done: number; total: number }
  | { kind: 'other'; activity: string };

export interface SessionLog {
  id: string;
  module: LogModule;
  type: string;
  title: string;
  startedAt: string; // ISO
  minutes: number;
  feel?: Feel;
  note?: string;
  data?: LogData;
  plan?: PlannedSession; // snapshot, for "Kör igen"
  replaces?: ModuleId; // "Jag tränade något annat i dag": counts as that pillar's session
  pain?: number; // 0–10, pain during the session (hip rehab, pain-monitoring model)
  painSpot?: PainSpot; // running, krav 3: where it hurt
  effort?: number; // krav 6: how hard the session was, 1–10
  form?: Feeling; // the day form when the session was done
  sample?: boolean; // seeded example data
  hang?: HangLog; // hängövningar done after the session – not part of its minutes, sets or load
}

/** held: seconds per hang; light: an easy day; pain: absent = none, lite = 1–3, ont = 4 or more; test: seconds in the timed test hang that set the level. */
export interface HangLog { level: number; move: string; sets: number; seconds: number; held: number[]; light?: boolean; pain?: 'lite' | 'ont'; test?: number }

export interface TestResult {
  id: string; module: ModuleId; testId: string; value: number; unit: string; date: string; sample?: boolean;
}

// ---------- Views ----------

export interface Metric {
  id: string;
  label: string;
  value: string;
  unit?: string;
  change?: string;
  series?: number[];
  invert?: boolean; // lower is better
  bars?: { label: string; value: number; target: number }[];
}

export interface Milestone { label: string; done: boolean }

export interface ProgramOption { id: string; name: string; description: string; weeks: number; perWeek: number }

export interface ProgramView {
  program: ProgramOption;
  week: number; // 1-based
  label: string; // "Block 2 · vecka 3 av 6"
  thisWeek: { title: string; done: boolean; about?: string }[]; // about: what the session is and why
  milestones: Milestone[];
  why?: string; // why the week is built the way it is
  /** The weeks after this one, as the programme plans them (running): label, sessions, an optional note. */
  ahead?: { label: string; sessions: string[]; note?: string }[];
  /** When the programme is done (or nearly): what to do next, with a short why for each choice. */
  after?: { finished: boolean; test: boolean; steps: { id: string; title: string; why: string }[] };
}

export interface LibraryItem {
  id: string;
  name: string;
  group: string;
  meta: string; // short line, e.g. "Bröst · skivstång"
  tips: string[];
  extra?: { label: string; value: string; to?: string }[];
  anim?: string; // stick-figure animation key
  how?: string[]; // step-by-step instructions
  form?: string[]; // deeper cues for perfect form
}

export interface QuickStart { id: string; label: string; hint: string; session?: PlannedSession; to?: string }

export interface WeeklyTarget { done: number; target: number; unit: 'pass' | 'dagar' }
