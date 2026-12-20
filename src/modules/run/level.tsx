// The running level on the programme page (krav 2): the planned long run, which does not shrink by itself,
// a way to lower it, and – in Underhåll – the length of the easy run.
import { useCtx } from '../../core/ctx';
import { saveProfile } from '../../core/db';
import { Segmented, color } from '../../shared/ui/kit';
import { runProgramId } from '../common';
import { RUN } from './config';
import { easyMinutes, guard, runLevel } from './planner';

export function RunLevelSetting() {
  const ctx = useCtx();
  if (!ctx) return null;
  const id = runProgramId(ctx.profile);
  if (id === 'walk' || id === 'start') return null;
  const p = ctx.profile;
  const lv = runLevel(p, ctx.logs, ctx.now);
  const g = guard(p, ctx.logs, ctx.now);
  const lower = () => void saveProfile({ ...p, runDrops: [...(p.runDrops ?? []), new Date().toISOString()] });
  const lengths = [20, 30, 40, 50, 60];
  const chosen = p.runEasyMin ?? Math.round(easyMinutes(ctx, g) / 10) * 10;
  return (
    <section className="mt-6 rounded-[24px] px-5 py-4" style={{ background: color('run', 0.08) }}>
      <div className="text-[13px] font-medium" style={{ color: color('run') }}>Din nivå</div>
      {lv === null ? (
        <p className="mt-1 text-[14px] leading-snug text-ink2">Nivån räknas fram när appen har sett dina första pass.</p>
      ) : (
        <>
          <p className="mt-1 text-[14px] leading-snug text-ink2">
            Långpasset: {Math.min(lv, id === '5k' ? RUN.long5k : lv)} min löpning. Lugna rundor är 70 % av det. Nivån krymper inte av sig själv – bara efter ett uppehåll på minst {RUN.breakDays} dagar, sjukdom eller smärta, eller om du sänker den. Skadevakten bestämmer ändå hur långt ett enskilt pass får vara: just nu högst {g.maxMin} min löpning.
          </p>
          <button onClick={lower} className="mt-3 inline-flex min-h-[40px] items-center rounded-full border border-line px-4 text-[14px] font-medium">Sänk nivån 20 %</button>
        </>
      )}
      {id === 'maintain' && (
        <div className="mt-4">
          <div className="text-[14px] font-medium">Din lugna runda</div>
          <p className="mt-1 text-[13px] text-ink2">Den andra veckans pass har lite fart: stegringar, 4 × 2 min eller tempo, i tur och ordning.</p>
          <div className="mt-2">
            <Segmented label="Lugn runda, minuter" value={String(lengths.includes(chosen) ? chosen : 30)} onChange={(v) => void saveProfile({ ...p, runEasyMin: Number(v) })}
              options={lengths.map((m) => ({ value: String(m), label: `${m}` }))} />
          </div>
        </div>
      )}
    </section>
  );
}
