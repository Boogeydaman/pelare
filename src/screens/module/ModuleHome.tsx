import { Play } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { articleFor } from '../../core/articles';
import { coach } from '../../core/coach';
import { useCtx } from '../../core/ctx';
import { MODULE_LIST } from '../../modules/registry';
import { fmtDate } from '../../core/format';
import { useStart } from '../../core/start';
import type { PlannedSession } from '../../core/types';
import type { TrainingModule } from '../../modules/types';
import { ContentList, Meta } from '../../shared/layout/content';
import { DayFormFields, SessionPreview, saveDayForm } from '../../shared/layout/preview';
import { Empty, Row, Section, Stat } from '../../shared/layout/page';
import { Primary, Segmented, Sheet, color } from '../../shared/ui/kit';
import { SprintBox } from '../../modules/run/sprintui';
import { MonthCalendar } from '../../shared/ui/Calendar';

export function ModuleHome({ m }: { m: TrainingModule }) {
  const ctx = useCtx();
  const start = useStart();
  const nav = useNavigate();
  const [peek, setPeek] = useState<PlannedSession | null>(null);
  const [gate, setGate] = useState(false);
  const [params, setParams] = useSearchParams();
  const diary = !!m.Diary && params.get('vy') === 'dagbok';
  const data = useMemo(() => ctx && {
    // The same run as on Idag: when the week's next one has to wait today, the easier one, and why.
    ...(() => {
      if (m.id !== 'run') return {};
      const v = coach(ctx, MODULE_LIST);
      const today = v.runWaits && [v.primary, ...v.alternatives].find((s) => s.module === 'run');
      return today ? { today, waits: v.runWaits } : {};
    })(),
    next: m.nextSession(ctx), weekly: m.weekly(ctx), program: m.program(ctx), metrics: m.metrics(ctx),
    quick: m.quickStarts(ctx), history: ctx.logs.filter((l) => l.module === m.id).slice(0, 3),
  }, [ctx, m]);
  if (!data) return null;
  const { weekly, program, metrics, quick, history, waits } = data;
  const next = data.today ?? data.next;
  const Icon = m.icon;

  return (
    <div className="pb-6">
      {/* Header: identity and this week */}
      <header className="pt-4">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-full" style={{ background: color(m.id), color: 'rgb(var(--onpillar))' }}>
            <Icon size={22} strokeWidth={1.9} aria-hidden="true" />
          </span>
          <h1 className="font-serif text-display">{m.name}</h1>
        </div>
        <div className="mt-5 flex items-center gap-3">
          <div className="flex flex-1 gap-1.5" aria-hidden="true">
            {Array.from({ length: weekly.target }, (_, i) => (
              <span key={i} className="h-1.5 flex-1 rounded-full" style={{ background: i < weekly.done ? color(m.id) : color(m.id, 0.15) }} />
            ))}
          </div>
          <span className="num text-[14px] text-ink2">{weekly.done} av {weekly.target} {weekly.unit} i veckan</span>
        </div>
      </header>

      {m.Notice && <m.Notice />}
      {m.Diary && (
        <div className="mt-6">
          <Segmented label="Vy" value={diary ? 'diary' : 'overview'} onChange={(v) => setParams(v === 'diary' ? { vy: 'dagbok' } : {}, { replace: true })}
            options={[{ value: 'overview', label: 'Översikt' }, { value: 'diary', label: m.Diary.label }]} />
        </div>
      )}
      {diary && m.Diary ? <m.Diary.Component /> : <>
      {/* Calendar: the training at a glance */}
      <section className="mt-8">
        <MonthCalendar logs={ctx!.logs.filter((l) => l.module === m.id)} now={ctx!.now} kind={m.id} />
      </section>

      {/* Program */}
      <Section title="Ditt program" to={`/${m.slug}/program`} linkLabel="Ändra">
        <Link to={`/${m.slug}/program`} className="block border-t border-rule py-4">
          <div className="flex items-baseline justify-between gap-4">
            <span className="font-serif text-[26px] leading-tight">{program.program.name}</span>
            <span className="num shrink-0 text-[14px] text-ink2">{program.label}</span>
          </div>
          <div className="mt-3 flex gap-2">
            {program.thisWeek.map((s, i) => (
              <div key={i} className="min-w-0 flex-1">
                <div className="h-1 rounded-full" style={{ background: s.done ? color(m.id) : 'rgb(var(--rule))' }} />
                <div className={`mt-1.5 truncate text-[12px] ${s.done ? 'text-ink' : 'text-ink2'}`}>{s.title}</div>
              </div>
            ))}
          </div>
        </Link>
      </Section>

      {/* Next session */}
      <section className="mt-8 rounded-[28px] p-6" style={{ background: color(m.id, 0.1) }}>
        <div className="text-[13px] font-medium" style={{ color: color(m.id) }}>{waits ? 'Dagens löppass' : 'Nästa pass'}</div>
        <h2 className="mt-2 font-serif text-[40px] leading-[0.95]">{next.title}</h2>
        <Meta s={next} className="mt-2" />
        {waits ? (
          <p className="mt-4 text-[15px] leading-snug">Samma som på Idag. <span className="font-medium">{waits.planned.title}</span> är veckans nästa löppass men väntar till en senare dag: {waits.why}.</p>
        ) : <p className="mt-4 text-[15px] leading-snug">{next.reasons[0]?.text}</p>}
        {m.id === 'run' && <SprintBox s={next} />}
        <div className="mt-5 flex items-center gap-4">
          <Primary kind={m.id} onClick={() => (ctx!.checkinSet ? start(next) : setGate(true))} className="flex-1"><Play size={18} fill="currentColor" /> Starta</Primary>
          <button onClick={() => setPeek(next)} className="min-h-[48px] px-2 text-[15px] font-medium">Visa passet</button>
        </div>
      </section>

      {/* Progress */}
      <Section title="Framsteg" to={`/${m.slug}/framsteg`}>
        <div className="grid grid-cols-2 gap-x-6 gap-y-6 border-t border-rule pt-4">
          {metrics.slice(0, 2).map((x) => <Stat key={x.id} m={x} kind={m.id} />)}
        </div>
      </Section>

      {/* Quick start */}
      <Section title="Snabbstart">
        {quick.map((q) => (
          <Row key={q.id} title={q.label} sub={q.hint} onClick={() => (q.session ? start(q.session) : q.to && nav(q.to))} />
        ))}
      </Section>

      {/* Thinking behind the module */}
      <Section title="Så tänker vi">
        <Row title={articleFor(m.id).title} sub={articleFor(m.id).lead} to={`/las/${articleFor(m.id).id}`} />
      </Section>

      {/* Library */}
      <Section title="Bibliotek">
        <Row title={m.library.title} sub={m.library.groups.slice(0, 4).join(' · ')} right={<span className="num">{m.library.items.length}</span>} to={`/${m.slug}/bibliotek`} />
      </Section>

      {/* History */}
      <Section title="Historik" to={`/${m.slug}/historik`}>
        {history.length ? history.map((l) => (
          <Row key={l.id} title={l.title} sub={`${fmtDate(l.startedAt)} · ${m.describe(l)}`} to={`/logg/${l.id}`} />
        )) : <Empty>Inga {m.noun} än.</Empty>}
      </Section>
      </>}

      <Sheet open={!!peek} onClose={() => setPeek(null)} title={peek?.title ?? ''}>
        {peek && (
          <div className="max-h-[60vh] overflow-y-auto pb-4">
            {peek.id === next.id ? <SessionPreview session={next} ctx={ctx!} /> : <><Meta s={peek} className="mb-4" /><ContentList content={peek.content} /></>}
            <div className="pt-5"><Primary kind={m.id} onClick={() => { const s = peek.id === next.id ? next : peek; setPeek(null); if (ctx!.checkinSet) start(s); else setGate(true); }}>Starta</Primary></div>
          </div>
        )}
      </Sheet>

      <Sheet open={gate} onClose={() => setGate(false)} title="Innan du startar">
        <div className="flex flex-col gap-5 pb-4">
          <p className="text-[15px] leading-snug text-ink2">Hur är dagen? Passet anpassas efter svaret – tiden styr antal set och vila, känslan hur tungt det blir och platsen vilka övningar.</p>
          <DayFormFields value={ctx!.checkin} onChange={(p) => saveDayForm(ctx!, p)} />
          <div className="rounded-2xl bg-ink/[0.05] px-4 py-3 text-[14px]"><span className="font-medium">{next.title}</span> <span className="text-ink2">· {next.minutes} min · {next.summary}</span></div>
          <Primary kind={m.id} onClick={async () => { await saveDayForm(ctx!, {}); setGate(false); start(next); }}><Play size={18} fill="currentColor" /> Starta passet</Primary>
        </div>
      </Sheet>
    </div>
  );
}
