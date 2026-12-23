// "Exportera för AI-analys": all training in a period as one Markdown file – written so that an AI
// (ChatGPT, Claude …) can judge whether the training is set up right: profile and programmes, weekly
// totals, sets per muscle, every gym set, every run with splits and intervals, tests, day form and the
// app's own key figures. Markdown tables read well for both people and AI models.
import { hangText } from '../modules/hang/hang';
import type { ModuleCtx } from '../modules/types';
import { MODULE_LIST } from '../modules/registry';
import { EX, MUSCLE_NAME, MUSCLES, loadUnit, type Muscle } from '../modules/gym/exercises';
import { muscleTargets, volume } from '../modules/gym/planner';
import { jumpSeries, weightMean, weightPerMonth } from '../modules/gym/body';
import { DRILLS } from '../modules/gym/primer';
import { gymDaysOf, isMinWeek, weekKey } from '../modules/common';
import { km, runs } from '../modules/run/planner';
import { fmtPaceS, fmtTime, paceZones } from '../modules/run/pace';
import { weekStart } from './format';
import type { CheckIn, ExerciseResult, ModuleId } from './types';
import { GOAL_OPTIONS } from '../screens/Basics';

const DAY = 864e5;
// Local date (not UTC: Monday 00:00 in Sweden is still Sunday in UTC).
const d10 = (d: Date | string) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const num = (n: number, k = 1) => String(Math.round(n * 10 ** k) / 10 ** k).replace('.', ',');
const FEEL: Record<number, string> = { 1: 'lätt', 2: 'lagom', 3: 'tungt' };
const PLACE: Record<string, string> = { gym: 'gym', home: 'hemma', travel: 'på resa' };
const RUN_TYPE: Record<string, string> = {
  easy: 'lugnt', long: 'långpass', intervals: 'intervaller', tempo: 'tempo', strides: 'stegringar', test: 'test',
  walkrun: 'gå-spring', walk: 'promenad', recovery: 'återhämtning',
};
/** Epley: estimated one-rep max (only meaningful up to ~12 reps). */
const e1rm = (kg: number, reps: number) => (reps <= 0 || kg <= 0 ? 0 : reps === 1 ? kg : kg * (1 + reps / 30));
const pace = (sec: number, kmv: number) => (kmv > 0 ? `${fmtPaceS(sec / kmv)}/km` : '–');

function setsText(r: ExerciseResult): string {
  if (r.unit === 'sek') return r.sets.map((s) => `${s.reps} s`).join(', ');
  return r.sets.map((s) => (s.kg ? `${num(s.kg)}×${s.reps}` : `kv×${s.reps}`)).join(', ');
}
/** Krav 7 and 5: reps left after the first and last set, and the time of each set (work, then rest before the next). */
function effortText(r: ExerciseResult): string {
  const left = [r.firstRir !== undefined ? `1:a ${r.firstRir}` : '', r.rir !== undefined ? `sista ${r.rir >= 4 ? '4+' : r.rir}` : ''].filter(Boolean).join(', ');
  const times = r.sets.map((s, i) => {
    if (s.t0 === undefined || s.t1 === undefined) return '';
    const work = Math.round((s.t1 - s.t0) / 1000);
    const next = r.sets[i + 1]?.t0;
    return next !== undefined ? `${work} s, ${Math.round((next - s.t1) / 1000)} s till nästa` : `${work} s`;
  }).filter(Boolean);
  return [left || '–', times.length ? times.join(' · ') : ''].filter(Boolean).join(' · ');
}

export function buildAiExport(ctx: ModuleCtx, checkins: CheckIn[], weeks: number): string {
  const { profile, now } = ctx;
  const from = new Date(weekStart(now).getTime() - (weeks - 1) * 7 * DAY);
  const logs = ctx.logs.filter((l) => !l.sample && new Date(l.startedAt) >= from).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const gym = logs.filter((l) => l.module === 'gym' && l.data?.kind === 'strength');
  const run = runs(logs);
  const out: string[] = [];
  const p = (s = '') => out.push(s);

  p(`# Träningsdata från Pelare – ${d10(now)}`);
  p();
  p(`Period: ${d10(from)} – ${d10(now)} (${weeks} veckor). ${gym.length} gympass, ${run.length} löppass, ${logs.length} pass totalt.`);
  p();
  p('## Till dig som analyserar');
  p();
  p('Det här är min träning exporterad från träningsappen Pelare (gym, löpning och rörlighet). Analysera gärna:');
  p('1. Är träningen upplagd på rätt sätt för mina mål – balans mellan gym och löpning, återhämtning, veckovolym per muskel?');
  p('2. Är löpningen rätt fördelad – andel lugnt (80/20), tempo i passen mot mina zoner, hur långpasset växer?');
  p('3. Lyfter jag tillräckligt tungt – reps per set mot repintervallet och hur passen kändes?');
  p('4. Går jag framåt – utvecklingen per övning (uppskattat 1RM) och i löptempo?');
  p('5. Vad bör jag ändra de kommande veckorna?');
  p();
  p('Förklaringar: gymset skrivs vikt×reps i kg (kv = kroppsvikt). "Känsla" efter sista setet: lätt = 4+ reps kvar, lagom = 1–3 kvar, tungt = inga kvar. 1RM uppskattas med Epleys formel. Muskelset räknar huvudmuskler fullt och hjälpmuskler som ett halvt set. Löptider är hela passets tid inklusive uppvärmning. Reps kvar: hur många reps som fanns kvar efter första och sista setet (0–4+). Tider per set: arbetstid och tiden till nästa set i samma övning (i ett superset ingår partnerns set). Deloadpass har halva seten och räknas inte i progressionen.');
  p();

  // ------------------------------------------------------------ Profile and programmes
  p('## Profil och program');
  p();
  const goal = (m: ModuleId) => GOAL_OPTIONS[m]?.find((o) => o.value === profile.goals[m])?.label ?? String(profile.goals[m]);
  p(`- Mål: gym **${goal('gym')}**, löpning **${goal('run')}**, rörlighet **${goal('mobility')}**`);
  p(`- Gympass per vecka: ${gymDaysOf(profile)}. Träningspass totalt per vecka: ${profile.daysPerWeek}.`);
  p(`- Tränar: ${profile.places.map((x) => PLACE[x] ?? x).join(', ')}${profile.homeEquipment.length ? ` (hemma: ${profile.homeEquipment.join(', ')})` : ''}`);
  if (profile.trainingDays?.length) p(`- Valda träningsdagar: ${profile.trainingDays.map((d) => ['mån', 'tis', 'ons', 'tor', 'fre', 'lör', 'sön'][d]).join(', ')}`);
  const T = muscleTargets(ctx);
  p(`- Mål per muskel, hårda set på 7 dagar (minst–sikta på; sammansatta övningar räknas med koefficient): ${(Object.entries(T.per) as [Muscle, { min: number; goal: number }][]).map(([m, t]) => `${MUSCLE_NAME[m].toLowerCase()} ${t.min}–${t.goal}`).join(', ')}${T.note ? `. ${T.note}` : ''}`);
  if (profile.musclePriority && Object.keys(profile.musclePriority).length) p(`- Prioritet: ${Object.entries(profile.musclePriority).map(([m, v]) => `${MUSCLE_NAME[m as Muscle]?.toLowerCase() ?? m} ${v}`).join(', ')}`);
  // Krav 9 and 7b: body weight, the weekly check-ins and the last deload.
  const wm = weightMean(ctx.tests, ctx.now), wpm = weightPerMonth(ctx.tests, ctx.now);
  if (wm !== null) p(`- Kroppsvikt, medel senaste 7 dagarna: ${num(Math.round(wm * 10) / 10)} kg${wpm !== null ? ` (${wpm >= 0 ? '+' : ''}${num(Math.round(wpm * 10) / 10)} % per månad)` : ''}`);
  const wk = (ctx.weekly ?? []).filter((w) => !w.skipped).slice(0, 8);
  if (wk.length) p(`- Veckoincheckningar (nyast först; dagar med minst 1,6 g protein per kilo, sömn): ${wk.map((w) => `${w.week}: ${w.protein ?? '–'} dagar, sömn ${w.sleep ?? '–'}`).join('; ')}`);
  if (profile.deload?.last) p(`- Senaste deload: ${d10(profile.deload.last)}`);
  // The explosive start and its test.
  p(`- Explosivstart (hopp med full kraft först i gympassen): ${profile.explosive === false ? 'avstängd' : 'på'}`);
  const jumps = jumpSeries(ctx.tests);
  if (jumps.length) p(`- Längdhopp jämfota, bästa av tre: ${jumps.slice(-6).map((t) => `${d10(t.date)} ${t.value} cm`).join(', ')}`);
  for (const m of MODULE_LIST) {
    try {
      const v = m.program(ctx);
      p(`- ${m.name}: **${v.program.name}** – ${v.label}${profile.enrollments[m.id]?.startedAt ? ` (startade ${d10(profile.enrollments[m.id]!.startedAt)})` : ''}`);
    } catch { /* module without a programme view */ }
  }
  if (profile.minWeeks?.length) p(`- Minimiveckor (2 gym + 2 löp, programmen pausade): ${profile.minWeeks.join(', ')}`);
  const z = paceZones(ctx);
  if (z) p(`- Löpzoner (från ${z.source}): 5 km-tempo ${fmtPaceS(z.p5)}/km · lugnt ${fmtPaceS(z.easy[0])}–${fmtPaceS(z.easy[1])} · tempo ${fmtPaceS(z.tempo[0])}–${fmtPaceS(z.tempo[1])} · intervall ${fmtPaceS(z.interval[0])}–${fmtPaceS(z.interval[1])} per km`);
  p();

  // ------------------------------------------------------------ Week by week
  p('## Vecka för vecka');
  p();
  p('| Vecka (måndag) | Gympass | Löppass | Km | Löpminuter | Andel lugn löpning | Rörlighet | Annat | Dagsform |');
  p('|---|---|---|---|---|---|---|---|---|');
  for (let w = 0; w < weeks; w++) {
    const s = new Date(from.getTime() + w * 7 * DAY), e = new Date(s.getTime() + 7 * DAY);
    const wk = logs.filter((l) => { const t = new Date(l.startedAt); return t >= s && t < e; });
    const r = runs(wk);
    const rMin = r.reduce((a, l) => a + l.minutes, 0);
    const easyMin = r.filter((l) => !['intervals', 'tempo', 'test'].includes(l.type)).reduce((a, l) => a + l.minutes, 0);
    const ch = checkins.filter((c) => { const t = new Date(c.date); return t >= s && t < e; });
    const feel = ch.length ? Object.entries(ch.reduce<Record<string, number>>((a, c) => ({ ...a, [c.feeling]: (a[c.feeling] ?? 0) + 1 }), {})).map(([k, n]) => `${k} ${n}`).join(', ') : '–';
    p(`| ${d10(s)}${isMinWeek(profile, s) ? ' (minimivecka)' : ''} | ${wk.filter((l) => l.module === 'gym').length} | ${r.length} | ${num(r.reduce((a, l) => a + km(l), 0))} | ${rMin} | ${rMin ? `${Math.round((easyMin / rMin) * 100)} %` : '–'} | ${wk.filter((l) => l.module === 'mobility').length} | ${wk.filter((l) => l.module === 'other').length} | ${feel} |`);
  }
  p();

  // ------------------------------------------------------------ Sets per muscle and week
  if (gym.length) {
    const used = MUSCLES.filter((m) => volume(gym, from)[m] > 0);
    p('## Set per muskel och vecka');
    p();
    p(`| Vecka | ${used.map((m) => MUSCLE_NAME[m]).join(' | ')} |`);
    p(`|---|${used.map(() => '---').join('|')}|`);
    for (let w = 0; w < weeks; w++) {
      const s = new Date(from.getTime() + w * 7 * DAY), e = new Date(s.getTime() + 7 * DAY);
      const v = volume(gym.filter((l) => new Date(l.startedAt) < e), s);
      p(`| ${d10(s)} | ${used.map((m: Muscle) => num(v[m])).join(' | ')} |`);
    }
    p();

    // ---------------------------------------------------------- Progress per exercise
    const byEx = new Map<string, { name: string; rows: { date: string; best: number; top: string; feel?: number }[] }>();
    for (const l of gym) {
      if (l.data?.kind !== 'strength') continue;
      for (const r of l.data.exercises) {
        if (!r.sets.length || r.unit === 'sek') continue;
        const best = Math.max(...r.sets.map((s) => e1rm(s.kg, s.reps)));
        const top = r.sets.reduce((a, s) => (e1rm(s.kg, s.reps) > e1rm(a.kg, a.reps) ? s : a), r.sets[0]);
        const e = byEx.get(r.id) ?? { name: r.name, rows: [] };
        e.rows.push({ date: d10(l.startedAt), best, top: top.kg ? `${num(top.kg)}×${top.reps}` : `kv×${top.reps}`, feel: r.feel });
        byEx.set(r.id, e);
      }
    }
    p('## Utveckling per övning');
    p();
    p('| Övning | Vikt anges | Gånger | Första (bästa set) | Senaste (bästa set) | 1RM först → senast | Ändring |');
    p('|---|---|---|---|---|---|---|');
    for (const [id, e] of [...byEx.entries()].sort((a, b) => b[1].rows.length - a[1].rows.length)) {
      const f = e.rows[0], l = e.rows[e.rows.length - 1];
      const ch = f.best ? Math.round(((l.best - f.best) / f.best) * 100) : 0;
      p(`| ${e.name} | ${EX[id] ? loadUnit(EX[id]).label : 'kg'} | ${e.rows.length} | ${f.date}: ${f.top} | ${l.date}: ${l.top} | ${f.best ? `${num(f.best)} → ${num(l.best)} kg` : '–'} | ${f.best ? `${ch > 0 ? '+' : ''}${ch} %` : '–'} |`);
    }
    p();

    // ---------------------------------------------------------- Every gym session
    p('## Gympass i detalj');
    p();
    for (const l of gym) {
      if (l.data?.kind !== 'strength') continue;
      const total = l.data.exercises.reduce((a, r) => a + r.sets.length, 0);
      p(`### ${d10(l.startedAt)} ${new Date(l.startedAt).toTimeString().slice(0, 5)} – ${l.title} (${l.minutes} min, ${total} set${l.feel ? `, känsla ${FEEL[l.feel]}` : ''})`);
      const pr = l.data.primer?.done.filter((d) => d.sets);
      if (pr?.length) p(`Explosivstart: ${pr.map((d) => `${DRILLS[d.id]?.name.toLowerCase() ?? d.id} ${d.sets} set`).join(', ')}${l.data.primer?.t0 && l.data.primer.t1 ? ` (${Math.round((l.data.primer.t1 - l.data.primer.t0) / 60000)} min)` : ''}`);
      p();
      p('| Övning | Set (vikt×reps) | Repintervall | Känsla sista setet | Reps kvar och tider per set | Muskler |');
      p('|---|---|---|---|---|---|');
      for (const r of l.data.exercises) {
        const ex = EX[r.id];
        const muscles = ex ? `${ex.primary.map((m) => MUSCLE_NAME[m]).join(', ')}${ex.secondary.length ? ` (+ ${ex.secondary.map((m) => MUSCLE_NAME[m].toLowerCase()).join(', ')})` : ''}` : '';
        p(`| ${r.name}${ex ? ` [${loadUnit(ex).label}]` : ''} | ${setsText(r) || 'hoppades över'} | ${r.range ? `${r.range[0]}–${r.range[1]}${r.unit === 'sek' ? ' s' : ''}` : '–'} | ${r.feel ? FEEL[r.feel] : '–'}${r.deload ? ' (deload)' : ''}${r.paired ? ' (superset)' : ''} | ${effortText(r)} | ${muscles} |`);
      }
      if (l.note) p(`\nAnteckning: ${l.note}`);
      p();
    }
  }

  // ------------------------------------------------------------ Every run
  if (run.length) {
    p('## Löppass i detalj');
    p();
    p('| Datum | Typ | Pass | Minuter | Km | Snittempo | Känsla | Tempozon (i/över/under) |');
    p('|---|---|---|---|---|---|---|---|');
    for (const l of run) {
      const d = l.data?.kind === 'run' ? l.data : undefined;
      const zone = d?.zone ? `${fmtTime(d.zone.green)} / ${fmtTime(d.zone.fast)} snabbare / ${fmtTime(d.zone.slow)} långsammare` : '–';
      p(`| ${d10(l.startedAt)} | ${RUN_TYPE[l.type] ?? l.type} | ${l.title} | ${l.minutes} | ${km(l) ? num(km(l), 2) : '–'} | ${km(l) ? pace(l.minutes * 60, km(l)) : '–'} | ${l.feel ? FEEL[l.feel] : '–'} | ${zone} |`);
    }
    p();
    for (const l of run) {
      const d = l.data?.kind === 'run' ? l.data : undefined;
      const plan = l.plan?.content.kind === 'run' ? l.plan.content.segments : undefined;
      if (!d?.splits?.length && !d?.intervals?.length && !plan) continue;
      p(`### ${d10(l.startedAt)} – ${l.title}`);
      if (plan) p(`- Planerat: ${plan.map((s) => `${s.label} (${fmtTime(s.seconds)}, ${s.effort})`).join(' → ')}`);
      if (d?.splits?.length) p(`- Kilometertider: ${d.splits.map((s, i) => `km ${i + 1} ${fmtPaceS(s)}`).join(', ')}`);
      if (d?.intervals?.length) p(`- Intervaller: ${d.intervals.map((x, i) => `#${i + 1} ${fmtTime(x.seconds)} ${x.meters} m (${pace(x.seconds, x.meters / 1000)})`).join(', ')}`);
      if (l.note) p(`- Anteckning: ${l.note}`);
      p();
    }
  }

  const hangs = logs.filter((l) => l.hang);
  if (hangs.length) {
    p('## Hängövningar (efter passen)');
    p();
    for (const l of hangs) p(`- ${d10(l.startedAt)}: ${hangText(l.hang!)}`);
    p();
  }

  // ------------------------------------------------------------ Other sessions, tests, key figures
  const other = logs.filter((l) => l.module !== 'gym' && l.module !== 'run');
  if (other.length) {
    p('## Övriga pass (rörlighet, annan träning)');
    p();
    for (const l of other) p(`- ${d10(l.startedAt)}: ${l.title} (${l.minutes} min)${l.data?.kind === 'other' ? ` – ${l.data.activity}` : ''}${l.replaces ? ` – ersatte ${l.replaces}` : ''}`);
    p();
  }
  const tests = ctx.tests.filter((t) => !t.sample);
  if (tests.length) {
    p('## Tester (hela historiken)');
    p();
    for (const t of [...tests].sort((a, b) => a.date.localeCompare(b.date))) p(`- ${d10(t.date)}: ${t.testId} = ${num(t.value, 2)} ${t.unit}`);
    p();
  }
  p('## Appens nyckeltal just nu');
  p();
  for (const m of MODULE_LIST) {
    try {
      for (const x of m.metrics(ctx)) p(`- ${m.name} · ${x.label}: ${x.value}${x.unit ? ` ${x.unit}` : ''}${x.change ? ` (${x.change})` : ''}`);
    } catch { /* ignore */ }
  }
  p();
  p(`_Exporterad ${now.toLocaleString('sv-SE')} · vecka ${weekKey(now)}_`);
  return out.join('\n');
}

/** Share the export as a file (the Android app's share sheet), or download it in the browser. */
export async function shareAiExport(text: string, native: boolean) {
  const name = `pelare-traning-${new Date().toISOString().slice(0, 10)}.md`;
  if (native) {
    const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
    const { Share } = await import('@capacitor/share');
    const { uri } = await Filesystem.writeFile({ path: name, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
    await Share.share({ title: 'Pelare – träningsdata för AI-analys', files: [uri] });
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
