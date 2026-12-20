import { NATIVE } from './native';
import Dexie, { type Table } from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import type { CheckIn, LogData, LogModule, PlannedSession, Profile, SessionLog, TestResult } from './types';

interface KV { key: string; value: unknown }

/** Your own technique video for an exercise. Stored only in the phone, never in the JSON backup. */
/** A background image for the start screen. Stored only in the phone. */
export interface SplashImage { id: string; date: string; blob: Blob }

export interface TechniqueVideo { id: string; exercise: string; date: string; blob: Blob; type: string; size: number }
/** Your own photo of an exercise (1–4 per exercise, shown one after another like a short clip). Stored only in the phone. */
export interface ExerciseImage { id: string; exercise: string; date: string; blob: Blob; size: number }

/** The session that is running right now, so a reload does not lose it. */
export interface ActiveSession { plan: PlannedSession; startedAt: number; from: string; result?: LogData; finishedAt?: number }

class PelareDB extends Dexie {
  kv!: Table<KV, string>;
  sessions!: Table<SessionLog, string>;
  tests!: Table<TestResult, string>;
  checkins!: Table<CheckIn, string>;
  videos!: Table<TechniqueVideo, string>;
  splash!: Table<SplashImage, string>;
  images!: Table<ExerciseImage, string>;

  constructor() {
    super('pelare');
    this.version(1).stores({
      kv: 'key',
      sessions: 'id, module, startedAt',
      tests: 'id, module, testId, date',
      checkins: 'date',
    });
    this.version(2).stores({ videos: 'id, exercise, date' });
    this.version(3).stores({ splash: 'id, date' });
    this.version(4).stores({ images: 'id, exercise, date' });
  }
}

export const db = new PelareDB();

// Ask the browser to keep the data even under storage pressure.
try { navigator.storage?.persist?.(); } catch { /* ignore */ }

export const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36);

// ---------- Key/value ----------

async function getKV<T>(key: string): Promise<T | undefined> {
  return (await db.kv.get(key))?.value as T | undefined;
}
const setKV = (key: string, value: unknown) => db.kv.put({ key, value });

// ---------- Hooks ----------
// useLiveQuery returns undefined while loading; callers treat undefined as "not ready yet".

export const useProfile = () => useLiveQuery(async () => (await getKV<Profile>('profile')) ?? null, []);
export const useActive = () => useLiveQuery(async () => (await getKV<ActiveSession>('active')) ?? null, []);

export function useSessions(module?: LogModule) {
  return useLiveQuery(async () => {
    const rows = module ? await db.sessions.where('module').equals(module).toArray() : await db.sessions.toArray();
    return rows.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }, [module]);
}

export const useSession = (id?: string) => useLiveQuery(async () => (id ? (await db.sessions.get(id)) ?? null : null), [id]);

export const useTests = (module?: string) =>
  useLiveQuery(async () => {
    const rows = module ? await db.tests.where('module').equals(module).toArray() : await db.tests.toArray();
    return rows.sort((a, b) => a.date.localeCompare(b.date));
  }, [module]);

export const useRecentCheckins = (fromDate: string) => useLiveQuery(async () => db.checkins.where('date').aboveOrEqual(fromDate).toArray(), [fromDate]);

export const useCheckin = (date: string) => useLiveQuery(async () => (await db.checkins.get(date)) ?? null, [date]);

// ---------- Writes ----------

export const saveProfile = (p: Profile) => setKV('profile', p);
export const useVideos = (exercise: string) => useLiveQuery(async () => (await db.videos.where('exercise').equals(exercise).toArray()).sort((a, b) => b.date.localeCompare(a.date)), [exercise]);
export const saveVideo = (v: TechniqueVideo) => db.videos.put(v);
export const useSplashImages = () => useLiveQuery(async () => (await db.splash.toArray()).sort((a, b) => a.date.localeCompare(b.date)), []);
export const saveSplashImage = (i: SplashImage) => db.splash.put(i);
export const deleteSplashImage = (id: string) => db.splash.delete(id);
export const deleteVideo = (id: string) => db.videos.delete(id);
export const useImages = (exercise: string) => useLiveQuery(async () => (await db.images.where('exercise').equals(exercise).toArray()).sort((a, b) => a.date.localeCompare(b.date)), [exercise]);
export const saveImage = (i: ExerciseImage) => db.images.put(i);
export const deleteImage = (id: string) => db.images.delete(id);
// Your own gym exercises (kept as plain data so that the core does not depend on the gym module).
export const useCustomExercises = <T = import('../modules/gym/custom').CustomExercise>() => useLiveQuery(async () => (await getKV<T[]>('customExercises')) ?? [], []);
export const saveCustomExercises = (list: unknown[]) => setKV('customExercises', list);
/** Krav 9: weekly check-ins, newest first. */
export const useWeekly = () => useLiveQuery(async () => (await getKV<import('./types').WeeklyCheck[]>('weekly')) ?? [], []);
export const saveWeekly = (list: import('./types').WeeklyCheck[]) => setKV('weekly', list);
export const setActive = (a: ActiveSession | null) => (a ? setKV('active', a) : db.kv.delete('active'));
export const saveSession = (s: SessionLog) => db.sessions.put(s);
export const deleteSession = (id: string) => db.sessions.delete(id);
export const saveTest = (t: TestResult) => db.tests.put(t);
/**
 * Saves the day's check-in. Illness (and, krav 3, pain of 4 or more) lowers the running level once a week at
 * most (krav 2): recorded as a drop in the profile, so it does not come back when the check-in is old.
 */
export async function saveCheckin(c: CheckIn) {
  await db.checkins.put(c);
  if (c.feeling !== 'sjuk' && (c.pain?.level ?? 0) < 4 && c.painTrend !== 'lika' && c.painTrend !== 'varre') return;
  const p = await getKV<Profile>('profile');
  if (!p) return;
  const weekAgo = new Date(new Date(`${c.date}T12:00:00`).getTime() - 7 * 864e5).toISOString();
  if ((p.runDrops ?? []).some((d) => d >= weekAgo)) return;
  await saveProfile({ ...p, runDrops: [...(p.runDrops ?? []), new Date(`${c.date}T12:00:00`).toISOString()] });
}

export async function removeSampleData() {
  await db.sessions.filter((s) => !!s.sample).delete();
  await db.tests.filter((t) => !!t.sample).delete();
}

export async function resetAll() {
  await Promise.all([db.kv.clear(), db.sessions.clear(), db.tests.clear(), db.checkins.clear(), db.videos.clear(), db.splash.clear(), db.images.clear()]);
  try { ['pelare.gymplayer', 'pelare.installHidden'].forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
}

export async function exportAll() {
  const data = {
    version: 1,
    profile: await getKV<Profile>('profile'),
    customExercises: (await getKV<unknown[]>('customExercises')) ?? [],
    sessions: await db.sessions.toArray(),
    tests: await db.tests.toArray(),
    checkins: await db.checkins.toArray(),
    weekly: (await getKV<unknown[]>('weekly')) ?? [],
  };
  const json = JSON.stringify(data, null, 2);
  const name = `pelare-${new Date().toISOString().slice(0, 10)}.json`;
  if (NATIVE) {
    // The Android app's web view can't download files: write it to the cache and open the share sheet
    // (save to Drive, Files, send to yourself …).
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const { uri } = await Filesystem.writeFile({ path: name, data: json, directory: Directory.Cache, encoding: Encoding.UTF8 });
    await Share.share({ title: 'Pelare – säkerhetskopia', files: [uri] });
    return;
  }
  const blob = new Blob([json], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function importAll(file: File): Promise<boolean> {
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.sessions)) return false;
    await resetAll();
    if (d.profile) await saveProfile(d.profile);
    if (Array.isArray(d.customExercises)) await saveCustomExercises(d.customExercises);
    await db.sessions.bulkPut(d.sessions);
    await db.tests.bulkPut(d.tests ?? []);
    await db.checkins.bulkPut(d.checkins ?? []);
    if (Array.isArray(d.weekly)) await setKV('weekly', d.weekly);
    return true;
  } catch {
    return false;
  }
}
