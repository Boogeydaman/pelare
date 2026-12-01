// Month calendar with a dot per pillar trained that day. Tap a day to see its sessions.
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { fmtDate, isSameDay, weekStart } from '../../core/format';
import type { LogModule, SessionLog } from '../../core/types';
import { IconButton, MODULE_NAME, color } from './kit';

const LETTERS = ['M', 'T', 'O', 'T', 'F', 'L', 'S'];

export function MonthCalendar({ logs, now, kind }: { logs: SessionLog[]; now: Date; kind?: LogModule }) {
  const [offset, setOffset] = useState(0); // months back
  const [day, setDay] = useState<Date | null>(null);
  const month = new Date(now.getFullYear(), now.getMonth() - offset, 1);
  const first = weekStart(month);
  const days = Array.from({ length: 42 }, (_, i) => new Date(first.getTime() + i * 864e5));
  const lastRow = days.findIndex((d, i) => i % 7 === 0 && d.getMonth() !== month.getMonth() && d > month);
  const cells = lastRow > 0 ? days.slice(0, lastRow) : days;
  const on = (d: Date) => logs.filter((l) => isSameDay(l.startedAt, d));
  const kinds = (d: Date) => [...new Set(on(d).map((l) => l.module))] as LogModule[];
  const inMonth = logs.filter((l) => { const t = new Date(l.startedAt); return t.getMonth() === month.getMonth() && t.getFullYear() === month.getFullYear(); });
  const trainedDays = new Set(inMonth.map((l) => new Date(l.startedAt).toDateString())).size;
  const picked = day ? on(day) : [];

  return (
    <div>
      <div className="mb-3 flex items-center justify-between">
        <IconButton ariaLabel="Föregående månad" onClick={() => { setOffset(offset + 1); setDay(null); }}><ChevronLeft size={20} /></IconButton>
        <div className="text-center">
          <div className="text-[17px] font-medium">{month.toLocaleDateString('sv-SE', { month: 'long', year: 'numeric' })}</div>
          <div className="num text-[13px] text-ink2">{inMonth.length} pass · {trainedDays} dagar</div>
        </div>
        <IconButton ariaLabel="Nästa månad" onClick={() => { setOffset(Math.max(0, offset - 1)); setDay(null); }} className={offset === 0 ? 'invisible' : ''}><ChevronRight size={20} /></IconButton>
      </div>
      <div className="grid grid-cols-7 gap-y-1 text-center">
        {LETTERS.map((l, i) => <div key={i} className="pb-1 text-[12px] text-ink2">{l}</div>)}
        {cells.map((d, i) => {
          const isIn = d.getMonth() === month.getMonth();
          const k = isIn ? kinds(d) : [];
          const today = isSameDay(d, now);
          const sel = day && isSameDay(d, day);
          return (
            <button key={i} disabled={!isIn || !k.length} onClick={() => setDay(sel ? null : d)}
              className="flex flex-col items-center gap-1 py-1" aria-label={`${fmtDate(d)}${k.length ? ': ' + k.map((x) => MODULE_NAME[x]).join(', ') : ''}`}>
              <span className={`num flex h-8 w-8 items-center justify-center rounded-full text-[13px] ${!isIn ? 'text-ink2/30' : sel ? 'bg-ink text-paper' : today ? 'ring-1 ring-ink' : k.length ? 'font-semibold' : ''}`}
                style={!sel && k.length && kind ? { background: color(kind, 0.18) } : undefined}>{d.getDate()}</span>
              <span className="flex h-1.5 gap-0.5">{(kind ? [] : k).map((x) => <span key={x} className="h-1.5 w-1.5 rounded-full" style={{ background: color(x) }} />)}</span>
            </button>
          );
        })}
      </div>
      {day && (
        <ul className="mt-2">
          {picked.map((l) => (
            <li key={l.id}>
              <Link to={`/logg/${l.id}`} className="flex min-h-[48px] items-center justify-between gap-3 border-t border-rule text-[15px]">
                <span className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: color(l.module) }} aria-hidden="true" />{l.title}</span>
                <span className="num text-ink2">{l.minutes} min</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
