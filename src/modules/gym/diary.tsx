// Gym diary: per exercise what you did last, estimated max and what to aim for next time.
// Plus "Så valdes veckans pass": the parameters behind this week's gym sessions.
import { ArrowDownRight, ArrowRight, ArrowUpRight, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCtx } from '../../core/ctx';
import { saveProfile } from '../../core/db';
import { PROGRAM_BY_ID } from './programs';
import { MusclePriority } from './priority';
import { ExplosiveSetting } from './explosive';
import { CoreList } from './coreList';
import { fmtDate } from '../../core/format';
import { Empty, Section } from '../../shared/layout/page';
import { color } from '../../shared/ui/kit';
import { gymDaysOf, runsPerWeekOf, thisWeek } from '../common';
import type { ModuleCtx } from '../types';
import { EX, MUSCLES, MUSCLE_NAME, loadUnit } from './exercises';
import { abcMode, blockWeek, e1rm, equipmentAt, history, muscleTargets, nextTemplate, notRecovered, programOf, target, weekVolume } from './planner';
import { BLOCK_WEEKS } from './config';

const kgText = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

/** The diary's muscle groups, in body order. */
const GROUPS = ['Ben', 'Bröst', 'Rygg', 'Axlar', 'Armar', 'Mage', 'Höftrehab'];

export function GymDiary() {
  const ctx = useCtx();
  const [group, setGroup] = useState<string | null>(null);
  if (!ctx) return null;
  const ids = [...new Set(ctx.logs.flatMap((l) => (l.module === 'gym' && l.data?.kind === 'strength' ? l.data.exercises.filter((e) => e.sets.length).map((e) => e.id) : [])))].filter((id) => EX[id]);
  const byGroup = GROUPS.map((g) => ({ g, ids: ids.filter((id) => EX[id].group === g) })).filter((x) => x.ids.length);
  const others = ids.filter((id) => !GROUPS.includes(EX[id].group));
  if (others.length) byGroup.push({ g: 'Övrigt', ids: others });
  const open = byGroup.find((x) => x.g === group);
  return (
    <>
      <WeekExplain ctx={ctx} />
      <Section title="Träningsdagbok">
        {!ids.length ? <Empty>När du har loggat ett gympass syns varje övning här med vikter, maxlyft och nästa mål.</Empty> : open ? (
          <>
            <button onClick={() => setGroup(null)} className="-mt-1 mb-2 flex min-h-[40px] items-center gap-1 text-[15px] font-medium"><ChevronDown size={16} className="rotate-90" aria-hidden="true" /> Alla muskelgrupper</button>
            <h3 className="mb-2 font-serif text-[28px] leading-tight">{open.g}</h3>
            {open.ids.map((id) => <DiaryRow key={id} id={id} ctx={ctx} />)}
          </>
        ) : (
          <>
            <p className="-mt-1 mb-3 text-[14px] text-ink2">Välj muskelgrupp. För varje övning: senaste passet, beräknat max och vad appen föreslår nästa gång.</p>
            <ul className="grid grid-cols-2 gap-2">
              {byGroup.map(({ g, ids: list }) => (
                <li key={g}>
                  <button onClick={() => setGroup(g)} className="w-full rounded-2xl bg-raised px-4 py-3 text-left">
                    <span className="block text-[17px] font-medium">{g}</span>
                    <span className="num block text-[13px] text-ink2">{list.length} {list.length === 1 ? 'övning' : 'övningar'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Section>
    </>
  );
}

function DiaryRow({ id, ctx }: { id: string; ctx: ModuleCtx }) {
  const ex = EX[id];
  const h = history(ctx.logs, id);
  const [a, b] = h;
  const best = (r: typeof a) => Math.max(0, ...r.result.sets.map((s) => e1rm(s.kg, s.reps)));
  const reps = (r: typeof a) => r.result.sets.reduce((x, s) => x + s.reps, 0);
  const loaded = a.result.sets.some((s) => s.kg > 0);
  const now = loaded ? best(a) : reps(a);
  const before = b ? (loaded ? best(b) : reps(b)) : now;
  const trend = Math.sign(Math.round((now - before) * 10));
  const Icon = trend > 0 ? ArrowUpRight : trend < 0 ? ArrowDownRight : ArrowRight;
  const t = target(ex, ctx.logs, undefined, undefined, { own: true, profile: ctx.profile, place: ctx.checkin.place });
  const top = Math.max(...a.result.sets.map((s) => s.kg));
  const u = a.result.unit === 'sek' ? ' s' : '';
  const next = t.kg ? `${kgText(t.kg)} ${loadUnit(t.ex).short} × ${t.reps}` : `${t.ex.id !== id ? `${t.ex.name}, ` : ''}${t.reps}${u || ' reps'}`;
  const allTime = Math.max(...h.map(best));
  return (
    <Link to={`/gym/bibliotek/${id}`} className="block border-t border-rule py-3">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[17px] font-medium">{ex.name}</span>
        <span className="num shrink-0 text-[13px] text-ink2">{fmtDate(a.date)} · {h.length} pass</span>
      </div>
      <div className="num mt-2 grid grid-cols-3 gap-2 text-[13px]">
        <div><div className="text-ink2">Senast</div><div className="font-semibold text-ink">{top > 0 ? `${kgText(top)} kg × ` : ''}{a.result.sets.map((s) => s.reps).join(', ')}{u}</div></div>
        <div><div className="text-ink2">{loaded ? 'Beräknat max' : 'Totalt reps'}</div><div className="flex items-center gap-1 font-semibold text-ink">{loaded ? `${kgText(now)} kg` : now}<Icon size={14} style={{ color: trend > 0 ? color('gym') : undefined }} aria-label={trend > 0 ? 'upp' : trend < 0 ? 'ner' : 'samma'} /></div></div>
        <div><div className="text-ink2">Nästa gång</div><div className="font-semibold" style={{ color: color('gym') }}>{next}</div></div>
      </div>
      {loaded && allTime > now * 1.01 && <div className="mt-1 text-[12px] text-ink2">Bästa hittills: {kgText(allTime)} kg beräknat max.</div>}
    </Link>
  );
}

/** The parameters behind this week's gym sessions, in plain words. */
export function WeekExplain({ ctx }: { ctx: ModuleCtx }) {
  const [open, setOpen] = useState(false);
  const program = programOf(ctx.profile);
  const next = nextTemplate(ctx, program).tpl;
  const T = muscleTargets(ctx);
  const v = weekVolume(ctx);
  const under = MUSCLES.filter((m) => T.per[m] && v[m] < T.per[m]!.min);
  const tired = notRecovered(ctx);
  const done = thisWeek(ctx, 'gym').length;
  const days = gymDaysOf(ctx.profile);
  const eq = equipmentAt(ctx.profile, ctx.checkin.place);
  const place = ctx.checkin.place === 'gym' ? 'på gymmet' : ctx.checkin.place === 'home' ? 'hemma' : 'på resa (utan redskap)';
  const lines: [string, string][] = [
    ['Program', abcMode(ctx.profile)
      ? `Rullande med ${days} gympass och målet att bygga muskler: tre pass, A, B och C, i fast ordning oavsett veckodag – med samma kärnlista på 17 övningar i ett block på ${BLOCK_WEEKS} veckor (nu vecka ${blockWeek(ctx.profile, ctx.now)}), så att varje övning kommer tillbaka och kan öka. Om nästa pass skulle träffa en trött stor muskel och passet efter inte gör det byter de plats en gång. Nästa: ${next.title}.`
      : program.id === 'rolling'
      ? `Rullande: av alla ${program.sessions.length} gympass väljs det som fyller veckans luckor bäst – muskler under veckomålet räknas upp, trötta muskler och pass du nyss kört räknas ner. Nästa: ${next.title}.`
      : `${program.name}: passen roterar i ordning (${program.sessions.map((s) => s.title).join(' → ')}). Nästa: ${next.title}.`],
    ['Antal pass', `${days} gympass i veckan (ditt val), ${done} gjorda. Löpningen har ${runsPerWeekOf(ctx.profile)} pass, så veckan blir ${days + runsPerWeekOf(ctx.profile)} pass totalt.`],
    ['Volym per muskel', `Varje muskel har ett eget mål i hårda set de senaste sju dagarna – till exempel bröst ${T.per.chest?.min}–${T.per.chest?.goal}, axlarnas sida ${T.per.side_delt?.min}–${T.per.side_delt?.goal} och vader ${T.per.calves?.min}–${T.per.calves?.goal} – anpassat till ditt mål och dina prioriteringar. Ett set räknas fullt för musklerna övningen bygger mest och till en del för de andra. ${T.note ? `${T.note} ` : ''}${under.length ? `Under målet just nu: ${under.slice(0, 6).map((m) => MUSCLE_NAME[m].toLowerCase()).join(', ')}${under.length > 6 ? ' med flera' : ''}.` : 'Alla muskler har nått sina mål.'}`],
    ['Återhämtning', tired.length ? `Tränade senaste dygnen och fortfarande trötta: ${tired.map((m) => MUSCLE_NAME[m].toLowerCase()).join(', ')}. Coachen undviker tunga pass för dem och håller tunga ben och hård löpning minst ett dygn isär.` : 'Inga muskler är tränade hårt de senaste dygnen – inget hindrar ett tungt pass.'],
    ['Plats och utrustning', `Du tränar ${place}. Övningar som kräver något du inte har där byts automatiskt mot en som tränar samma muskler${eq.size ? '' : ' i kroppsvikt'}.`],
    ['Vikter', 'Dubbel progression: varje set siktar på minst en rep mer än förra gången. När alla set når toppen av repintervallet ökar vikten – ett steg med 0–2 reps kvar, två steg med 3 kvar och från ditt beräknade max med 4 eller fler. Bara färre reps två pass i rad på samma vikt sänker vikten 7,5 %; ett tungt sista set gör det aldrig. Platåtipset kommer när beräknat max stått still tre pass i rad, högst en gång per block.'],
    ['Tid', `Passet kortas till din tid i dagsformen (${ctx.checkin.minutes} min): först set på de sista övningarna, sedan hela övningar – de tunga basövningarna behålls.`],
  ];
  return (
    <section className="mt-6 rounded-[24px] px-5 py-4" style={{ background: color('gym', 0.08) }}>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center justify-between text-left">
        <span>
          <span className="block text-[13px] font-medium" style={{ color: color('gym') }}>Så valdes veckans pass</span>
          <span className="block text-[16px] font-medium">{program.name} · nästa: {next.title}</span>
        </span>
        <ChevronDown size={20} className={`shrink-0 transition ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <dl className="mt-3">
          {lines.map(([k, t]) => (
            <div key={k} className="border-t border-rule py-2.5">
              <dt className="text-[13px] font-medium text-ink2">{k}</dt>
              <dd className="text-[15px] leading-snug">{t}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/** On the gym program page. */
export function GymProgramExtra() {
  const ctx = useCtx();
  return ctx ? <><GymSplitNotice /><WeekExplain ctx={ctx} /><CoreList /><MusclePriority /><ExplosiveSetting /></> : null;
}

/**
 * Split programs (upper/lower) with only two gym days a week train each muscle once a week.
 * Twice a week gives more for the same work (strength.frequency, [1]), so suggest a full-body program.
 */
export function splitWarning(profile: ModuleCtx['profile']): { text: string; to: string; toName: string } | null {
  const prog = programOf(profile);
  const days = gymDaysOf(profile);
  if (days > 2 || !['upperlower', 'allmuscles'].includes(prog.id)) return null;
  const to = profile.places.includes('gym') ? 'minimal' : profile.homeEquipment.includes('dumbbell') ? 'home_db' : 'bodyweight';
  const toName = PROGRAM_BY_ID[to]?.name ?? 'ett helkroppsprogram';
  return { to, toName, text: `${prog.name} är byggt för 4 pass i veckan. Med ${days} pass tränas varje muskel bara en gång i veckan – två gånger ger mer för samma jobb. ${toName} tränar hela kroppen varje pass.` };
}

export function GymSplitNotice() {
  const ctx = useCtx();
  if (!ctx) return null;
  const w = splitWarning(ctx.profile);
  if (!w) return null;
  const p = ctx.profile;
  return (
    <section className="mt-6 rounded-[24px] border-2 px-5 py-4" style={{ borderColor: color('gym', 0.5) }}>
      <div className="text-[13px] font-medium" style={{ color: color('gym') }}>Programmet passar inte dina 2 pass</div>
      <p className="mt-1 text-[15px] leading-snug">{w.text}</p>
      <button onClick={() => saveProfile({ ...p, enrollments: { ...p.enrollments, gym: { programId: w.to, startedAt: new Date().toISOString() } } })}
        className="mt-3 flex h-12 w-full items-center justify-center rounded-full text-[15px] font-semibold" style={{ background: color('gym'), color: 'rgb(var(--onpillar))' }}>
        Byt till {w.toName}
      </button>
      <p className="mt-2 text-[12px] text-ink2">Dina vikter och loggade pass följer med. Vill du hellre köra fler pass: ändra Gympass per vecka i Inställningar.</p>
    </section>
  );
}
