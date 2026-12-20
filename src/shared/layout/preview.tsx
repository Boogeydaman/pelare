// The day form (feeling, time, place) as shared controls, and a preview of a session for another day form –
// so you can see what changes before you start, or plan ahead.
import { useMemo, useState } from 'react';
import { saveCheckin } from '../../core/db';
import type { CheckIn, PlannedSession } from '../../core/types';
import { MODULE } from '../../modules/registry';
import type { ModuleCtx } from '../../modules/types';
import { Segmented } from '../ui/kit';
import { ContentList, Meta } from './content';
import { PainFields } from '../../modules/run/painui';

export type DayForm = Pick<CheckIn, 'feeling' | 'minutes' | 'place' | 'pain'>;

export function DayFormFields({ value, onChange, compact }: { value: DayForm; onChange: (p: Partial<DayForm>) => void; compact?: boolean }) {
  const label = (t: string) => <div className={`mb-2 text-ink2 ${compact ? 'text-[13px]' : 'text-[14px]'}`}>{t}</div>;
  return (
    <div className={`flex flex-col ${compact ? 'gap-4' : 'gap-6'}`}>
      <div>{label('Hur känns kroppen?')}
        <Segmented label="Känsla" value={value.feeling} onChange={(v) => onChange({ feeling: v })}
          options={[{ value: 'pigg', label: 'Pigg' }, { value: 'okej', label: 'Okej' }, { value: 'trott', label: 'Trött' }, { value: 'sjuk', label: 'Sjuk' }]} />
      </div>
      <PainFields compact={compact} value={value.pain} onChange={(pain) => onChange({ pain })} />
      <div>{label('Hur mycket tid har du?')}
        <Segmented label="Tid" value={value.minutes} onChange={(v) => onChange({ minutes: v })} options={[20, 30, 45, 60, 90].map((n) => ({ value: n, label: String(n) }))} />
      </div>
      <div>{label('Var tränar du?')}
        <Segmented label="Plats" value={value.place} onChange={(v) => onChange({ place: v })}
          options={[{ value: 'gym', label: 'Gym' }, { value: 'home', label: 'Hemma' }, { value: 'travel', label: 'På resa' }]} />
      </div>
    </div>
  );
}

export const saveDayForm = (ctx: ModuleCtx, f: Partial<DayForm>) => saveCheckin({ ...ctx.checkin, ...f });

/**
 * "Visa passet" with a preview: change time, feeling or place and see the session the module would plan
 * for that – fewer sets and exercises with less time, lighter when tired, other exercises at home.
 * "Använd i dag" saves it as today's day form.
 */
export function SessionPreview({ session, ctx }: { session: PlannedSession; ctx: ModuleCtx }) {
  const [draft, setDraft] = useState<DayForm>({ feeling: ctx.checkin.feeling, minutes: ctx.checkin.minutes, place: ctx.checkin.place });
  const changed = draft.feeling !== ctx.checkin.feeling || draft.minutes !== ctx.checkin.minutes || draft.place !== ctx.checkin.place;
  const m = session.module === 'rest' ? undefined : MODULE[session.module];
  const shown = useMemo(() => (changed && m ? m.nextSession({ ...ctx, checkin: { ...ctx.checkin, ...draft } }) : session), [changed, m, ctx, draft, session]);
  return (
    <div>
      {m && (
        <details className="mb-4 rounded-2xl bg-ink/[0.05] px-4 py-3">
          <summary className="cursor-pointer list-none text-[14px]">
            <span className="font-medium">Anpassat efter din dag:</span> <span className="text-ink2">{({ pigg: 'pigg', okej: 'okej', trott: 'trött', sjuk: 'sjuk' } as const)[draft.feeling]} · {draft.minutes} min · {draft.place === 'gym' ? 'på gym' : draft.place === 'home' ? 'hemma' : 'på resa'}</span>
            <span className="block text-[13px] text-ink2 underline underline-offset-4">Se hur passet blir med annan tid eller dagsform</span>
          </summary>
          <div className="mt-3">
            <DayFormFields compact value={draft} onChange={(p) => setDraft({ ...draft, ...p })} />
            <p className="mt-3 text-[13px] leading-snug text-ink2">Mindre tid ger kortare vila och färre set eller övningar. Trött ger ett lugnare pass. Hemma och på resa byts övningarna mot det du har.</p>
            {changed && (
              <button onClick={() => saveDayForm(ctx, draft)} className="mt-3 h-11 w-full rounded-full bg-ink text-[15px] font-semibold text-paper">Använd för i dag</button>
            )}
          </div>
        </details>
      )}
      <Meta s={shown} className="mb-4" />
      <ContentList content={shown.content} />
    </div>
  );
}
