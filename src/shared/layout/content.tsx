import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { fmtClock, fmtNum } from '../../core/format';
import { ExerciseHow } from '../ui/ExerciseHow';
import type { Content, LogData, PlannedSession, RunSegment } from '../../core/types';
import { MODULE_NAME } from '../ui/kit';
import { ExerciseVisual } from '../ui/ExerciseVisual';
import { TechniqueVideos } from '../ui/TechniqueVideos';
import { ABS } from '../../modules/gym/abs';
import { DRILLS } from '../../modules/gym/primer';

/** How a follow-along ab exercise is done: figure and three steps. */
export function AbHow({ id }: { id: string }) {
  const a = ABS[id];
  if (!a) return null;
  return (
    <div className="pb-3">
      <div className="mx-auto w-full max-w-[11rem]"><ExerciseVisual exercise={id} anim={a.anim} kind="gym" label={a.name} size="sm" /></div>
      <ol className="mt-3">{a.how.map((t, k) => <li key={k} className="flex gap-3 border-t border-rule py-2.5 text-[15px] leading-snug"><span className="num w-4 shrink-0 text-ink2">{k + 1}</span><span>{t}</span></li>)}</ol>
      <TechniqueVideos exercise={id} name={a.name} />
    </div>
  );
}

/** The sprint part in short: "5 × Sprint i backe" with the time and the walking rest, not a row for each. */
function sprintRows(segs: RunSegment[]): RunSegment[] {
  const out: RunSegment[] = [];
  for (const part of ['stride', 'sprint'] as const) {
    const all = segs.filter((s) => s.part === part), work = all.filter((s) => s.effort === 'hårt'), rest = all.find((s) => s.effort === 'gå');
    if (!work.length || !rest) continue;
    const name = work[0].label.replace(/,? 1 av \d+$/, '');
    out.push({ ...work[0], label: `${work.length} × ${name.toLowerCase()}`, info: `${work[0].info ?? `${work[0].seconds} s`} · ${fmtClock(rest.seconds)} gång` });
  }
  if (!out.length) return segs;
  const first = segs.findIndex((s) => s.part === 'stride' || s.part === 'sprint');
  return [...segs.slice(0, first), ...out, ...segs.slice(first).filter((s) => !s.part)];
}

/** What a planned session contains – exercises, segments or stretches. */
export function ContentList({ content }: { content: Content }) {
  // Tap an exercise to see how it is done, without leaving the list.
  const [open, setOpen] = useState<number | null>(null);
  const row = (k: number, left: React.ReactNode, right: React.ReactNode, how: React.ReactNode) => (
    <li key={k} className="border-t border-rule">
      <button onClick={() => setOpen(open === k ? null : k)} aria-expanded={open === k} className="flex w-full items-center justify-between gap-4 py-4 text-left">
        <span className="flex items-baseline gap-4">{left}</span>
        <span className="flex shrink-0 items-center gap-2">{right}<ChevronDown size={16} className={`text-ink2 transition ${open === k ? 'rotate-180' : ''}`} aria-hidden="true" /></span>
      </button>
      {open === k && how}
    </li>
  );
  return (
    <ol>
      {content.kind === 'strength' && content.primer?.length ? (
        <li className="border-t border-rule py-4">
          <span className="block text-[17px] font-medium">Explosivstart{content.primerMin ? ` · cirka ${content.primerMin} min` : ''}</span>
          <span className="num mt-0.5 block text-[15px] leading-snug text-ink2">{content.primer.map((d) => `${d.name} ${d.sets} × ${d.reps}${d.sides ? ' per sida' : ''}`).join(' · ')}</span>
        </li>
      ) : null}
      {content.kind === 'strength' && content.items.map((it, i) => row(i,
        <><span className="num w-5 text-[14px] text-ink2">{i + 1}</span><span>
          <span className="block text-[17px] font-medium">{it.name}</span>
          {(it.aim || it.last) && (
            <span className="mt-0.5 block font-serif text-[15px] italic leading-snug text-ink2">
              {it.aim ? `Sikta på ${it.aim}` : ''}{it.aim && it.last ? ' · ' : ''}{it.last ? `senast ${it.last.replace(/^[^·]*· /, '')}` : ''}
            </span>
          )}
          {it.load && <span className="block text-[12px] leading-snug text-ink2">Ny startvikt: {it.load}</span>}
        </span></>,
        <span className="num text-[15px] text-ink2">{it.sets} × {it.reps[0]}{it.reps[1] !== it.reps[0] ? `–${it.reps[1]}` : ''}{it.unit === 'sek' ? ' s' : ''}</span>,
        <ExerciseHow module="gym" id={it.id} name={it.name} compact />,
      ))}
      {content.kind === 'run' && sprintRows(content.segments).map((s, i) => (
        <li key={i} className="flex items-baseline justify-between gap-4 border-t border-rule py-3">
          <span className={`text-[17px] ${s.effort === 'hårt' ? 'font-semibold' : ''}`}>{s.label}</span>
          <span className="num text-[15px] text-ink2">{s.info ?? fmtClock(s.seconds)}</span>
        </li>
      ))}
      {content.kind === 'mobility' && content.holds.map((h, i) => row(i,
        <span className="text-[17px] font-medium">{h.name}</span>,
        <span className="num text-[15px] text-ink2">{h.rounds > 1 ? `${h.rounds} × ` : ''}{h.seconds} s{h.sides === 2 ? ' / sida' : ''}</span>,
        <ExerciseHow module="mobility" id={h.id} name={h.name} compact />,
      ))}
      {content.kind === 'circuit' && content.items.map((x, i) => row(i,
        <><span className="num w-5 text-[14px] text-ink2">{i + 1}</span><span className="text-[17px] font-medium">{x.name}{x.label ? ` · ${x.label.toLowerCase()}` : ''}</span></>,
        <span className="num text-[15px] text-ink2">{x.seconds} s{x.sides ? ' (halva per sida)' : ''}{x.rest ? ` + ${x.rest} s vila` : ''}</span>,
        <AbHow id={x.id} />,
      ))}
      {content.kind === 'rest' && <li className="border-t border-rule py-4 text-[17px]">{content.text}</li>}
    </ol>
  );
}

/** What was actually done in a logged session. */
export function ResultList({ data }: { data?: LogData }) {
  if (!data) return null;
  if (data.kind === 'strength') {
    return (
      <ul>
        {data.primer && (
          <li className="border-t border-rule py-3">
            <div className="text-[17px] font-medium">Explosivstart</div>
            <div className="num text-[15px] text-ink2">{data.primer.done.filter((d) => d.sets).map((d) => `${DRILLS[d.id]?.name ?? d.id} ${d.sets} set`).join('  ·  ') || 'hoppades över'}</div>
          </li>
        )}
        {data.exercises.map((e) => (
          <li key={e.id} className="border-t border-rule py-3">
            <div className="text-[17px] font-medium">{e.name}</div>
            <div className="num text-[15px] text-ink2">{e.sets.map((s) => (s.kg ? `${fmtNum(s.kg)} × ${s.reps}` : `${s.reps}${e.unit === 'sek' ? ' s' : ''}`)).join('  ·  ')}</div>
          </li>
        ))}
      </ul>
    );
  }
  if (data.kind === 'run') return <p className="border-t border-rule py-3 text-[17px]">{data.distanceKm ? `${fmtNum(data.distanceKm)} km` : 'Ingen distans angiven'}{data.sprint ? ` · ${data.sprint.done} av ${data.sprint.reps} sprintar` : ''}</p>;
  if (data.kind === 'mobility') return <p className="border-t border-rule py-3 text-[17px]">{data.holdsDone} stretchar</p>;
  if (data.kind === 'circuit') return <p className="border-t border-rule py-3 text-[17px]">{data.done} av {data.total} övningar</p>;
  return <p className="border-t border-rule py-3 text-[17px]">{data.activity}</p>;
}

export function Meta({ s, className = '' }: { s: PlannedSession; className?: string }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[15px] text-ink2 ${className}`}>
      <span className="num font-medium text-ink">{s.minutes} min</span>
      <span aria-hidden="true">·</span><span>{s.summary}</span>
      <span aria-hidden="true">·</span><span>{s.module === 'rest' ? MODULE_NAME.rest.toLowerCase() : s.effort}</span>
    </div>
  );
}
