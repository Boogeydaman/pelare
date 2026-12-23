// Krav 9 and 7b on screen: the weekly check-in (≤30 s, skippable), and the deload suggestion.
import { useState } from 'react';
import { useCtx } from '../../core/ctx';
import { saveProfile, saveTest, saveWeekly, uid } from '../../core/db';
import type { WeeklyCheck } from '../../core/types';
import { NumberInput, parseNum } from '../../shared/ui/fields';
import { Segmented, color } from '../../shared/ui/kit';
import { weekKey } from '../common';
import { JUMP, acceptDeload, declineDeload, deloadSignal, weeklyDone } from './body';
import { deloadWeek } from './planner';
import { explosiveOn } from './primer';

const MEASURES: [string, string][] = [['waist', 'Midja'], ['arm', 'Överarm'], ['thigh', 'Lår']];
const card = 'mt-4 rounded-[24px] px-5 py-4';
const btn = 'flex h-11 flex-1 items-center justify-center rounded-full text-[15px] font-semibold';

export function WeeklyCheckin() {
  const ctx = useCtx();
  const [sleep, setSleep] = useState<WeeklyCheck['sleep'] | null>(null);
  const [m, setM] = useState<Record<string, string>>({});
  const [more, setMore] = useState(false);
  if (!ctx || !ctx.profile.enrollments.gym || ctx.profile.enrollments.gym.programId === 'hip_rehab' || weeklyDone(ctx.weekly, ctx.now)) return null;
  const measuredLately = ctx.tests.some((t) => t.testId === 'waist' && ctx.now.getTime() - new Date(t.date).getTime() < 28 * 864e5);
  // The broad jump only for those who get the jumps (not with a hip replacement).
  const jumpedLately = !explosiveOn(ctx.profile, ctx.now) || !!ctx.profile.rehab || ctx.tests.some((t) => t.testId === JUMP && ctx.now.getTime() - new Date(t.date).getTime() < 28 * 864e5);
  const save = async (skipped: boolean) => {
    const at = new Date().toISOString();
    const entry: WeeklyCheck = { week: weekKey(ctx.now), at, ...(skipped ? { skipped: true } : (sleep ? { sleep } : {})) };
    if (!skipped) {
      for (const [id] of MEASURES) { const v = parseNum(m[id] ?? ''); if (v && v > 5 && v < 250) await saveTest({ id: uid(), module: 'gym', testId: id, value: Math.round(v * 10) / 10, unit: 'cm', date: at }); }
      const j = parseNum(m[JUMP] ?? '');
      if (j && j >= 30 && j <= 400) await saveTest({ id: uid(), module: 'gym', testId: JUMP, value: Math.round(j), unit: 'cm', date: at });
    }
    await saveWeekly([entry, ...(ctx.weekly ?? []).filter((x) => x.week !== entry.week)].slice(0, 104));
  };
  return (
    <section className={card} style={{ background: color('gym', 0.08) }}>
      <div className="text-[13px] font-medium" style={{ color: color('gym') }}>Veckans incheckning</div>
      <div className="mt-2 text-[16px]">Hur har du sovit senaste veckan?</div>
      <div className="mt-2"><Segmented label="Sömn" value={sleep ?? ('' as WeeklyCheck['sleep'] & string)} onChange={(v) => setSleep(v)} options={[{ value: 'bra', label: 'Bra' }, { value: 'okej', label: 'Okej' }, { value: 'dålig', label: 'Dålig' }]} /></div>
      {!measuredLately && (
        more ? (
          <div className="mt-3">
            <div className="text-[13px] text-ink2">Mått, en gång i månaden – mät på samma ställe varje gång.</div>
            {MEASURES.map(([id, label]) => (
              <div key={id} className="mt-2 flex items-center justify-between gap-3"><span className="text-[15px]">{label}</span><NumberInput value={m[id] ?? ''} onChange={(v) => setM({ ...m, [id]: v })} unit="cm" decimal ariaLabel={`${label} i centimeter`} /></div>
            ))}
            {!jumpedLately && (
              <div className="mt-2 flex items-center justify-between gap-3"><span className="text-[15px] leading-tight">Längdhopp jämfota<span className="block text-[12px] text-ink2">Bästa av tre</span></span><NumberInput value={m[JUMP] ?? ''} onChange={(v) => setM({ ...m, [JUMP]: v })} unit="cm" ariaLabel="Längdhopp jämfota i centimeter" /></div>
            )}
          </div>
        ) : <button onClick={() => setMore(true)} className="mt-3 text-[14px] font-medium underline underline-offset-4">Lägg till mått (valfritt)</button>
      )}
      <div className="mt-4 flex gap-2">
        <button onClick={() => save(true)} className={btn} style={{ border: `1.5px solid ${color('gym', 0.5)}` }}>Hoppa över</button>
        <button onClick={() => save(false)} className={btn} style={{ background: color('gym'), color: 'rgb(var(--onpillar))' }}>Spara</button>
      </div>
    </section>
  );
}

export function DeloadCard() {
  const ctx = useCtx();
  if (!ctx) return null;
  if (deloadWeek(ctx).on) {
    return (
      <section className={card} style={{ background: color('gym', 0.08) }}>
        <div className="text-[13px] font-medium" style={{ color: color('gym') }}>Deloadvecka</div>
        <p className="mt-1 text-[15px] leading-snug">Sju dagar med halva seten, samma vikt och reps i botten av intervallet. Tröttheten släpper – efteråt är du starkare.</p>
      </section>
    );
  }
  const s = deloadSignal(ctx);
  if (!s) return null;
  return (
    <section className={card} style={{ border: `2px solid ${color('gym', 0.5)}` }}>
      <div className="text-[13px] font-medium" style={{ color: color('gym') }}>Dags för en lättare vecka?</div>
      <p className="mt-1 text-[15px] leading-snug">{s.why} En deloadvecka – halva seten, samma vikt, reps i botten av intervallet – låter tröttheten släppa så att du orkar mer efteråt.</p>
      <div className="mt-3 flex gap-2">
        <button onClick={() => saveProfile(declineDeload(ctx.profile, new Date()))} className={btn} style={{ border: `1.5px solid ${color('gym', 0.5)}` }}>Inte nu</button>
        <button onClick={() => saveProfile(acceptDeload(ctx.profile, new Date()))} className={btn} style={{ background: color('gym'), color: 'rgb(var(--onpillar))' }}>Kör deload</button>
      </div>
    </section>
  );
}

/** Everything above, in one place – on Idag and at the top of the gym page. */
export function GymNotices() {
  return <><DeloadCard /><WeeklyCheckin /></>;
}
