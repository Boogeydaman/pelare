// The last question of every session: "Kan du göra hängövningar i dag?" – and the guided hangs on a yes.
import { Info, Play, SkipForward } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { vibrate } from '../../core/format';
import { SOURCE } from '../../core/sources';
import type { HangLog, SessionLog } from '../../core/types';
import { Dim, ON_DIM, OnButton, RoundButton } from '../../shared/player/parts';
import { ExerciseVisual } from '../../shared/ui/ExerciseVisual';
import { useCountdown } from '../../shared/ui/hooks';
import { Ring, Sheet } from '../../shared/ui/kit';
import { beep, unlockAudio } from '../../shared/ui/sound';
import { HANG_LEVELS, HANG_MOVES, HANG_SOURCES, HANG_TEST, hangPlan, hangState, levelFromTest } from './hang';

const READY = 8; // seconds to put the phone down and get to the bar

export function HangStep({ logs, now, onDone }: { logs: SessionLog[]; now: Date; onDone: (h: HangLog | null) => void }) {
  const [first] = useState(() => !hangState(logs, now));
  // The step from the test (or 0 for "cannot hang yet"); undefined = from your saved hangs.
  const [start, setStart] = useState<number | undefined>(undefined);
  const [test, setTest] = useState<number | undefined>(undefined);
  const plan = useMemo(() => hangPlan(logs, now, start), [logs, now, start]);
  const [phase, setPhase] = useState<'ask' | 'start' | 'testprep' | 'test' | 'tested' | 'recover' | 'prep' | 'hang' | 'rest' | 'feel'>('ask');
  const [set, setSet] = useState(0);
  const [held, setHeld] = useState<number[]>([]);
  const [help, setHelp] = useState(false);
  const testing = phase === 'start' || phase === 'testprep' || phase === 'test';
  const shown = testing ? 'dead_hang' as const : plan.move; // the test is always a free hang
  const move = HANG_MOVES[shown];
  const side = (n: number) => (plan.sides ? (n % 2 === 0 ? ' · vänster' : ' · höger') : '');

  const endSet = (sec: number) => {
    vibrate([80, 60, 80]);
    beep(1, 660, 260);
    setHeld((h) => [...h, Math.round(sec)]);
    if (set + 1 >= plan.sets) { setPhase('feel'); return; }
    setSet(set + 1);
    setPhase('rest');
  };
  const endTest = (sec: number) => {
    vibrate([80, 60, 80]);
    beep(1, 660, 260);
    const t = Math.max(0, Math.min(HANG_TEST.max, Math.round(sec)));
    setTest(t); setStart(levelFromTest(t)); setPhase('tested');
  };
  const cd = useCountdown(useCallback(() => {
    if (phase === 'hang') endSet(plan.seconds);
    else if (phase === 'test') endTest(HANG_TEST.max);
    else if (phase === 'testprep' || phase === 'prep' || phase === 'rest' || phase === 'recover') { vibrate([200, 100, 200]); beep(2, 1046, 160); setPhase(phase === 'testprep' ? 'test' : 'hang'); }
  }, [phase, set, plan])); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase === 'prep' || phase === 'testprep') cd.start(READY);
    if (phase === 'test') cd.start(HANG_TEST.max);
    if (phase === 'recover') cd.start(HANG_TEST.recover);
    if (phase === 'hang') cd.start(plan.seconds);
    if (phase === 'rest') cd.start(plan.rest);
  }, [phase, set]); // eslint-disable-line react-hooks/exhaustive-deps
  // Ten seconds left of the rest: time to get back to the bar.
  const warned = useRef(false);
  useEffect(() => {
    if ((phase !== 'rest' && phase !== 'recover') || !cd.running) { warned.current = false; return; }
    if (!warned.current && cd.left <= 10 && cd.left > 0) { warned.current = true; vibrate(120); beep(1, 660, 120); }
  }, [phase, cd.running, cd.left]);

  const go = () => { unlockAudio(); setPhase('prep'); };
  const finish = (pain?: HangLog['pain']) => onDone({ level: plan.level, move: plan.move, sets: plan.sets, seconds: plan.seconds, held, ...(plan.light ? { light: true } : {}), ...(pain ? { pain } : {}), ...(test !== undefined ? { test } : {}) });

  const helpSheet = (
    <Sheet open={help} onClose={() => setHelp(false)} title={move.name}>
      <div className="pb-4">
        <ExerciseVisual exercise={shown} anim={move.anim} kind="gym" label={move.name} />
        <ol className="mt-4">
          {move.how.map((t, i) => <li key={i} className="flex gap-4 border-t border-rule py-3 text-[16px] leading-snug"><span className="num w-4 shrink-0 text-ink2">{i + 1}</span><span>{t}</span></li>)}
        </ol>
        <p className="border-t border-rule py-3 text-[15px] leading-snug">Avbryt om det gör ont. Går axeln lätt ur led, är du överrörlig eller har en axelskada: fråga en fysioterapeut först.</p>
        <h3 className="mt-3 text-[13px] font-semibold uppercase tracking-[0.1em] text-ink2">Varför häng?</h3>
        <p className="mt-1 text-[15px] leading-snug">Senor blir starkare av tung belastning under månader, och lätta häng ofta gav klättrare lika mycket greppstyrka som maxtunga. Därför ökar appen långsamt och blandar tunga och lätta dagar. Häng i vanlig stång har inte prövats på senor i någon studie appen bygger på – stegen är rimliga startvärden.</p>
        <ul className="mt-3">
          {HANG_SOURCES.map((n) => <li key={n} className="border-t border-rule py-2 text-[13px] leading-snug text-ink2">[{n}] {SOURCE[n].url ? <a className="underline underline-offset-2" href={SOURCE[n].url} target="_blank" rel="noreferrer">{SOURCE[n].cite}</a> : SOURCE[n].cite}</li>)}
        </ul>
      </div>
    </Sheet>
  );
  const helpButton = (
    <button onClick={() => setHelp(true)} className="mt-1 flex min-h-[44px] items-center gap-1.5 self-start text-[15px] font-medium underline underline-offset-4" style={{ color: ON_DIM }}>
      <Info size={16} aria-hidden="true" /> Hur gör man, och varför?
    </button>
  );
  const choice = 'min-h-[64px] w-full rounded-2xl px-5 py-3 text-left text-[17px] font-semibold transition active:scale-[0.98]';
  const line = { border: '1.5px solid rgb(var(--onpillar) / 0.4)' };

  if (phase === 'ask') {
    return (
      <div className="fade flex flex-1 flex-col">
        <Dim>Passet är klart</Dim>
        <h1 className="mt-2 font-serif text-title">Kan du göra hängövningar i&nbsp;dag?</h1>
        <Dim className="mt-2 text-[15px] leading-snug">{first ? 'Några minuter i en stång stärker grepp och senor i fingrar, armbågar och axlar.' : plan.why}</Dim>
        {!first && (
          <div className="mt-5 rounded-2xl px-5 py-4" style={{ background: 'rgb(var(--onpillar) / 0.12)' }}>
            <div className="text-[20px] font-semibold leading-snug">{move.name}</div>
            <div className="num mt-1 text-[15px]" style={{ color: ON_DIM }}>{plan.sets} × {plan.seconds} s{plan.sides ? ', varannan sida' : ''} · vila {plan.rest} s · cirka {plan.minutes} min</div>
          </div>
        )}
        {!first && helpButton}
        {!first && !plan.light && plan.level <= 3 && <button onClick={() => setPhase('start')} className="min-h-[44px] self-start text-[15px] font-medium underline underline-offset-4" style={{ color: ON_DIM }}>Testa hur länge jag kan hänga</button>}
        <div className="mt-auto flex flex-col gap-3 pt-6">
          <OnButton onClick={() => (first ? setPhase('start') : go())}>{first ? 'Ja' : <><Play size={22} /> Ja, starta</>}</OnButton>
          <OnButton ghost onClick={() => onDone(null)}>Inte i dag</OnButton>
        </div>
        {helpSheet}
      </div>
    );
  }

  if (phase === 'start') {
    return (
      <div className="fade flex flex-1 flex-col">
        <Dim>{first ? 'Första gången' : 'Nytt test'}</Dim>
        <h1 className="mt-2 font-serif text-title">Vi testar hur länge du kan hänga</h1>
        <Dim className="mt-2 text-[15px] leading-snug">Häng med raka armar i en stång. Appen tar tiden och väljer ditt steg efter den. Kliv ner innan greppet ger sig. Vid {HANG_TEST.max} sekunder är testet klart.</Dim>
        <button onClick={() => setHelp(true)} className="mt-1 flex min-h-[44px] items-center gap-1.5 self-start text-[15px] font-medium underline underline-offset-4" style={{ color: ON_DIM }}>
          <Info size={16} aria-hidden="true" /> Hur gör man, och varför?
        </button>
        <div className="mt-auto flex flex-col gap-3 pt-6">
          <OnButton onClick={() => { unlockAudio(); setPhase('testprep'); }}><Play size={22} /> Starta testet</OnButton>
          {first && <OnButton ghost onClick={() => { setStart(0); go(); }}>Jag kan inte hänga fritt än</OnButton>}
          {!first && <OnButton ghost onClick={() => setPhase('ask')}>Tillbaka</OnButton>}
        </div>
        {helpSheet}
      </div>
    );
  }

  if (phase === 'tested') {
    return (
      <div className="fade flex flex-1 flex-col">
        <Dim>Testet är klart</Dim>
        <h1 className="mt-2 font-serif text-title">Du hängde {test === HANG_TEST.max ? `${test} sekunder eller mer` : `${test} sekunder`}</h1>
        <Dim className="mt-2 text-[15px] leading-snug">Du börjar på steg {plan.level + 1} av {HANG_LEVELS.length}, med god marginal. Appen börjar hellre för lätt, för senor behöver längre tid än muskler.</Dim>
        <div className="mt-5 rounded-2xl px-5 py-4" style={{ background: 'rgb(var(--onpillar) / 0.12)' }}>
          <div className="text-[20px] font-semibold leading-snug">{move.name}</div>
          <div className="num mt-1 text-[15px]" style={{ color: ON_DIM }}>{plan.sets} × {plan.seconds} s · vila {plan.rest} s · cirka {plan.minutes} min</div>
        </div>
        {helpButton}
        <div className="mt-auto flex flex-col gap-3 pt-6">
          <OnButton onClick={() => setPhase('recover')}><Play size={22} /> Vila en minut och kör</OnButton>
          <OnButton ghost onClick={() => setPhase('feel')}>Det räcker för i dag</OnButton>
        </div>
        {helpSheet}
      </div>
    );
  }

  if (phase === 'feel') {
    return (
      <div className="fade flex flex-1 flex-col">
        <Dim className="num">{held.length ? `${held.length} häng klara` : 'Testet är klart'}</Dim>
        <h1 className="mt-2 font-serif text-title">Gjorde det ont i fingrar, armbågar eller axlar?</h1>
        <Dim className="mt-2 text-[15px] leading-snug">Trötthet i greppet räknas inte.</Dim>
        <div className="mt-auto flex flex-col gap-3 pt-6">
          <button className={choice} style={line} onClick={() => finish()}>Nej</button>
          <button className={choice} style={line} onClick={() => finish('lite')}>Lite (1–3 av 10)<span className="block text-[13px] font-normal" style={{ color: ON_DIM }}>Du stannar på samma steg.</span></button>
          <button className={choice} style={line} onClick={() => finish('ont')}>Ja (4 av 10 eller mer)<span className="block text-[13px] font-normal" style={{ color: ON_DIM }}>Nästa gång blir lätt och ett steg ner.</span></button>
        </div>
      </div>
    );
  }

  const holding = phase === 'hang' || phase === 'test';
  const total = phase === 'prep' || phase === 'testprep' ? READY : phase === 'hang' ? plan.seconds : phase === 'test' ? HANG_TEST.max : phase === 'recover' ? HANG_TEST.recover : plan.rest;
  // The test counts up, everything else down.
  const clock = phase === 'test' ? Math.floor(HANG_TEST.max - cd.left) : Math.ceil(cd.left);
  return (
    <div className="flex flex-1 flex-col">
      <Dim className="num">{testing ? 'Hängtest' : `${phase === 'hang' ? 'Häng' : 'Sedan häng'} ${set + 1} av ${plan.sets}${side(set)}`}</Dim>
      <h1 className="mt-2 font-serif text-title">{move.name}</h1>
      <Dim className="mt-2 text-[16px] leading-snug">{move.cue}</Dim>
      {helpButton}
      <div className="mx-auto mt-2 w-36"><ExerciseVisual exercise={shown} anim={move.anim} kind="gym" label={move.name} size="sm" onPillar /></div>
      <div className="flex flex-1 items-center justify-center py-6">
        <Ring progress={phase === 'test' ? 1 - cd.left / total : cd.left / total} size={248}>
          <div className="num text-[76px] font-semibold leading-none" style={{ opacity: holding ? 1 : 0.6 }}>{clock}</div>
          <Dim className="text-[14px]">{phase === 'test' ? 'sekunder' : phase === 'hang' ? 'håll kvar' : phase === 'prep' || phase === 'testprep' ? 'gå till stången' : 'vila'}</Dim>
        </Ring>
      </div>
      <div className="flex gap-3">
        {phase === 'test'
          ? <OnButton onClick={() => { const s = HANG_TEST.max - cd.left - HANG_TEST.tap; cd.stop(); endTest(s); }}>Jag släppte</OnButton>
          : phase === 'hang' ? <OnButton onClick={() => { const s = plan.seconds - cd.left; cd.stop(); endSet(s); }}>Jag släppte</OnButton>
          : <OnButton onClick={() => { cd.stop(); setPhase(phase === 'testprep' ? 'test' : 'hang'); }}><Play size={22} /> Häng nu</OnButton>}
        <RoundButton size={64} label="Avsluta hängövningarna" onClick={() => { cd.stop(); if (held.length || test !== undefined) setPhase('feel'); else onDone(null); }}><SkipForward size={22} /></RoundButton>
      </div>
      {helpSheet}
    </div>
  );
}
