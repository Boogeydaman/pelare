// Du – the dashboard: this week's sets per muscle as rings, statistics and training frequency.
import { useState } from 'react';
import { useCtx } from '../core/ctx';
import { fmtDate, isSameDay, weekStart } from '../core/format';
import type { SessionLog } from '../core/types';
import { EX, MUSCLES, MUSCLE_NAME, type Muscle } from '../modules/gym/exercises';
import { coefOf, deloadWeek, muscleTargets, weekVolume } from '../modules/gym/planner';
import type { ModuleCtx } from '../modules/types';
import { Kicker, Segmented, color } from '../shared/ui/kit';

const DAY = 864e5;

// ---------------------------------------------------------------- Data (tested)

/** Each muscle this week: sets done against the weekly target, and exercises – recommended and done. */
/** Each muscle with a target (krav 4): fractional sets the last 7 days against its own target, and exercises done. */
export function muscleWeek(ctx: ModuleCtx) {
  const T = muscleTargets(ctx);
  const deload = deloadWeek(ctx).on;
  const done = weekVolume(ctx);
  const from = ctx.now.getTime() - 7 * DAY;
  const exDone: Record<string, Set<string>> = {};
  for (const l of ctx.logs) {
    const t = new Date(l.startedAt).getTime();
    if (t < from || t > ctx.now.getTime() || l.data?.kind !== 'strength') continue;
    for (const e of l.data.exercises) for (const [m, c] of Object.entries(EX[e.id] ? coefOf(EX[e.id]) : {})) if (c >= 1) (exDone[m] ??= new Set()).add(e.id);
  }
  return MUSCLES.filter((m) => T.per[m]).map((m) => {
    const full = T.per[m]!.goal;
    const target = deload ? Math.max(1, Math.round(full / 2)) : full; // deload week: half
    // 1–3 exercises per muscle and session, about 3–4 sets each: the target in exercises.
    return { muscle: m, sets: Math.round(done[m] * 10) / 10, target, min: T.per[m]!.min, exercises: exDone[m]?.size ?? 0, exTarget: Math.max(1, Math.round(target / 3.5)) };
  });
}

/** Statistics for a period: sessions, muscles trained, exercises done and days trained. */
export function periodStats(logs: SessionLog[], from: Date, to: Date) {
  const inP = (d: string) => { const t = new Date(d).getTime(); return t >= from.getTime() && t <= to.getTime(); };
  const ls = logs.filter((l) => inP(l.startedAt));
  const muscles = new Set<Muscle>();
  let exercises = 0;
  for (const l of ls) {
    if (l.data?.kind === 'strength') { exercises += l.data.exercises.length; l.data.exercises.forEach((e) => EX[e.id]?.primary.forEach((m) => muscles.add(m))); }
    if (l.data?.kind === 'circuit') { exercises += l.data.done; muscles.add('abs'); }
    if (l.data?.kind === 'mobility') exercises += l.data.holdsDone;
  }
  return {
    sessions: ls.length,
    muscles: [...muscles],
    exercises,
    days: new Set(ls.map((l) => new Date(l.startedAt).toDateString())).size,
  };
}

/** Training frequency: days trained in the last 28, days since the last session and the longest break. */
export function frequency(logs: SessionLog[], now: Date) {
  const days = Array.from({ length: 28 }, (_, i) => new Date(now.getTime() - (27 - i) * DAY));
  const trained = days.map((d) => logs.some((l) => isSameDay(l.startedAt, d)));
  const last = logs.reduce((m, l) => Math.max(m, new Date(l.startedAt).getTime()), 0);
  const since = last ? Math.floor((new Date(now.toDateString()).getTime() - new Date(new Date(last).toDateString()).getTime()) / DAY) : null;
  let gap = 0, run = 0;
  for (const t of trained) { run = t ? 0 : run + 1; gap = Math.max(gap, run); }
  return { days, trained, count: trained.filter(Boolean).length, since, longestGap: gap };
}

// ---------------------------------------------------------------- UI

export function Dashboard() {
  const ctx = useCtx();
  if (!ctx) return null;
  return (
    <>
      <MuscleRings ctx={ctx} />
      <StatsWidgets logs={ctx.logs} now={ctx.now} />
      <Frequency logs={ctx.logs} now={ctx.now} />
    </>
  );
}

function Ring({ pct, size, stroke, c }: { pct: number; size: number; stroke: number; c: string }) {
  const r = size / 2 - stroke / 2, len = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgb(var(--ink) / 0.08)" strokeWidth={stroke} />
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={c} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={len}
        strokeDashoffset={len * (1 - Math.min(1, pct))} style={{ transition: 'stroke-dashoffset 800ms cubic-bezier(0.34, 1.2, 0.64, 1)', opacity: pct ? 1 : 0 }} />
    </svg>
  );
}

function MuscleRings({ ctx }: { ctx: ModuleCtx }) {
  const rows = muscleWeek(ctx);
  const total = rows.reduce((a, r) => a + Math.min(r.sets, r.target), 0), goal = rows.reduce((a, r) => a + r.target, 0);
  const left = rows.filter((r) => r.sets < r.target).sort((a, b) => a.sets / a.target - b.sets / b.target);
  return (
    <section className="mt-8">
      <div className="flex items-baseline justify-between">
        <Kicker>Muskler, senaste sju dagarna</Kicker>
        <span className="num text-[13px] text-ink2">{Math.round(total)} av {Math.round(goal)} set</span>
      </div>
      <p className="mt-2 text-[14px] leading-snug text-ink2">
        {deloadWeek(ctx).on ? 'Deloadvecka – halva målet. ' : ''}Varje muskel har sitt eget mål, räknat i hårda set de senaste sju dagarna. {muscleTargets(ctx).note ? `${muscleTargets(ctx).note} ` : ''}{left.length ? `Mest kvar: ${left.slice(0, 3).map((r) => MUSCLE_NAME[r.muscle].toLowerCase()).join(', ')}.` : 'Alla muskler har nått sina mål.'}
      </p>
      <ul className="mt-4 grid grid-cols-3 gap-x-2 gap-y-4">
        {rows.map((r) => {
          const met = r.sets >= r.target;
          return (
            <li key={r.muscle} className="flex flex-col items-center text-center" aria-label={`${MUSCLE_NAME[r.muscle]}: ${r.sets} av ${r.target} set, ${r.exercises} av ${r.exTarget} övningar`}>
              <div className="relative">
                <Ring pct={r.sets / r.target} size={68} stroke={6} c={met ? color('mobility') : color('gym')} />
                <div className="num absolute inset-0 flex flex-col items-center justify-center leading-none">
                  <span className="text-[16px] font-semibold">{String(r.sets).replace('.', ',')}</span>
                  <span className="text-[10px] text-ink2">/{String(r.target).replace('.', ',')}</span>
                </div>
              </div>
              <span className="mt-1.5 text-[13px] font-medium leading-tight">{MUSCLE_NAME[r.muscle]}</span>
              <span className="num text-[11px] text-ink2">{r.exercises}/{r.exTarget} övningar</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function StatsWidgets({ logs, now }: { logs: SessionLog[]; now: Date }) {
  const [p, setP] = useState<'week' | 'month' | 'all'>('week');
  const from = p === 'week' ? weekStart(now) : p === 'month' ? new Date(now.getTime() - 29 * DAY) : new Date(0);
  const s = periodStats(logs, from, now);
  const tiles: [string, string | number, string?][] = [
    ['Träningspass', s.sessions], ['Träningsdagar', s.days], ['Övningar', s.exercises],
    ['Muskelgrupper', s.muscles.length, s.muscles.map((m) => MUSCLE_NAME[m]).join(', ')],
  ];
  return (
    <section className="mt-8">
      <Kicker>Statistik</Kicker>
      <div className="mt-3"><Segmented label="Period" value={p} onChange={setP} options={[{ value: 'week', label: 'Veckan' }, { value: 'month', label: '30 dagar' }, { value: 'all', label: 'Totalt' }]} /></div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        {tiles.map(([label, v, sub], i) => (
          <div key={label} className={`rounded-2xl bg-raised px-4 py-3 ${i === tiles.length - 1 && tiles.length % 2 ? 'col-span-2' : ''}`}>
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-ink2">{label}</div>
            <div className="num mt-1 text-[28px] font-semibold leading-none">{v}</div>
            {sub && <div className="mt-1 line-clamp-2 text-[12px] leading-snug text-ink2">{sub}</div>}
          </div>
        ))}
      </div>
    </section>
  );
}

function Frequency({ logs, now }: { logs: SessionLog[]; now: Date }) {
  const f = frequency(logs, now);
  const week = (d: Date) => (d.getDay() + 6) % 7;
  const pad = week(f.days[0]);
  return (
    <section className="mt-8">
      <div className="flex items-baseline justify-between">
        <Kicker>Träningsfrekvens</Kicker>
        <span className="num text-[13px] text-ink2">{f.count} av 28 dagar</span>
      </div>
      <div className="mt-3 grid grid-cols-7 gap-1.5" role="img" aria-label={`Tränat ${f.count} av de senaste 28 dagarna`}>
        {Array.from({ length: pad }, (_, i) => <span key={`p${i}`} />)}
        {f.days.map((d, i) => {
          const mods = [...new Set(logs.filter((l) => isSameDay(l.startedAt, d)).map((l) => l.module))];
          return (
            <span key={i} className={`h-7 rounded-md ${isSameDay(d, now) ? 'ring-1 ring-ink' : ''}`}
              style={{ background: mods.length ? color(mods[0], mods.length > 1 ? 1 : 0.85) : 'rgb(var(--ink) / 0.06)' }} title={fmtDate(d)} />
          );
        })}
      </div>
      <p className="mt-3 text-[14px] leading-snug">
        {f.since === null ? 'Inga pass än.' : f.since === 0 ? 'Du har tränat i dag.' : f.since >= 4 ? `${f.since} dagar sedan senaste passet – ett kort pass i dag får igång rutinen igen.` : `Senaste passet för ${f.since} ${f.since === 1 ? 'dag' : 'dagar'} sedan.`}
        {f.longestGap >= 5 && <span className="text-ink2"> Längsta uppehållet de senaste fyra veckorna: {f.longestGap} dagar.</span>}
      </p>
    </section>
  );
}
