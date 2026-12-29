// The sprint part on screen: what today's sprints are, why, when to stop, and a way to run a plain easy run instead.
import { useCtx } from '../../core/ctx';
import { saveProfile, setActive, useActive } from '../../core/db';
import { fmtClock } from '../../core/format';
import type { PlannedSession } from '../../core/types';
import { Segmented, color } from '../../shared/ui/kit';
import { easy, guard } from './planner';
import { SPRINT_CARE, SPRINT_STOP, dayKey, sprintOn, sprintStep, stepText } from './sprint';

const btn = 'inline-flex min-h-[44px] items-center rounded-full border border-line px-4 text-[14px] font-medium';

/** On the session card: the sprints in short, and the choice to run easy today (slippery, tired legs). */
export function SprintBox({ s }: { s: PlannedSession }) {
  const ctx = useCtx();
  if (!ctx) return null;
  const p = ctx.profile, today = dayKey(new Date());
  if (!s.sprint) {
    // The choice can be taken back the same day.
    if (s.type !== 'easy' || p.sprintSkip !== today || !sprintStep(p, ctx.logs, ctx.now)) return null;
    return <div className="mt-3"><button className={btn} onClick={() => { const { sprintSkip: _, ...rest } = p; void saveProfile(rest); }}>Ångra – kör med sprint</button></div>;
  }
  const x = s.sprint;
  return (
    <div className="mt-4 rounded-2xl px-4 py-3" style={{ background: color('run', 0.1) }}>
      <dl className="num grid grid-cols-2 gap-x-4 gap-y-2 text-[15px]">
        {([['Sprint', x.what], ['Ansträngning', x.pct], ['Vila', `${fmtClock(x.rest)} gång`], ['Tid', `${x.runMin} min löpning, ${s.minutes} min totalt`]] as const).map(([k, v]) => (
          <div key={k}><dt className="text-[13px] text-ink2">{k}</dt><dd className="font-medium leading-snug">{v}</dd></div>
        ))}
      </dl>
      <p className="mt-3 text-[14px] leading-snug">Gå på känsla, inte på tempo. {SPRINT_STOP}</p>
      <p className="mt-2 text-[13px] leading-snug text-ink2">{SPRINT_CARE}</p>
      <button className={`${btn} mt-3`} onClick={() => void saveProfile({ ...p, sprintSkip: today })}>Halt eller tunga ben? Kör vanligt lugnt pass</button>
    </div>
  );
}

/** In the player before the start: the same choice for the session already opened. */
export function PlainInstead({ plan }: { plan: PlannedSession }) {
  const ctx = useCtx();
  const active = useActive();
  if (!plan.sprint || !ctx || !active) return null;
  const plain = async () => {
    await saveProfile({ ...ctx.profile, sprintSkip: dayKey(new Date()) });
    await setActive({ ...active, plan: easy(plan.sprint!.runMin, guard(ctx.profile, ctx.logs, ctx.now)) });
  };
  return (
    <>
      <p className="mb-3 px-1 text-[13px] leading-snug" style={{ color: 'rgb(var(--onpillar) / 0.72)' }}>{SPRINT_CARE}</p>
      <button onClick={plain} className="mb-3 min-h-[48px] rounded-2xl px-4 text-left text-[15px] font-medium" style={{ border: '1.5px solid rgb(var(--onpillar) / 0.4)' }}>Halt eller tunga ben? Kör vanligt lugnt pass</button>
    </>
  );
}

/** Löpning → Program: the switch, and where you are. */
export function SprintSetting() {
  const ctx = useCtx();
  if (!ctx) return null;
  const p = ctx.profile, on = sprintOn(p);
  const st = sprintStep(p, ctx.logs, ctx.now);
  const set = (v: string) => { const { sprint: _, ...rest } = p; void saveProfile(v === 'on' ? rest : { ...rest, sprint: false }); };
  return (
    <div className="mt-4">
      <div className="text-[14px] font-medium">Sprint i det lugna passet</div>
      <p className="mt-1 text-[13px] leading-snug text-ink2">
        {!on ? 'Av: det lugna passet är helt lugnt.' : st ? `Nästa: ${stepText(st)}, ${st.pct} av max. ${st.label}. ` : 'Börjar vecka 6 med korta stegringslopp. '}
        {on && 'Samma löptid som förut. Gångvilan gör passet upp till en kvart längre i fas 2 och 3.'}
      </p>
      <div className="mt-2"><Segmented label="Sprint i det lugna passet" value={on ? 'on' : 'off'} onChange={set} options={[{ value: 'on', label: 'På' }, { value: 'off', label: 'Av' }]} /></div>
    </div>
  );
}
