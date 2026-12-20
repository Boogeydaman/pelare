// Krav 3 on screen: "Ont någonstans?" in the day form, and the question the morning after a run that hurt.
import { useCtx } from '../../core/ctx';
import { saveCheckin } from '../../core/db';
import type { Pain } from '../../core/types';
import { Segmented, color } from '../../shared/ui/kit';
import { PAIN_SPOTS, askTrend, spotName } from './pain';

const chip = (on: boolean) => `min-h-[40px] rounded-xl px-3 text-[14px] font-medium ${on ? 'bg-ink text-paper' : 'bg-ink/[0.06]'}`;

/** Where and how much it hurts, 0–10. Undefined = no. */
export function PainFields({ value, onChange, compact, label = 'Ont någonstans?', after }: { value?: Pain; onChange: (p: Pain | undefined) => void; compact?: boolean; label?: string; after?: boolean }) {
  return (
    <div>
      <div className={`mb-2 text-ink2 ${compact ? 'text-[13px]' : 'text-[14px]'}`}>{label}</div>
      <Segmented label="Ont någonstans" value={value ? 'ja' : 'nej'} onChange={(v) => onChange(v === 'ja' ? value ?? { spot: 'annat', level: 2 } : undefined)}
        options={[{ value: 'nej', label: 'Nej' }, { value: 'ja', label: 'Ja' }]} />
      {value && (
        <div className="mt-3">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Var gör det ont?">
            {PAIN_SPOTS.map((s) => <button key={s.value} onClick={() => onChange({ ...value, spot: s.value })} aria-pressed={value.spot === s.value} className={chip(value.spot === s.value)}>{s.label}</button>)}
          </div>
          <div className="mb-2 mt-3 text-[13px] text-ink2">Hur ont, 0–10?</div>
          <div className="grid grid-cols-5 gap-2" role="group" aria-label="Hur ont">
            {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <button key={n} onClick={() => onChange({ ...value, level: n })} aria-pressed={value.level === n} className={`num h-11 ${chip(value.level === n)}`}>{n}</button>)}
          </div>
          <p className="mt-2 text-[13px] text-ink2">
            {after ? (value.level <= 3 ? 'Upp till 3 är okej om det har lagt sig till i morgon bitti – appen frågar då.' : 'Nästa löppass anpassas efter hur det känns i morgon. Svara på frågan i incheckningen.')
              : value.level <= 3 ? 'Upp till 3 går bra att springa på – känn efter i morgon bitti.' : value.level <= 5 ? 'Cykel eller crosstrainer i stället för löpning i dag.' : 'Ingen löpning i dag. Är det så här ont – kontakta vården eller en fysioterapeut.'}
          </p>
        </div>
      )}
    </div>
  );
}

/** The morning after a run that hurt: better, the same or worse than right after? */
export function PainTrendCard() {
  const ctx = useCtx();
  const last = ctx ? askTrend(ctx) : null;
  if (!ctx || !last) return null;
  const set = (painTrend: 'battre' | 'lika' | 'varre') => void saveCheckin({ ...ctx.checkin, painTrend });
  return (
    <section className="mt-6 rounded-[24px] px-5 py-4" style={{ border: `2px solid ${color('run', 0.5)}` }}>
      <div className="text-[13px] font-medium" style={{ color: color('run') }}>Efter förra löppasset</div>
      <p className="mt-1 text-[15px] leading-snug">Det gjorde ont {last.pain} av 10{last.painSpot ? ` i ${spotName(last.painSpot)}` : ''} under passet. Hur känns det nu jämfört med efter passet?</p>
      <div className="mt-3 flex gap-2">
        {([['battre', 'Bättre'], ['lika', 'Lika'], ['varre', 'Värre']] as const).map(([v, t]) => (
          <button key={v} onClick={() => set(v)} className="min-h-[44px] flex-1 rounded-full text-[15px] font-medium" style={{ border: `1.5px solid ${color('run', 0.5)}` }}>{t}</button>
        ))}
      </div>
    </section>
  );
}
