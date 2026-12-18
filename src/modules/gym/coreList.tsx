// Krav 3: your core list for A/B/C – 17 exercises that stay for a block of 8–12 weeks so they can progress.
// Swap one for the rest of the block here; a swap inside a session never changes the list. When the block
// is over, 1–3 isolation exercises are suggested for a change, and a new block starts.
import { useState } from 'react';
import { useCtx } from '../../core/ctx';
import { saveProfile } from '../../core/db';
import type { GymBlock } from '../../core/types';
import { Sheet, color } from '../../shared/ui/kit';
import { CORE_DAYS, BLOCK_WEEKS, type CoreDay } from './config';
import { EX, MUSCLE_NAME, type Exercise } from './exercises';
import { abcMode, blockOver, blockWeek, coreBlock, equipmentAt, plateauAt, history, similar, suggestOrder, suggestable } from './planner';

export function CoreList() {
  const ctx = useCtx();
  const [pick, setPick] = useState<string | null>(null);
  if (!ctx || !abcMode(ctx.profile)) return null;
  const p = ctx.profile;
  const block = coreBlock(p);
  const ids = new Set(CORE_DAYS.flatMap((d) => block.days[d].map((s) => s.ex)));
  const eq = equipmentAt(p, 'gym');
  const alternatives = (id: string): Exercise[] => {
    const ex = EX[id];
    return similar(id, eq).filter((e) => !ids.has(e.id) && e.compound === ex.compound && e.primary[0] === ex.primary[0] && suggestable(e, p) && e.unit !== 'sek').sort(suggestOrder(ctx.logs)).slice(0, 6);
  };
  const save = (b: GymBlock) => { void saveProfile({ ...p, gymBlock: b }); };
  const swap = (from: string, to: string) => {
    const days = Object.fromEntries(CORE_DAYS.map((d) => [d, block.days[d].map((s) => (s.ex === from ? { ...s, ex: to } : s))])) as GymBlock['days'];
    save({ ...block, days });
    setPick(null);
  };
  const over = blockOver(p, ctx.now);
  // At a block change: 1–3 isolation exercises to swap – those that stood still first, then the most done.
  const suggest = over ? [...ids].filter((id) => EX[id] && !EX[id].compound)
    .map((id) => ({ id, flat: EX[id].step > 0 && plateauAt(history(ctx.logs, id)), n: history(ctx.logs, id).length, to: alternatives(id)[0] }))
    .filter((x) => x.to).sort((a, b) => Number(b.flat) - Number(a.flat) || b.n - a.n).slice(0, 3) : [];
  return (
    <section className="mt-6 rounded-[24px] px-5 py-4" style={{ background: color('gym', 0.08) }}>
      <div className="text-[13px] font-medium" style={{ color: color('gym') }}>Din kärnlista · vecka {Math.min(blockWeek(p, ctx.now), BLOCK_WEEKS)} av {BLOCK_WEEKS}</div>
      <p className="mt-1 text-[14px] leading-snug text-ink2">Samma {ids.size} övningar hela blocket, så att varje övning kommer tillbaka och kan öka. Tryck på en övning för att byta den resten av blocket – byten under ett pass ändrar inte listan.</p>
      {over && (
        <div className="mt-3 rounded-2xl border-2 px-4 py-3" style={{ borderColor: color('gym', 0.5) }}>
          <div className="text-[15px] font-semibold">Blocket är klart – dags för ett nytt</div>
          <p className="mt-1 text-[14px] leading-snug">Basövningarna stannar. Byt gärna några isoleringsövningar – en ny vinkel ger ny stimulans.</p>
          <ul className="mt-2">
            {suggest.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-3 border-t border-rule py-2 text-[14px]">
                <span>{EX[x.id].name} → {x.to.name}{x.flat ? ' (stått still)' : ''}</span>
                <button onClick={() => swap(x.id, x.to.id)} className="shrink-0 font-semibold underline underline-offset-4">Byt</button>
              </li>
            ))}
          </ul>
          <button onClick={() => save({ ...block, startedAt: new Date().toISOString() })}
            className="mt-2 flex h-11 w-full items-center justify-center rounded-full text-[15px] font-semibold" style={{ background: color('gym'), color: 'rgb(var(--onpillar))' }}>
            Starta nytt block
          </button>
        </div>
      )}
      {CORE_DAYS.map((d: CoreDay) => (
        <div key={d} className="mt-3">
          <div className="text-[13px] font-semibold uppercase tracking-[0.08em] text-ink2">Pass {d}</div>
          <ul>
            {block.days[d].map((s, k) => (
              <li key={`${d}${k}`}>
                <button onClick={() => setPick(s.ex)} className="flex w-full items-center justify-between gap-3 border-t border-rule py-2 text-left text-[15px]">
                  <span>{EX[s.ex]?.name ?? s.ex}{s.pair !== undefined ? <span className="ml-2 text-[12px] text-ink2">superset {s.pair}</span> : null}</span>
                  <span className="num shrink-0 text-[13px] text-ink2">{s.sets} set</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <Sheet open={!!pick} onClose={() => setPick(null)} title={pick ? `Byt ${EX[pick]?.name.toLowerCase()}` : ''}>
        {pick && (
          <>
            <p className="mb-2 text-[14px] text-ink2">Samma huvudmuskel ({MUSCLE_NAME[EX[pick].primary[0]].toLowerCase()}). Bytet gäller resten av blocket, i alla pass där övningen finns.</p>
            <ul className="pb-6">
              {alternatives(pick).map((e) => (
                <li key={e.id}>
                  <button onClick={() => swap(pick, e.id)} className="flex min-h-[52px] w-full items-center justify-between border-t border-rule py-2 text-left text-[16px]">
                    <span>{e.name}</span>
                  </button>
                </li>
              ))}
              {!alternatives(pick).length && <li className="py-2 text-[15px] text-ink2">Ingen likvärdig övning med utrustningen på gymmet.</li>}
            </ul>
          </>
        )}
      </Sheet>
    </section>
  );
}
