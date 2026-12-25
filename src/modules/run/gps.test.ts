import { describe, expect, it } from 'vitest';
import { Track, fmtPace, haversine, type Fix } from './gps';
import { liveWindow } from './Player';

// Moving north: 0.0001° latitude ≈ 11.1 m.
const at = (n: number, sec: number, acc = 5): Fix => ({ lat: 59.33 + n * 0.0001, lon: 18.06, acc, t: sec * 1000 });

describe('GPS-distans', () => {
  it('haversine ger rätt avstånd', () => {
    expect(haversine(at(0, 0), at(9, 0))).toBeCloseTo(100.1, 0);
  });

  it('räknar ihop en jämn runda (≈ 5:00 min/km)', () => {
    const t = new Track();
    // 11.1 m every 3.33 s ≈ 3.33 m/s ≈ 5:00 min/km, for 1 km.
    for (let k = 0; k <= 90; k++) t.add(at(k, k * 3.33), true);
    expect(t.meters).toBeGreaterThan(980);
    expect(t.meters).toBeLessThan(1020);
    const pace = t.pace(90 * 3330)!;
    expect(pace).toBeGreaterThan(290);
    expect(pace).toBeLessThan(310);
    expect(fmtPace(pace)).toMatch(/^[45]:\d\d$/);
  });

  it('ignorerar osäkra punkter, hopp och stillastående brus', () => {
    const t = new Track();
    t.add(at(0, 0), true);
    t.add(at(5, 10, 80), true); // 80 m uncertainty: skipped
    t.add(at(200, 12), true); // 2 km in 2 s: glitch
    t.add({ ...at(0, 20), lat: 59.33 + 0.00001 }, true); // 1 m jitter
    expect(t.meters).toBe(0);
  });

  it('räknar inte medan passet är pausat, och hoppar inte vid fortsätt', () => {
    const t = new Track();
    t.add(at(0, 0), true);
    t.add(at(5, 15), true); // 55 m
    t.add(at(30, 120), false); // walked away while paused
    t.add(at(31, 124), true); // resume: only the step after resuming counts
    expect(t.meters).toBeGreaterThan(60);
    expect(t.meters).toBeLessThan(70);
  });
});

// A run on the clock: the speed for each second, points every second, with noise (seeded) and the phone's own speed.
function runIt(speed: (s: number) => number, secs: number, o: { doppler?: boolean; noise?: number } = {}) {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const t = new Track();
  let m = 0;
  const at1: { s: number; read: (window: number, since?: number) => number | null }[] = [];
  for (let s = 0; s <= secs; s++) {
    m += speed(s);
    t.add({ lat: 59.33 + m / 111195, lon: 18.06, acc: 5, t: s * 1000, v: o.doppler === false ? null : Math.max(0, speed(s) + rnd() * (o.noise ?? 0.3)) }, true);
    const copy = Object.assign(new Track(), JSON.parse(JSON.stringify(t))) as Track;
    at1.push({ s, read: (w, since = 0) => copy.pace(s * 1000, w, since) });
  }
  return at1;
}
const JOG = 1000 / 390, FAST = 1000 / 270; // 6:30 and 4:30 min/km
// Two minutes jogging, one minute fast (three seconds to get up to speed), then jogging again.
const interval = (s: number) => (s < 120 ? JOG : s < 123 ? JOG + ((FAST - JOG) * (s - 119)) / 4 : s < 180 ? FAST : s < 183 ? FAST - ((FAST - JOG) * (s - 179)) / 4 : JOG);

describe('Takten just nu', () => {
  it('intervall: rätt takt (±5 %) inom 10 sekunder, både upp och ner', () => {
    const r = runIt(interval, 240);
    for (let s = 130; s < 180; s++) expect(Math.abs(r[s].read(12, 125000)! / 270 - 1), `${s} s`).toBeLessThan(0.05);
    for (let s = 190; s <= 240; s++) expect(Math.abs(r[s].read(12, 185000)! / 390 - 1), `${s} s`).toBeLessThan(0.05);
  });
  it('en tydlig fartändring märks lika fort i ett lugnt pass, utan att passet har delar', () => {
    const r = runIt(interval, 240);
    for (let s = 132; s < 180; s++) expect(Math.abs(r[s].read(60)! / 270 - 1), `${s} s`).toBeLessThan(0.05);
  });
  it('jämn fart: siffran står still trots brus', () => {
    const r = runIt(() => JOG, 300).slice(70).map((x) => x.read(60)!);
    expect(Math.max(...r) - Math.min(...r)).toBeLessThan(8);
  });
  it('utan hastighet från telefonen räknas takten från punkterna, på högst 15–20 sekunder', () => {
    const r = runIt(interval, 240, { doppler: false });
    for (let s = 142; s < 180; s++) expect(Math.abs(r[s].read(12, 125000)! / 270 - 1), `${s} s`).toBeLessThan(0.07);
  });
  it('telefon som alltid säger 0: punkterna används', () => {
    const t = new Track();
    for (let s = 0; s <= 40; s++) t.add({ lat: 59.33 + (s * FAST) / 111195, lon: 18.06, acc: 5, t: s * 1000, v: 0 }, true);
    expect(Math.abs(t.pace(40000, 12)! / 270 - 1)).toBeLessThan(0.07);
  });
  it('står du still visas ingen takt, och en paus räknas inte som långsam löpning', () => {
    const r = runIt((s) => (s < 60 ? JOG : 0), 100);
    expect(r[75].read(12)).toBeNull();
    const t = new Track();
    const f = (s: number, m: number, v: number) => ({ lat: 59.33 + m / 111195, lon: 18.06, acc: 5, t: s * 1000, v });
    for (let s = 0; s < 60; s++) t.add(f(s, s * JOG, JOG), true);
    for (let s = 60; s < 90; s++) t.add(f(s, 60 * JOG, 0), false);
    for (let s = 90; s < 96; s++) t.add(f(s, 60 * JOG + (s - 90) * JOG, JOG), true);
    expect(Math.abs(t.pace(95000, 60)! / 390 - 1)).toBeLessThan(0.02);
  });
  it('snittets längd: lugnt 60 s, tempo 30 s, intervaller och vila 12 s', () => {
    const seg = (effort: 'lugnt' | 'hårt' | 'vila', seconds: number) => ({ label: '', effort, seconds });
    expect([liveWindow('easy', seg('lugnt', 1800)), liveWindow('tempo', seg('hårt', 300)), liveWindow('test', seg('hårt', 1500)), liveWindow('intervals', seg('hårt', 180)), liveWindow('intervals', seg('vila', 90))]).toEqual([60, 30, 30, 12, 12]);
  });
});
