// GPS distance for running sessions. In the Android app a foreground service keeps measuring with the
// screen off (@capacitor-community/background-geolocation); on the website it works while the screen is on.
import { registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';
import { NATIVE } from '../../core/native';
import { LIVE } from './config';

export interface Fix { lat: number; lon: number; acc: number; t: number; alt?: number | null;
  /** The phone's own speed, m/s. */
  v?: number | null }

const mean = (r: { v: number }[]) => r.reduce((a, x) => a + x.v, 0) / r.length;
const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;
/** Great-circle distance in metres. */
export function haversine(a: Fix, b: Fix): number {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Adds up distance from GPS fixes, skipping inaccurate fixes, jitter and impossible jumps. */
export class Track {
  meters = 0;
  last?: Fix;
  private recent: { t: number; m: number; alt?: number | null }[] = [];

  private speeds: { t: number; v: number }[] = [];
  private cut = 0; // the latest clear change of speed
  private seen = 0;

  constructor(meters = 0) { this.meters = meters; }

  /** Returns true when the fix counted. `active` = the session is running (not paused). */
  add(f: Fix, active: boolean): boolean {
    if (f.acc > 35) return false; // too vague to use
    const last = this.last;
    this.seen = f.t;
    if (!active) { this.last = f; this.speeds = []; this.recent = []; return false; } // a pause is not slow running
    this.addSpeed(f);
    if (!last) { this.last = f; return false; }
    const dt = (f.t - last.t) / 1000;
    if (dt <= 0) return false;
    const d = haversine(last, f);
    if (d / dt > 8) { // faster than 29 km/h: a glitch, unless the last good fix is old
      if (dt > 20) this.last = f;
      return false;
    }
    if (d < Math.max(3, Math.min(f.acc, last.acc) * 0.4)) return false; // standing still / jitter
    this.meters += d;
    this.last = f;
    this.recent.push({ t: f.t, m: this.meters, alt: f.alt });
    this.recent = this.recent.filter((x) => f.t - x.t <= 65000);
    return true;
  }

  /**
   * Current pace in seconds per km, or null: the phone's own speed (Doppler, about once a second) averaged
   * over the last `window` seconds. The average never reaches back past `since` (where this part of the
   * session started) or past the latest clear change of speed – but always covers the newest few seconds.
   */
  pace(now: number, window = LIVE.easy, since = 0): number | null {
    const v = this.speedNow(now, window, since);
    // A phone that reports no speed, or zero while the points clearly move: from the distance instead.
    const d = v === null || v < 0.5 ? this.distSpeed(now, Math.max(window, LIVE.distance), since) : null;
    const x = v !== null && v >= 0.5 ? v : d !== null && (v === null || d > 1) ? d : null;
    return x ? 1000 / x : null;
  }

  private speedNow(now: number, window: number, since: number): number | null {
    const end = this.speeds[this.speeds.length - 1]?.t;
    if (end === undefined || now - end > 10000) return null;
    const from = Math.max(end - window * 1000, Math.min(Math.max(since, this.cut), end - LIVE.quick * 1000));
    const r = this.speeds.filter((x) => x.t > from);
    return r.length >= 2 ? mean(r) : null;
  }

  private distSpeed(now: number, window: number, since: number): number | null {
    const from = Math.max(now - window * 1000, Math.min(since, now - LIVE.distance * 1000));
    const r = this.recent.filter((x) => x.t >= from);
    if (r.length < 2) return null;
    const last = r[r.length - 1];
    // Standing still adds no points: then the time since the last one counts too.
    const end = this.seen - last.t > 5000 ? this.seen : last.t;
    const m = last.m - r[0].m, s = (end - r[0].t) / 1000;
    return m < 20 || s < 10 ? null : m / s;
  }

  /** Keeps the speed of a fix, and notes when it has clearly changed. */
  private addSpeed(f: Fix) {
    if (typeof f.v !== 'number' || !(f.v >= 0) || f.v > 8) return;
    this.speeds = [...this.speeds.filter((x) => f.t - x.t <= 65000 && x.t < f.t), { t: f.t, v: f.v }];
    const quick = this.speeds.filter((x) => x.t > f.t - LIVE.quick * 1000);
    const before = this.speeds.filter((x) => x.t > this.cut && x.t <= f.t - LIVE.quick * 1000);
    if (quick.length < 3 || before.length < 2) return;
    const b = mean(before);
    if (Math.abs(mean(quick) - b) > Math.max(0.3, b * LIVE.change)) this.cut = f.t - LIVE.quick * 1000;
  }

  /** Krav 4: the slope over the last 60 s (0.04 = 4 % uphill) when the fixes have altitude, else null. */
  grade(now: number): number | null {
    const r = this.recent.filter((x) => now - x.t <= 60000 && typeof x.alt === 'number');
    if (r.length < 2) return null;
    const m = r[r.length - 1].m - r[0].m;
    if (m < 50) return null;
    return ((r[r.length - 1].alt as number) - (r[0].alt as number)) / m;
  }
}

type Location = { latitude: number; longitude: number; accuracy: number; time: number | null; altitude?: number | null; speed?: number | null };
interface BgGeo {
  addWatcher(o: Record<string, unknown>, cb: (l?: Location, e?: { code?: string }) => void): Promise<string>;
  removeWatcher(o: { id: string }): Promise<void>;
  openSettings(): Promise<void>;
}
const BackgroundGeolocation = NATIVE ? registerPlugin<BgGeo>('BackgroundGeolocation') : null;

export type GpsStatus = 'off' | 'searching' | 'on' | 'denied' | 'unavailable';

/** Measures distance while `enabled`; only adds distance while `active`. Survives reloads via storageKey. */
export function useGps(enabled: boolean, active: boolean, storageKey: string, live: { window?: number; since?: number } = {}) {
  const key = `pelare.gps:${storageKey}`;
  const track = useRef<Track | null>(null);
  if (!track.current) {
    let m = 0;
    try { m = Number(localStorage.getItem(key)) || 0; } catch { /* ignore */ }
    track.current = new Track(m);
  }
  const activeRef = useRef(active);
  activeRef.current = active;
  const [status, setStatus] = useState<GpsStatus>('off');
  const [, force] = useState(0);

  useEffect(() => {
    if (!enabled) { setStatus('off'); return; }
    let stop = () => {};
    let gone = false;
    setStatus('searching');
    const onFix = (f: Fix) => {
      const t = track.current!;
      if (t.add(f, activeRef.current)) { try { localStorage.setItem(key, String(Math.round(t.meters))); } catch { /* ignore */ } }
      setStatus(f.acc <= 35 ? 'on' : 'searching');
      force((n) => n + 1);
    };
    if (BackgroundGeolocation) {
      BackgroundGeolocation.addWatcher({
        backgroundTitle: 'Löppass pågår',
        backgroundMessage: 'Pelare mäter din runda. Avsluta passet i appen för att stänga av.',
        requestPermissions: true, stale: false, distanceFilter: 0,
      }, (l, e) => {
        if (e) { setStatus(e.code === 'NOT_AUTHORIZED' ? 'denied' : 'unavailable'); return; }
        if (l) onFix({ lat: l.latitude, lon: l.longitude, acc: l.accuracy, t: l.time ?? Date.now(), alt: l.altitude, v: l.speed });
      }).then((id) => { if (gone) BackgroundGeolocation.removeWatcher({ id }); else stop = () => { BackgroundGeolocation.removeWatcher({ id }); }; })
        .catch(() => setStatus('unavailable'));
    } else if ('geolocation' in navigator) {
      const id = navigator.geolocation.watchPosition(
        (p) => onFix({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, t: p.timestamp, alt: p.coords.altitude, v: p.coords.speed }),
        (e) => setStatus(e.code === e.PERMISSION_DENIED ? 'denied' : 'searching'),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
      );
      stop = () => navigator.geolocation.clearWatch(id);
    } else setStatus('unavailable');
    return () => { gone = true; stop(); };
  }, [enabled, key]);

  return {
    status,
    meters: track.current.meters,
    pace: track.current.pace(Date.now(), live.window, live.since),
    grade: track.current.grade(Date.now()),
    lastFix: track.current.last?.t ?? null, // time of the latest GPS fix (ms)
    clear: () => { try { localStorage.removeItem(key); } catch { /* ignore */ } },
  };
}

export const fmtKm = (m: number) => (m / 1000).toFixed(2).replace('.', ',');
export const fmtPace = (s: number | null) => (s === null || !Number.isFinite(s) || s > 1800 ? '–' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`);
