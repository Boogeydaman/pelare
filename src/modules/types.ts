import type { LucideIcon } from 'lucide-react';
import type { FC } from 'react';
import type {
  CheckIn, LibraryItem, LogData, Metric, ModuleId, PlannedSession, Profile, ProgramOption, ProgramView,
  QuickStart, SessionLog, TestResult, WeeklyCheck, WeeklyTarget,
} from '../core/types';

/** Everything a module may look at when it plans or summarises. */
export interface ModuleCtx {
  profile: Profile;
  logs: SessionLog[]; // all modules, newest first
  tests: TestResult[]; // all modules, oldest first
  checkin: CheckIn;
  now: Date;
  /** Check-ins from the last 14 days (for sick days). Optional so tests can leave it out. */
  recentCheckins?: CheckIn[];
  /** Krav 9: weekly check-ins, newest first. */
  weekly?: WeeklyCheck[];
  /** Today's day form was set by you (not the defaults) – otherwise the app asks before a session. */
  checkinSet?: boolean;
  /** What the week plan said for today when it was made on an earlier day (gym/run) – the coach keeps to it. */
  plannedToday?: string[];
  /** You chose to rest today: the day's session moves to the next free day. */
  restToday?: boolean;
}

export interface PlayerProps {
  plan: PlannedSession;
  /** Unique per started session – lets a player save its progress so a reload does not lose it. */
  storageKey: string;
  onProgress: (p: number) => void;
  onFinish: (data?: LogData) => void;
}

export interface LogFormProps {
  onSave: (log: Pick<SessionLog, 'type' | 'title' | 'minutes' | 'feel' | 'data' | 'note'>) => void;
}

export interface TestDef { id: string; label: string; unit: string; invert?: boolean; how: string }

/** A personal record, e.g. heaviest weight or longest run. */
export interface RecordItem { module: ModuleId; date: string; title: string; detail: string }

/** Load a session puts on the body, used by the shared recovery model (0–1 per region). */
export interface Load { legs?: number; upper?: number; hard?: boolean }

/**
 * The contract every training module implements. Idag, Du, the calendar and recovery
 * only talk to modules through this interface, so a new module plugs in without changes elsewhere.
 */
export interface TrainingModule {
  id: ModuleId;
  slug: string; // URL segment
  name: string;
  noun: string; // "gympass", "löppass", "stretchpass"
  icon: LucideIcon;

  // Planning
  nextSession(ctx: ModuleCtx): PlannedSession;
  candidates(ctx: ModuleCtx): PlannedSession[];
  quickStarts(ctx: ModuleCtx): QuickStart[];
  weekly(ctx: ModuleCtx): WeeklyTarget;
  /** Gym: when the next session's muscles are still tired, the day it is ready (and why). */
  restUntil?(ctx: ModuleCtx): { until: Date; title: string; why: string } | null;

  // Programs
  programs: ProgramOption[];
  program(ctx: ModuleCtx): ProgramView;

  // Progress
  metrics(ctx: ModuleCtx): Metric[];
  tests?: TestDef[];

  // Content
  library: { title: string; groups: string[]; items: LibraryItem[] };
  describe(log: SessionLog): string;
  load(log: SessionLog): Load;
  /** Gym (krav 6): fatigue per body part, 0–1, from the module's own model. Others use load() with a decay. */
  fatigue?(logs: SessionLog[], at: Date): { legs: number; upper: number };

  // UI pieces rendered inside shared frames
  Player: FC<PlayerProps>;
  LogForm: FC<LogFormProps>;
  /** Optional extra settings shown on the module's program page (e.g. mobility focus areas). */
  ProgramExtra?: FC;
  /** A note for Today, shown above the suggestions (e.g. no running today because of pain). */
  todayNote?: (ctx: ModuleCtx) => string | undefined;
  /** Optional extra content on Framsteg (e.g. list of exercises) and on a library item (e.g. its history). */
  ProgressExtra?: FC;
  LibraryExtra?: FC<{ id: string }>;
  /** Optional actions at the top of the library (e.g. add your own exercise). */
  LibraryActions?: FC;
  /** Optional second view on the module page (gym: training diary). */
  Diary?: { label: string; Component: FC };
  /** Optional notice at the top of the module page (gym: program does not fit your days). */
  Notice?: FC;
  /** Records a new log sets, compared with everything before it. */
  records?(prev: SessionLog[], log: SessionLog): RecordItem[];
}
