// The running level on the programme page (krav 2): the planned long run, which does not shrink by itself,
// a way to lower it, and – in Underhåll – the length of the easy run.
import { useState } from 'react';
import { useCtx } from '../../core/ctx';
import { saveProfile } from '../../core/db';
import { Segmented, color } from '../../shared/ui/kit';
import { runProgramId } from '../common';
import { RUN } from './config';
import { DISTANCE, easyMinutes, guard, runLevel } from './planner';
import { SprintSetting } from './sprintui';
import { programProgress, raceExcess, raceFit } from './race';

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
      {id === '5k' && <SprintSetting />}
      {id in DISTANCE && <RaceSection />}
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

/** Krav 5: the race date, whether the plan fits, and what to do when it does not. */
function RaceSection() {
  const ctx = useCtx();
  const [date, setDate] = useState('');
  if (!ctx) return null;
  const p = ctx.profile;
  const e = p.enrollments.run!;
  const set = (patch: Partial<typeof e>) => void saveProfile({ ...p, enrollments: { ...p.enrollments, run: { ...e, ...patch } } });
  const { index, repeats } = programProgress(p, ctx.logs, ctx.now);
  const f = raceFit(p, ctx.logs, ctx.now);
  const shorter = ({ '20k': '15k', '15k': '10k', '10k': '5k' } as Record<string, string>)[e.programId];
  const btn = 'inline-flex min-h-[40px] items-center rounded-full border border-line px-4 text-[14px] font-medium';
  return (
    <div className="mt-4">
      <div className="text-[14px] font-medium">Loppet</div>
      {repeats >= 2 && (
        <p className="mt-1 text-[14px] leading-snug">Vecka {index + 1} har inte blivit klar två veckor i rad. <button onClick={() => set({ back: [...(e.back ?? []), new Date().toISOString()] })} className="underline underline-offset-4">Gå tillbaka en vecka</button></p>
      )}
      {e.raceDate && f && f.weeksLeft !== null ? (
        <>
          <p className="mt-1 text-[14px] leading-snug text-ink2">
            {new Date(e.raceDate).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long' })}, om {f.weeksLeft} {f.weeksLeft === 1 ? 'vecka' : 'veckor'}. Programmet behöver {f.weeksNeeded} till. Loppet tar cirka {f.raceMin} min i ditt lugna tempo.
          </p>
          {f.behind > 0 && (
            <div className="mt-2 rounded-2xl px-4 py-3" style={{ border: `2px solid ${color('run', 0.5)}` }}>
              <p className="text-[15px] leading-snug">Du ligger {f.behind} {f.behind === 1 ? 'vecka' : 'veckor'} efter planen.{e.raceAccepted ? ` Du har valt att springa ändå: loppet blir cirka +${raceExcess(f)} % mot ditt längsta pass.` : ''}</p>
              {!e.raceAccepted && raceExcess(f) > (RUN.race.warn - 1) * 100 && <p className="mt-1 text-[14px] leading-snug">Loppet skulle bli cirka +{raceExcess(f)} % längre än ditt längsta pass. Det avråder appen från – risken för skada ökar ju större språnget är.</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                {shorter && <button className={btn} onClick={() => void saveProfile({ ...p, goals: { ...p.goals, run: shorter as typeof p.goals.run }, enrollments: { ...p.enrollments, run: { programId: shorter, startedAt: new Date().toISOString(), raceDate: e.raceDate } } })}>Kortare distans</button>}
                {!e.raceAccepted && <button className={btn} onClick={() => set({ raceAccepted: true })}>Fortsätt ändå (cirka +{raceExcess(f)} %)</button>}
              </div>
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input type="date" value={date} onChange={(x) => setDate(x.target.value)} aria-label="Nytt loppdatum" className="h-10 rounded-xl bg-ink/[0.06] px-3 text-[14px]" />
            <button className={btn} disabled={!date} onClick={() => { set({ raceDate: date, raceAccepted: false }); setDate(''); }}>{f.behind > 0 ? 'Senare lopp' : 'Byt datum'}</button>
            <button className={btn} onClick={() => set({ raceDate: undefined, raceAccepted: undefined })}>Inget datum</button>
          </div>
        </>
      ) : (
        <div className="mt-1">
          <p className="text-[14px] leading-snug text-ink2">Utan datum går programmet vidare i sin egen takt: nästa vecka börjar när veckans långpass är gjort.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input type="date" value={date} onChange={(x) => setDate(x.target.value)} aria-label="Loppdatum" className="h-10 rounded-xl bg-ink/[0.06] px-3 text-[14px]" />
            <button className={btn} disabled={!date} onClick={() => { set({ raceDate: date }); setDate(''); }}>Sätt loppdatum</button>
          </div>
        </div>
      )}
    </div>
  );
}
