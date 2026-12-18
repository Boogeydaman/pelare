// Krav 2: your settings per exercise, on its library page – your own rep range, and the weight step per place
// (gyms have different plates and dumbbells). Changing the range applies the new-range rule once.
import { useState } from 'react';
import { useCtx } from '../../core/ctx';
import { saveProfile } from '../../core/db';
import type { ExerciseSetting, Place } from '../../core/types';
import { Section } from '../../shared/layout/page';
import { Field, NumberInput, parseNum } from '../../shared/ui/fields';
import { color } from '../../shared/ui/kit';
import { EX } from './exercises';

const fmt = (n: number) => String(n).replace('.', ',');

export function ExerciseSettings({ id }: { id: string }) {
  const ctx = useCtx();
  const ex = EX[id];
  const mine = ctx?.profile.exerciseSettings?.[id];
  const [lo, setLo] = useState(String(mine?.reps?.[0] ?? ex?.reps[0] ?? ''));
  const [hi, setHi] = useState(String(mine?.reps?.[1] ?? ex?.reps[1] ?? ''));
  const places = (ctx?.profile.places ?? ['gym']) as Place[];
  const [steps, setSteps] = useState<Record<string, string>>(Object.fromEntries(places.map((p) => [p, fmt(mine?.step?.[p] ?? ex?.step ?? 0)])));
  const [saved, setSaved] = useState(false);
  if (!ctx || !ex || ex.group === 'Höftrehab' || ex.unit === 'sek') return null;
  const a = parseNum(lo), b = parseNum(hi);
  const rangeOk = a !== undefined && b !== undefined && a >= 1 && b >= a && b <= 40;
  const save = () => {
    if (!rangeOk) return;
    const reps: [number, number] = [Math.round(a!), Math.round(b!)];
    const same = reps[0] === ex.reps[0] && reps[1] === ex.reps[1];
    const old = mine?.reps ?? ex.reps;
    const step: ExerciseSetting['step'] = {};
    for (const p of places) { const v = parseNum(steps[p] ?? ''); if (v !== undefined && v >= 0 && v !== ex.step) step[p] = v; }
    const next: ExerciseSetting = {
      ...(same ? {} : { reps }),
      ...(reps[0] !== old[0] || reps[1] !== old[1] ? { changedAt: new Date().toISOString() } : mine?.changedAt ? { changedAt: mine.changedAt } : {}),
      ...(Object.keys(step).length ? { step } : {}),
    };
    const all = { ...(ctx.profile.exerciseSettings ?? {}) };
    if (next.reps || next.step) all[id] = next; else delete all[id];
    void saveProfile({ ...ctx.profile, exerciseSettings: all });
    setSaved(true);
  };
  const placeName = (p: string) => (p === 'gym' ? 'gymmet' : 'hemma');
  return (
    <Section title="Dina inställningar">
      <p className="-mt-1 mb-2 text-[14px] leading-snug text-ink2">
        Repintervallet hör till övningen och gäller i alla pass i Rullande. Ändrar du det räknas nästa vikt fram från ditt beräknade max, en gång. Standard: {ex.reps[0]}–{ex.reps[1]} reps.
      </p>
      <Field label="Reps, lägst"><NumberInput value={lo} onChange={(v) => { setLo(v); setSaved(false); }} ariaLabel="Lägsta antal reps" /></Field>
      <Field label="Reps, högst"><NumberInput value={hi} onChange={(v) => { setHi(v); setSaved(false); }} ariaLabel="Högsta antal reps" /></Field>
      {ex.step > 0 && places.map((p) => (
        <Field key={p} label={`Viktsteg på ${placeName(p)}`}>
          <NumberInput value={steps[p] ?? ''} onChange={(v) => { setSteps({ ...steps, [p]: v }); setSaved(false); }} unit="kg" decimal ariaLabel={`Viktsteg på ${placeName(p)}`} />
        </Field>
      ))}
      {!rangeOk && <p className="mt-2 text-[14px] text-ink2">Skriv ett intervall där det högsta är minst lika stort som det lägsta.</p>}
      <button onClick={save} disabled={!rangeOk || saved}
        className="mt-3 flex h-12 w-full items-center justify-center rounded-full text-[15px] font-semibold disabled:opacity-50"
        style={{ background: color('gym'), color: 'rgb(var(--onpillar))' }}>
        {saved ? 'Sparat' : 'Spara'}
      </button>
    </Section>
  );
}
