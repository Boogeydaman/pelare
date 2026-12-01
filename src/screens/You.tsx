import { Settings2 } from 'lucide-react';
import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useCtx } from '../core/ctx';
import { RehabStats } from '../rehab/RehabStats';
import { Dashboard } from './Dashboard';
import { MonthCalendar } from '../shared/ui/Calendar';
import { inRehab } from '../rehab/state';
import type { SessionLog } from '../core/types';
import type { RecordItem as Rec } from '../modules/types';
import { fmtDate, weekNumber, weekStart } from '../core/format';
import { recentRecords } from '../core/records';
import { MODULE, MODULE_LIST } from '../modules/registry';
import { Empty, Row, Section } from '../shared/layout/page';
import { IconButton, MODULE_NAME, Pillars, color, type WeekProgress } from '../shared/ui/kit';

export function You() {
  const ctx = useCtx();
  const nav = useNavigate();
  const week = useMemo(() => ctx && (Object.fromEntries(MODULE_LIST.map((m) => [m.id, m.weekly(ctx)])) as WeekProgress), [ctx]);
  const recs = useMemo(() => (ctx ? recentRecords(ctx.logs, MODULE_LIST, 30, ctx.now) : []), [ctx]);
  if (!ctx || !week) return null;

  return (
    <div className="pb-6">
      <header className="flex items-start justify-between pt-2">
        <div>
          <div className="num text-[15px] text-ink2">Vecka {weekNumber(ctx.now)}</div>
          <h1 className="mt-1 font-serif text-display">Du</h1>
        </div>
        <IconButton ariaLabel="Inställningar" onClick={() => nav('/installningar')}><Settings2 size={22} strokeWidth={1.75} /></IconButton>
      </header>

      {!inRehab(ctx.profile, ctx.now) && <Dashboard />}
      {!inRehab(ctx.profile, ctx.now) && <Story logs={ctx.logs} now={ctx.now} recs={recs} />}

      <section className="mt-8"><Pillars week={week} size="lg" /></section>

      <RehabStats />

      <Section title="Kalender">
        <div className="border-t border-rule pt-3"><MonthCalendar logs={ctx.logs} now={ctx.now} /></div>
      </Section>

      <Section title="Mål">
        {MODULE_LIST.map((m) => {
          const metric = m.metrics(ctx)[0];
          return <Row key={m.id} kind={m.id} title={m.name} sub={metric.label} right={<span className="num text-ink">{metric.value}{metric.value !== '–' && metric.unit ? ` ${metric.unit}` : ''}</span>} to={`/${m.slug}/framsteg`} />;
        })}
      </Section>

      <Section title="Rekord senaste 30 dagarna">
        {recs.length ? recs.slice(0, 6).map((r, i) => (
          <Row key={i} kind={r.module} title={r.title} sub={`${r.detail} · ${fmtDate(r.date)}`} to={r.module === 'gym' ? '/gym/framsteg' : `/${MODULE[r.module].slug}/framsteg`} />
        )) : <Empty>Inga nya rekord än. De dyker upp här när du slår ditt bästa.</Empty>}
      </Section>

      <Section title="Veckan i siffror">
        <Row title="Din vecka i siffror" sub="Pass, set, km och rekord – som en kort berättelse" to="/veckan" />
      </Section>

      <Section title="Kunskap">
        <Row title="Så tänker vi" sub="Filosofin bakom träningen, med källor" to="/las" />
      </Section>

      <Section title="Senaste passen" to="/historik">
        {ctx.logs.length ? ctx.logs.slice(0, 5).map((l) => (
          <Row key={l.id} kind={l.module} title={l.title} sub={`${fmtDate(l.startedAt)} · ${MODULE_NAME[l.module]}`} right={<span className="num">{l.minutes} min</span>} to={`/logg/${l.id}`} />
        )) : <Empty>Inga pass än.</Empty>}
      </Section>
    </div>
  );
}

/** Weekly session counts for the last n weeks, oldest first. */
export function weeklyCounts(logs: SessionLog[], now: Date, n = 8): number[] {
  const start = weekStart(now).getTime();
  return Array.from({ length: n }, (_, i) => {
    const from = start - (n - 1 - i) * 7 * 864e5, to = from + 7 * 864e5;
    return logs.filter((l) => { const t = new Date(l.startedAt).getTime(); return t >= from && t < to; }).length;
  });
}

/** Progress as a story: one big number, a curve over 8 weeks, and the latest records as cards. */
function Story({ logs, now, recs }: { logs: SessionLog[]; now: Date; recs: Rec[] }) {
  const w = weeklyCounts(logs, now, 8);
  const total = w.reduce((a, b) => a + b, 0);
  if (!total) return null;
  const recent = w.slice(4).reduce((a, b) => a + b, 0), before = w.slice(0, 4).reduce((a, b) => a + b, 0);
  const change = before ? Math.round(((recent - before) / before) * 100) : null;
  const head = change !== null && change >= 5 ? `+${change} %` : `${total} pass`;
  const sub = change !== null && change >= 5 ? 'mer träning de senaste fyra veckorna än de fyra innan' : change !== null && change <= -5 ? 'på åtta veckor – lite färre den senaste månaden, och det är okej' : 'på åtta veckor';
  const max = Math.max(1, ...w);
  const pts = w.map((v, i) => `${(i / (w.length - 1)) * 300},${70 - (v / max) * 60}`).join(' ');
  return (
    <section className="rise mt-8">
      <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-ink2">Framsteg</div>
      <div className="num mt-2 font-serif text-[64px] leading-[0.9]">{head}</div>
      <p className="mt-2 text-[15px] text-ink2">{sub}</p>
      <svg viewBox="0 0 300 76" className="mt-4 h-[76px] w-full overflow-visible" preserveAspectRatio="none" role="img" aria-label={`Pass per vecka: ${w.join(', ')}`}>
        <polyline points={`0,76 ${pts} 300,76`} fill="rgb(var(--gym) / 0.12)" stroke="none" />
        <polyline points={pts} fill="none" stroke="rgb(var(--gym))" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="mt-1 flex justify-between text-[11px] text-ink2"><span>8 veckor sedan</span><span>Den här veckan</span></div>
      {recs.length > 0 && (
        <div className="mt-5 grid grid-cols-2 gap-2">
          {recs.slice(0, 2).map((r, i) => (
            <div key={i} className="rounded-2xl bg-raised px-4 py-3">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-ink2"><span className="h-1.5 w-1.5 rounded-full" style={{ background: color(r.module) }} />{MODULE_NAME[r.module]}</div>
              <div className="mt-1 text-[15px] font-medium leading-snug">{r.title}</div>
              <div className="num text-[13px]" style={{ color: color('mobility') }}>{r.detail}</div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
