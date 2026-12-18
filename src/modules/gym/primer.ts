// Explosivstart: a few minutes of jumps with full intent first in every gym session (not the hip rehab or
// the short core sessions). Heavy lifting and running keep muscle, strength and fitness – but not the
// ability to produce force fast, which falls earliest with age and matters most for everyday function
// (Reid & Fielding 2012 [76]); running and lifting together even hold it back (Schumann 2022 [77]). Jumps
// with full rest train it in minutes (Markovic 2007 [79]) and also help running economy (Balsalobre-Fernández
// 2016 [80]). The drills need no equipment, so they work at home and when travelling too.
import type { PrimerItem, Profile, SessionLog } from '../../core/types';
import type { ModuleCtx } from '../types';
import { PRIMER, PRIMER_DOSE, PRIMER_DRILLS } from './config';
import { rehabCautious } from '../common';

export interface Drill { id: string; name: string; anim: string; cue: string; how: [string, string, string]; tips: [string, string, string]; sides?: 2; why: string }

export const DRILLS: Record<string, Drill> = {
  pogo: {
    id: 'pogo', name: 'Pogohopp', anim: 'pogo',
    cue: 'Små snabba hopp på fotbollarna med nästan raka knän – så kort markkontakt som möjligt.',
    how: ['Stå höftbrett på fotbollarna med nästan raka knän.', 'Studsa upp och ner med fotlederna, snabbt och lätt – som hopprep utan rep.', 'Vanligt fel: att böja knäna och landa på hela foten. Det är fotlederna som ska fjädra.'],
    tips: ['Kort markkontakt', 'Armarna följer med i takt', 'Värmer upp senor och fotleder'],
    why: 'Låga, snabba hopp som förbereder hälsenor och fotleder för de högre hoppen – och tränar den fjädrande styvheten som också gör löpsteget billigare [80].',
  },
  cmj: {
    id: 'cmj', name: 'Upphopp', anim: 'jump',
    cue: 'Sjunk snabbt ner, svinga armarna och hoppa så högt du kan. Landa mjukt och stå still innan nästa.',
    how: ['Stå höftbrett med armarna längs sidorna.', 'Sjunk snabbt ner till en kvartsböj medan armarna svingar bakåt, och hoppa direkt så högt du kan med armarna uppåt.', 'Landa mjukt med böjda knän och stå still en sekund. Vanligt fel: att studsa vidare – varje hopp ska vara ett maxhopp.'],
    tips: ['Så högt du kan, varje hopp', 'Mjuk landning, knäna över tårna', 'Några sekunders vila mellan hoppen'],
    why: 'Hopp med full kraft ökar hopphöjden – det mest studerade måttet på explosivitet [79].',
  },
  broad_jump: {
    id: 'broad_jump', name: 'Längdhopp jämfota', anim: 'broad_jump',
    cue: 'Svinga armarna och hoppa så långt du kan framåt. Landa mjukt med böjda knän och gå tillbaka i lugn takt.',
    how: ['Stå höftbrett med tårna vid en linje.', 'Svinga armarna bakåt, sjunk ner och hoppa så långt du kan framåt med armarna fram.', 'Landa på båda fötterna med böjda knän och stå kvar. Gå tillbaka i lugn takt – det är vilan.'],
    tips: ['Mät ibland: bästa av tre', 'Kan du inte landa stilla var hoppet för långt', 'Tre meter fritt golv räcker'],
    why: 'Ett enkelt test och en bra övning på samma gång: hur långt du hoppar säger mycket om hur explosiv du är.',
  },
  skater: {
    id: 'skater', name: 'Sidohopp på ett ben', anim: 'skater', sides: 2,
    cue: 'Hoppa åt sidan från ena benet till det andra och landa stilla en sekund.',
    how: ['Stå på höger ben med lätt böjt knä.', 'Hoppa så långt du kan åt vänster och landa på vänster ben. Stå still en sekund och hoppa tillbaka.', 'Vanligt fel: att knät faller inåt i landningen. Knät ska peka över tårna.'],
    tips: ['Landa mjukt och stilla', 'Knät över tårna', 'Kortare hopp tills landningen sitter'],
    why: 'Ett ben i taget och åt sidan – rörelser som gymmets övningar sällan tränar, men som behövs när du byter riktning eller tappar balansen.',
  },
  plyo_pushup: {
    id: 'plyo_pushup', name: 'Explosiva armhävningar', anim: 'plyo_pushup',
    cue: 'Sänk dig kontrollerat och tryck upp så snabbt du kan så att händerna lättar. Lättare: mot en bänk eller från knäna.',
    how: ['Armhävningsposition med händerna lite bredare än axlarna.', 'Sänk dig kontrollerat och tryck ifrån så snabbt du kan så att händerna lättar från golvet.', 'Landa med mjuka armbågar och gå direkt in i nästa. För tungt: gör dem mot en bänk eller från knäna.'],
    tips: ['Fart, inte antal', 'Mjuka armbågar i landningen', 'Mot en bänk är lättare'],
    why: 'Överkroppens explosivitet – samma princip som hoppen: få reps med full fart.',
  },
};

/** With a hip replacement (even when cleared): no high or sideways jumps – low hops and pushes only [44]. */
const HIP_SAFE = ['pogo', 'plyo_pushup'];

const did = (l: SessionLog) => l.module === 'gym' && l.data?.kind === 'strength' && !!l.data.primer?.done.some((d) => d.sets > 0);
/** Gym sessions where the explosive start was done. */
export const primerCount = (logs: SessionLog[]) => logs.filter(did).length;

/** Dose step 0–2: the dose rises after `PRIMER.stepAt` sessions with the start done. */
export function primerStep(logs: SessionLog[]): 0 | 1 | 2 {
  const n = primerCount(logs);
  return n >= PRIMER.stepAt[1] ? 2 : n >= PRIMER.stepAt[0] ? 1 : 0;
}

/** Minutes per set for you: the median of your last five timed starts, else the rule of thumb. */
export function primerMinPerSet(logs: SessionLog[]): number {
  const per: number[] = [];
  for (const l of logs) {
    if (per.length >= 5) break;
    const p = l.module === 'gym' && l.data?.kind === 'strength' ? l.data.primer : undefined;
    const sets = p?.done.reduce((a, d) => a + d.sets, 0) ?? 0;
    if (p?.t0 && p.t1 && sets > 0 && p.t1 > p.t0) per.push((p.t1 - p.t0) / 60000 / sets);
  }
  if (per.length < 3) return PRIMER.minPerSet;
  const m = [...per].sort((a, b) => a - b)[Math.floor(per.length / 2)];
  return Math.min(1.5, Math.max(0.3, m));
}

/** How long the start took in a logged session, minutes (0 without one). */
export function primerSpan(l: SessionLog): number {
  const p = l.data?.kind === 'strength' ? l.data.primer : undefined;
  return p?.t0 && p.t1 && p.t1 > p.t0 ? (p.t1 - p.t0) / 60000 : 0;
}

/** Whether you get the explosive start at all: on unless turned off, never during the hip rehab. */
export function explosiveOn(profile: Profile, now: Date): boolean {
  if (profile.explosive === false || profile.enrollments.gym?.programId === 'hip_rehab') return false;
  if (profile.rehab && !profile.rehab.ended && !profile.rehab.cleared) return false;
  return !rehabCautious(profile, now);
}

/** Minutes the start takes from a session of `minutes` – for the weekly time budget (krav 4). */
export function primerBudget(profile: Profile, minutes: number, now: Date): number {
  if (!explosiveOn(profile, now)) return 0;
  return minutes >= PRIMER.fullFrom ? 5 : minutes >= PRIMER.shortFrom ? 3 : 0;
}

export interface PrimerPlan { items: PrimerItem[]; minutes: number; reason?: string }

/**
 * Today's explosive start: three drills from 45 minutes (two from 30, none under), the two drill sets in
 * turn, the dose by how many starts you have done. Not when tired or ill (jumps need fresh legs), halved in a
 * deload, from the first step back after a break.
 */
export function primerFor(ctx: Pick<ModuleCtx, 'profile' | 'logs' | 'now' | 'checkin'>, type: string, minutes: number, o: { deload?: boolean; comeback?: boolean } = {}): PrimerPlan {
  const none: PrimerPlan = { items: [], minutes: 0 };
  if (type.startsWith('hip') || type.startsWith('core') || !explosiveOn(ctx.profile, ctx.now)) return none;
  if (ctx.checkin.feeling === 'trott' || ctx.checkin.feeling === 'sjuk') {
    return { ...none, reason: 'Ingen explosivstart i dag: hopp kräver pigga ben, och trött ger sämre kvalitet och mer risk. Den är tillbaka nästa pass.' };
  }
  if (minutes < PRIMER.shortFrom) return none;
  const n = primerCount(ctx.logs);
  const hip = !!ctx.profile.rehab;
  let ids = hip ? HIP_SAFE : PRIMER_DRILLS[n % 2];
  if (minutes < PRIMER.fullFrom) ids = ids.slice(0, 2);
  const step = o.comeback ? 0 : primerStep(ctx.logs);
  const items: PrimerItem[] = ids.map((id) => {
    const d = DRILLS[id];
    const [sets, reps] = PRIMER_DOSE[id][step];
    return { id, name: d.name, sets: o.deload ? Math.ceil(sets / 2) : sets, reps, ...(d.sides ? { sides: 2 as const } : {}), cue: d.cue };
  });
  const total = items.reduce((a, i) => a + i.sets, 0);
  const min = Math.max(2, Math.round(primerMinPerSet(ctx.logs) * total));
  const reason = `Explosivstart först, cirka ${min} min: ${items.map((i) => i.name.toLowerCase()).join(', ')} med full kraft och full vila. Förmågan att ta i snabbt avtar tidigare än styrkan och hänger tätare ihop med hur du klarar vardagen [76] – tunga lyft och löpning tränar den inte, kombinationen håller den tvärtom tillbaka [77].`
    + (hip ? ' Med höftprotes: bara låga hopp och explosiva armhävningar.' : '');
  return { items, minutes: min, reason };
}
