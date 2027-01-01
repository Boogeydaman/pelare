import { Trophy, X } from 'lucide-react';
import { HangStep } from '../modules/hang/HangStep';
import { AbsStep, absKey } from '../modules/gym/AbsStep';
import { askAbs } from '../modules/gym/finisher';
import { takeSaved } from '../modules/gym/Player';
import { askHang, hangText } from '../modules/hang/hang';
import { clearRun, runStarted } from '../modules/run/Player';
import { PainFields } from '../modules/run/painui';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useCtx } from '../core/ctx';
import { saveSession, setActive, uid, useActive } from '../core/db';
import { fmtClock, fmtNum } from '../core/format';
import type { Feel, HangLog, LogData, Pain, SessionLog } from '../core/types';
import { MODULE, MODULE_LIST } from '../modules/registry';
import { ACCENT, Dim, ON, OnButton } from '../shared/player/parts';
import { inRehab } from '../rehab/state';
import { RunSummary } from '../modules/run/summary';
import { useTick, useWakeLock } from '../shared/ui/hooks';
import { Kicker, MODULE_NAME, Pillars, Primary, Segmented, Sheet, color, type WeekProgress } from '../shared/ui/kit';

/** Full-screen session in the module's colour. The module supplies the body. */
export function PlayerPage() {
  const active = useActive();
  const nav = useNavigate();
  const [confirm, setConfirm] = useState(false);
  const [progress, setProgress] = useState(0);
  useWakeLock();
  const loc = useLocation();
  const key = active ? `${active.plan.id}:${active.startedAt}` : '';
  const isRun = active?.plan.module === 'run';
  /** Cancelled: nothing is saved, and what the players kept along the way is thrown away. */
  const discard = async () => {
    if (!active) return;
    const to = active.from || '/idag';
    await setActive(null);
    takeSaved(key);
    if (active.abs) takeSaved(absKey(active.abs));
    clearRun(key);
    nav(to, { replace: true });
  };
  // One tap on the cross, in every kind of session. A run that was never started has nothing to save: just close.
  const close = () => { if (isRun && !active?.finishedAt && !runStarted(key)) void discard(); else setConfirm(true); };
  // The cross on "Pass pågår" comes here with the same question.
  const asked = !!(loc.state as { close?: boolean } | null)?.close;
  useEffect(() => {
    if (!active || !asked) return;
    nav('/pass', { replace: true });
    close();
  }, [active, asked]); // eslint-disable-line react-hooks/exhaustive-deps
  // In a pocket a stray tap can open the question during a run: it goes away by itself.
  useEffect(() => {
    if (!confirm || !isRun) return;
    const t = setTimeout(() => setConfirm(false), 15000);
    return () => clearTimeout(t);
  }, [confirm, isRun]);

  const ctx = useCtx();
  const rehab = inRehab(ctx?.profile, ctx?.now);
  // The questions after every session: hängövningar, then a magpass. Asked here, in the shared frame, so they
  // come after whatever the module's own player ends with (the gym's "Har du extra tid?").
  const askH = !!ctx && !!active && !active.hangDone && askHang(ctx.profile, ctx.logs, new Date(), active.plan, rehab);
  const askA = !!ctx && !!active && !active.absDone && askAbs(ctx.profile, ctx.logs, new Date(), active.plan, rehab);
  /** end: closed early from the header – saved as it is, without the questions. */
  const finish = useCallback(async (result?: LogData, end = false) => {
    if (!active) return;
    // Closed early: the sets done so far are in the gym player's own storage.
    if (!active.finishedAt) await setActive({ ...active, result: result ?? (end ? takeSaved(`${active.plan.id}:${active.startedAt}`) : undefined), finishedAt: Date.now() });
    // Closed during the questions: keep the session, and the magpass as far as it got.
    else if (active.abs && !active.absDone) await setActive({ ...active, absDone: true, abs: { ...active.abs, finishedAt: Date.now(), result: takeSaved(absKey(active.abs)) } });
    if (end || active.finishedAt || !(askH || askA)) nav('/pass/klart', { replace: true });
  }, [active, askH, askA, nav]);
  const hung = async (hang: HangLog | null) => {
    if (!active) return;
    await setActive({ ...active, hangDone: true, ...(hang ? { hang } : {}) });
    if (!askA) nav('/pass/klart', { replace: true });
  };
  const absDone = async (result?: LogData) => {
    if (!active) return;
    await setActive({ ...active, absDone: true, ...(active.abs ? { abs: { ...active.abs, finishedAt: Date.now(), result } } : {}) });
    nav('/pass/klart', { replace: true });
  };
  if (active === undefined) return null;
  if (active === null) return <Navigate to="/idag" replace />;
  const { plan } = active;
  if (active.finishedAt && !ctx) return null;
  const asking = !!active.finishedAt;
  if (asking && !askH && !askA) return <Navigate to="/pass/klart" replace />;
  const Body = plan.module === 'rest' ? null : MODULE[plan.module].Player;

  return (
    <div className="fixed inset-0 flex flex-col overflow-y-auto bg-paper" style={rehab ? { background: color(plan.module), color: ON } : {
      // The page colour tinted with the pillar; ink text, pillar accent. Rehab mode keeps its full-colour player.
      backgroundImage: `linear-gradient(${color(plan.module, 0.1)}, ${color(plan.module, 0.1)})`, color: 'rgb(var(--ink))',
      ['--onpillar' as string]: 'var(--ink)', ['--accent' as string]: plan.module === 'rest' ? 'var(--ink2)' : `var(--${plan.module})`, ['--on-accent' as string]: 'var(--paper)',
    }}>
      <div className="safe-top safe-bottom mx-auto flex w-full max-w-lg flex-1 flex-col px-6">
        <header className="flex items-center justify-between py-2">
          <button onClick={close} aria-label="Avsluta passet" className="relative -m-2 flex h-12 w-12 select-none items-center justify-center rounded-full"><X size={24} strokeWidth={1.75} /></button>
          <div className="text-[15px] font-medium">{active.abs && !active.absDone ? active.abs.plan.title : plan.title}</div>
          <Elapsed since={active.startedAt} />
        </header>
        <div className="mt-2 h-[3px] overflow-hidden rounded-full" style={{ background: 'rgb(var(--onpillar) / 0.25)' }}>
          <div className="h-full rounded-full transition-all duration-300" style={{ width: `${progress * 100}%`, background: ACCENT }} />
        </div>
        <main className="flex flex-1 flex-col pt-8">
          {asking && askH ? <HangStep logs={ctx!.logs} now={ctx!.now} onDone={hung} />
            : asking ? <AbsStep ctx={ctx!} done={active.result} running={active.abs} onProgress={setProgress} onDone={absDone} onStart={(p) => void setActive({ ...active, abs: { plan: p, startedAt: Date.now() } })} />
            : Body ? <Body key={plan.id} plan={plan} storageKey={`${plan.id}:${active.startedAt}`} onProgress={setProgress} onFinish={(r) => void finish(r)} /> : (
            <div className="flex flex-1 flex-col">
              <h1 className="font-serif text-display">Vila</h1>
              <Dim className="mt-4 text-[19px] leading-snug">{plan.content.kind === 'rest' ? plan.content.text : ''}</Dim>
              <div className="mt-auto"><OnButton onClick={() => finish()}>Klart för i dag</OnButton></div>
            </div>
          )}
        </main>
      </div>

      <Sheet open={confirm} onClose={() => setConfirm(false)} title="Avsluta passet?">
        <div className="flex flex-col gap-3 pb-4 text-ink">
          <Primary onClick={() => { setConfirm(false); void finish(undefined, true); }}>Spara det jag har gjort</Primary>
          <button onClick={() => void discard()}
            className="h-14 rounded-full border border-rule text-[17px] font-medium">Avbryt utan att spara</button>
        </div>
      </Sheet>
    </div>
  );
}

function Elapsed({ since }: { since: number }) {
  const now = useTick(true, 1000);
  return <div className="num w-12 text-right text-[15px]" style={{ color: 'rgb(var(--onpillar) / 0.72)' }}>{fmtClock((now - since) / 1000)}</div>;
}

export function DonePage() {
  const active = useActive();
  const ctx = useCtx();
  const nav = useNavigate();
  const [feel, setFeel] = useState<Feel>(2);
  const [km, setKm] = useState('');
  const [pain, setPain] = useState<number | null>(null);
  const [runPain, setRunPain] = useState<Pain | undefined>(undefined);
  const [effort, setEffort] = useState<number | null>(null);
  // GPS distance from the run player, ready to adjust.
  useEffect(() => {
    if (active?.result?.kind === 'run' && active.result.distanceKm) setKm(String(active.result.distanceKm).replace('.', ','));
  }, [active?.result]);

  const log = useMemo<SessionLog | null>(() => {
    if (!active) return null;
    const { plan, startedAt, finishedAt, result, hang } = active;
    return {
      id: uid(), module: plan.module === 'rest' ? 'other' : plan.module, type: plan.type, title: plan.title,
      startedAt: new Date(startedAt).toISOString(), minutes: Math.max(1, Math.round(((finishedAt ?? Date.now()) - startedAt) / 60000)),
      data: result ?? (plan.module === 'rest' ? { kind: 'other', activity: 'Vila eller promenad' } : undefined), plan,
      ...(hang ? { hang } : {}),
      ...(ctx?.checkinSet ? { form: ctx.checkin.feeling } : {}),
    };
  }, [active, ctx?.checkinSet, ctx?.checkin.feeling]);

  // The magpass is a session of its own, saved together with this one.
  const abs = useMemo<SessionLog | null>(() => {
    const a = active?.abs;
    if (!a?.result || a.result.kind !== 'strength' || !a.result.exercises.some((e) => e.sets.length)) return null;
    return { id: uid(), module: 'gym', type: a.plan.type, title: a.plan.title, startedAt: new Date(a.startedAt).toISOString(),
      minutes: Math.max(1, Math.round(((a.finishedAt ?? Date.now()) - a.startedAt) / 60000)), data: a.result, plan: a.plan };
  }, [active?.abs]);

  const weeks = useMemo(() => {
    if (!ctx || !log) return null;
    const w = (logs: SessionLog[]) => Object.fromEntries(MODULE_LIST.map((m) => [m.id, m.weekly({ ...ctx, logs })])) as WeekProgress;
    return { before: w(ctx.logs), after: w([log, ...ctx.logs]) };
  }, [ctx, log]);

  const records = useMemo(() => {
    if (!ctx || !log || log.module === 'other') return [];
    return MODULE[log.module].records?.(ctx.logs, log) ?? [];
  }, [ctx, log]);

  useEffect(() => { if (active === null) nav('/idag', { replace: true }); }, [active, nav]);
  if (!active || !log || !weeks) return null;

  const save = async () => {
    const d = Number(km.replace(',', '.'));
    const data = log.module === 'run' && km.trim() && !Number.isNaN(d) ? { kind: 'run' as const, ...(log.data?.kind === 'run' ? log.data : {}), distanceKm: d } : log.data;
    await saveSession({ ...log, feel, data, ...(pain !== null ? { pain } : {}), ...(runPain ? { pain: runPain.level, painSpot: runPain.spot } : {}), ...(effort !== null ? { effort } : {}) });
    if (abs) await saveSession(abs);
    await setActive(null);
    nav(active.from || '/idag', { replace: true });
  };

  return (
    <div className="safe-top safe-bottom mx-auto flex min-h-full max-w-lg flex-col px-6">
      <div className="flex flex-1 flex-col pt-14">
        <Kicker kind={active.plan.module} className="rise">{MODULE_NAME[active.plan.module]}</Kicker>
        <h1 className="rise mt-3 font-serif text-[76px] leading-[0.9]" style={{ animationDelay: '60ms' }}>Klart.</h1>
        <p className="rise mt-3 text-[18px] text-ink2" style={{ animationDelay: '120ms' }}>
          {log.title} · <span className="num">{log.minutes}</span> min
        </p>
        {log.hang && <p className="rise num mt-1 text-[16px] text-ink2" style={{ animationDelay: '130ms' }}>{hangText(log.hang)}</p>}
        {abs?.data?.kind === 'strength' && <p className="rise num mt-1 text-[16px] text-ink2" style={{ animationDelay: '130ms' }}>Magpass: {abs.data.exercises.map((e) => `${e.name} ${e.sets.map((x) => (x.kg ? `${fmtNum(x.kg)} kg × ${x.reps}` : x.reps)).join(', ')}`).join(' · ')}</p>}
        {records.length > 0 && !(log.module === 'run' && log.type !== 'walk') && (
          <div className="rise mt-8 rounded-[24px] px-5 py-4" style={{ background: color(active.plan.module, 0.12), animationDelay: '150ms' }}>
            <div className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: color(active.plan.module) }}><Trophy size={16} aria-hidden="true" /> {records.length === 1 ? 'Nytt rekord' : `${records.length} nya rekord`}</div>
            <ul className="mt-1">
              {records.map((r, i) => <li key={i} className="py-1 text-[16px]"><span className="font-medium">{r.title}</span> · {r.detail.replace(/^Nytt rekord: /, '')}</li>)}
            </ul>
          </div>
        )}
        {log.module === 'run' && log.type !== 'walk' && log.data?.kind === 'run' && (
          <RunSummary log={{ ...log, data: { ...log.data, distanceKm: Number(km.replace(',', '.')) || undefined } }} prev={ctx?.logs ?? []} />
        )}
        <div className="rise mt-12" style={{ animationDelay: '180ms' }}>
          <Pillars week={weeks.after} animateFrom={weeks.before} size="lg" />
        </div>
        <div className="rise mt-12" style={{ animationDelay: '240ms' }}>
          <div className="mb-2 text-[14px] text-ink2">Hur kändes passet?</div>
          <Segmented label="Känsla" value={feel} onChange={setFeel} options={[{ value: 1, label: 'Lätt' }, { value: 2, label: 'Lagom' }, { value: 3, label: 'Tungt' }]} />
          {log.module === 'run' && log.type === 'walkrun' && <p className="mt-2 text-[14px] text-ink2">Lätt eller lagom låser upp nästa steg. Tungt betyder samma steg igen.</p>}
        </div>
        {(log.module === 'run' || log.module === 'gym') && !/^hip\d_/.test(log.type) && log.type !== 'walk' && (
          <div className="rise mt-6" style={{ animationDelay: '250ms' }}>
            <div className="mb-2 text-[14px] text-ink2">Hur ansträngande var passet? (1–10)</div>
            <div className="grid grid-cols-5 gap-2" role="group" aria-label="Ansträngning">
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => (
                <button key={n} onClick={() => setEffort(n)} aria-pressed={effort === n}
                  className={`num h-11 rounded-xl text-[15px] font-semibold ${effort === n ? 'bg-ink text-paper' : 'bg-ink/[0.06]'}`}>{n}</button>
              ))}
            </div>
            <p className="mt-2 text-[13px] text-ink2">1 = som att vila, 5 = jobbigt men behagligt, 10 = det hårdaste du klarar.</p>
          </div>
        )}
        {log.module === 'run' && !['walk', 'bike'].includes(log.type) && (
          <div className="rise mt-6" style={{ animationDelay: '255ms' }}>
            <PainFields label="Gjorde det ont under passet?" after value={runPain} onChange={setRunPain} />
          </div>
        )}
        {/^hip\d_/.test(log.type) && (
          <div className="rise mt-6" style={{ animationDelay: '260ms' }}>
            <div className="mb-2 text-[14px] text-ink2">Hur ont gjorde det under passet? (0–10)</div>
            <div className="grid grid-cols-5 gap-2">
              {([[0, '0'], [2, '1–2'], [4, '3–5'], [7, '6–7'], [9, '8–10']] as const).map(([v, t]) => (
                <button key={v} onClick={() => setPain(v)} aria-pressed={pain === v}
                  className={`num h-12 rounded-xl text-[15px] font-semibold ${pain === v ? 'bg-ink text-paper' : 'bg-ink/[0.06]'}`}>{t}</button>
              ))}
            </div>
            <p className="mt-2 text-[13px] text-ink2">{pain === null ? 'Upp till 5 är okej om det har lagt sig till nästa morgon.' : pain <= 5 ? 'Bra – inom det som är okej. Känn efter i morgon bitti.' : 'Över 5: nästa pass blir lättare. Blir det inte bättre, kontakta din fysioterapeut.'}</p>
          </div>
        )}
        {log.module === 'run' && (
          <label className="rise mt-6 flex items-center justify-between gap-4 border-t border-rule pt-4" style={{ animationDelay: '280ms' }}>
            <span className="text-[16px]">{active.result?.kind === 'run' && active.result.distanceKm ? 'Distans (GPS)' : 'Distans (valfritt)'}</span>
            <span className="flex items-baseline gap-2">
              <input value={km} onChange={(e) => setKm(e.target.value)} inputMode="decimal" aria-label="Distans i km"
                className="num h-12 w-24 rounded-xl bg-ink/[0.06] px-3 text-right text-[20px] font-semibold outline-none focus:ring-2 focus:ring-ink" />
              <span className="text-[15px] text-ink2">km</span>
            </span>
          </label>
        )}
      </div>
      <div className="pt-8"><Primary onClick={save}>Spara</Primary></div>
    </div>
  );
}

