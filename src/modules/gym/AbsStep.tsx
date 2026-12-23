// The last question of every session: "Vill du köra ett magpass?" – on a yes, crunches in the cable (with
// weight) and leg raises in the gym player.
import type { LogData, PlannedSession } from '../../core/types';
import { fmtDate, fmtNum } from '../../core/format';
import { Dim, ON_DIM, OnButton } from '../../shared/player/parts';
import type { ModuleCtx } from '../types';
import { absPlan, absStatus } from './finisher';
import { GymPlayer } from './Player';

interface Props {
  ctx: ModuleCtx;
  /** What the session just done held, for the week's sets. */
  done?: LogData;
  running?: { plan: PlannedSession; startedAt: number };
  onStart: (plan: PlannedSession) => void;
  onProgress: (p: number) => void;
  onDone: (result?: LogData) => void;
}
export const absKey = (r: { plan: PlannedSession; startedAt: number }) => `${r.plan.id}:${r.startedAt}`;

export function AbsStep({ ctx, done, running, onStart, onProgress, onDone }: Props) {
  if (running) return <GymPlayer plan={running.plan} storageKey={absKey(running)} onProgress={onProgress} onFinish={onDone} />;
  const plan = absPlan(ctx, done);
  const s = absStatus(ctx, done);
  const items = plan.content.kind === 'strength' ? plan.content.items : [];
  return (
    <div className="fade flex flex-1 flex-col">
      <Dim>Sista frågan</Dim>
      <h1 className="mt-2 font-serif text-title">Vill du köra ett magpass?</h1>
      <Dim className="mt-2 text-[15px] leading-snug">
        {s.today ? 'Du har redan tränat magen i dagens pass. ' : s.last ? `Magen tränades senast ${fmtDate(s.last)}. ` : ''}
        {s.sets >= s.goal ? `Veckans mål på ${fmtNum(s.goal)} set är nått, så det här är extra.` : `${fmtNum(s.sets)} av ${fmtNum(s.goal)} set för magen de senaste sju dagarna.`}
      </Dim>
      <div className="mt-5 rounded-2xl px-5 py-2" style={{ background: 'rgb(var(--onpillar) / 0.12)' }}>
        {items.map((i) => (
          <div key={i.id} className="py-2">
            <div className="text-[20px] font-semibold leading-snug">{i.name}</div>
            <div className="num text-[15px]" style={{ color: ON_DIM }}>{i.sets} × {i.reps[0]}–{i.reps[1]}{i.unit === 'sek' ? ' s' : ''}{i.kg ? ` · ${fmtNum(i.kg)} kg` : ''}</div>
          </div>
        ))}
        <div className="num pb-2 text-[14px]" style={{ color: ON_DIM }}>Cirka {plan.minutes} min</div>
      </div>
      <div className="mt-auto flex flex-col gap-3 pt-6">
        <OnButton onClick={() => onStart(plan)}>Ja, kör magpass</OnButton>
        <OnButton ghost onClick={() => onDone()}>Inte i dag</OnButton>
      </div>
    </div>
  );
}
