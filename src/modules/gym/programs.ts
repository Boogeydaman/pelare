// Gym programs. Each muscle is trained at least twice a week (strength.frequency, A),
// at most ~10 sets per muscle per session (strength.session_cap) and 1–3 exercises per muscle and session.
import type { ProgramOption } from '../../core/types';
import { ALL_HIP_SESSIONS } from './hip';

export interface Slot {
  ex: string;
  sets: number;
  reps?: [number, number]; // overrides the exercise default
  note?: string; // technique, e.g. drop set
  unit?: 'reps' | 'sek';
  rest?: number;
  /** Load as a share of max: of the estimated 1RM, or of a training max (90 % of it). Overrides the RIR rule. */
  pct?: { of: number; base: '1rm' | 'tm' };
  rir?: number; // reps in reserve the slot aims for (default 2)
  pair?: number; // krav 3/5: same number = superset
}

export interface SessionTemplate { type: string; title: string; slots: Slot[] }

export interface GymProgram extends ProgramOption {
  place: 'gym' | 'home';
  source: string;
  sessions: SessionTemplate[];
}

const s = (ex: string, sets: number, note?: string, reps?: [number, number]): Slot => ({ ex, sets, note, reps });
/** Timed interval slot: 3 × 40 s work, 20 s rest. */
const t = (ex: string, note: string): Slot => ({ ex, sets: 3, reps: [40, 40], unit: 'sek', rest: 20, note });
const DROP = 'Sista setet: dropset – sänk vikten 30–40 % och kör till failure igen.';
const TOP = 'Ett tungt toppset (4–6 reps), sedan ett lättare set (8–10 reps).';

export const PROGRAMS: GymProgram[] = [
  {
    id: 'fullbody', name: 'Helkropp 3×', place: 'gym', weeks: 6, perWeek: 3,
    description: 'Två helkroppspass (A och B) som växlar. Varje muskel tränas tre gånger på två veckor och minst två gånger i veckan.',
    source: 'Dr Mike (frekvens, volym), effective reps-videon (A/B-upplägg), regelbas [1][9].',
    sessions: [
      { type: 'full_a', title: 'Helkropp A', slots: [s('squat', 3), s('incline_bench', 3), s('cs_row', 3), s('leg_curl', 2), s('lateral_cable', 2), s('oh_triceps', 2)] },
      { type: 'full_b', title: 'Helkropp B', slots: [s('rdl', 3), s('dips', 3), s('pullup', 3), s('bulgarian', 2), s('preacher_curl', 2), s('calf', 2)] },
    ],
  },
  {
    id: 'upperlower', name: 'Över/under 4×', place: 'gym', weeks: 6, perWeek: 4,
    description: 'Två överkroppspass och två benpass. Ett tungt flerledslyft först, sedan assistansövningar. Med 3 pass i veckan roterar du bara vidare.',
    source: 'Natural 3–4×/v-videon (upplägg, rep-intervall), Dr Mike (1–3 övningar per muskel), regelbas [4][5].',
    sessions: [
      { type: 'upper_a', title: 'Överkropp A', slots: [s('incline_bench', 3), s('lat_pulldown', 3), s('cs_row', 3), s('lateral_cable', 3), s('oh_triceps', 2), s('preacher_curl', 2)] },
      { type: 'lower_a', title: 'Underkropp A', slots: [s('squat', 3), s('rdl', 3), s('leg_curl', 2), s('leg_ext', 2), s('calf', 3), s('cable_crunch', 2)] },
      { type: 'upper_b', title: 'Överkropp B', slots: [s('bench', 3), s('pullup', 3), s('cable_row', 3), s('pec_deck', 2), s('rev_pec_deck', 2), s('bayesian_curl', 2)] },
      { type: 'lower_b', title: 'Underkropp B', slots: [s('hack_squat', 3), s('hip_thrust', 3), s('bulgarian', 2), s('leg_curl', 2), s('calf', 3), s('hanging_knee', 2)] },
    ],
  },
  {
    id: 'minimal', name: 'Minimalist 2×', place: 'gym', weeks: 6, perWeek: 2,
    description: 'Två helkroppspass under 45 minuter. Få set, men varje set går nära failure. Dropset sparar tid.',
    source: 'Minimalistprogrammet (övningsval, toppset, dropset), Dr Mike (minst 2×/v), regelbas [11] minsta dos.',
    sessions: [
      { type: 'min_a', title: 'Helkropp 1', slots: [s('db_press', 2, TOP, [4, 10]), s('db_rdl', 2), s('lat_pulldown', 2, 'Första setet brett grepp, andra smalt underhandsgrepp.'), s('step_up', 1), s('oh_triceps', 1, DROP), s('lateral_cable', 1, DROP), s('calf', 1, DROP)] },
      { type: 'min_b', title: 'Helkropp 2', slots: [s('hack_squat', 2, TOP, [4, 10]), s('incline_bench', 2, 'Kör i par med rodden: vila 30–60 s mellan.'), s('cs_row', 2), s('leg_curl', 1, DROP), s('db_curl', 1, 'Myo-reps: efter failure, vila 3–4 s och kör 4 reps till, upprepa.'), s('cable_crunch', 1, DROP)] },
    ],
  },
  {
    id: 'totalbody', name: 'Helkropp A/B: 7 rörelsemönster', place: 'gym', weeks: 8, perWeek: 3,
    description: 'Två helkroppspass som växlar, byggda på sju rörelsemönster: knäböj, utfall, höftfällning, press, drag, bära och en korrektiv övning. Tunga baslyft på 5 reps, assistans på 10–12.',
    source: 'Total Body A/B-programmet (användarens anteckningar, nivå D), regelbas [1][4].',
    sessions: [
      { type: 'tb_a', title: 'Helkropp A: knäböj och bänk', slots: [
        s('multi_lunge', 2, 'Uppvärmning: två kliv framåt, åt sidan och snett bakåt per ben.'), s('squat', 3, 'Öka vikten när alla 5 reps sitter.', [5, 5]),
        s('hip_thrust', 3, undefined, [10, 12]), s('bench', 3, undefined, [5, 5]), s('chinup', 3, 'Med extra vikt när du klarar 10.', [6, 10]),
        s('farmer_carry', 2, 'Sikta mot halva kroppsvikten i varje hand.'), s('face_pull', 2, '12 strikta reps med utåtrotation.', [12, 12]),
      ] },
      { type: 'tb_b', title: 'Helkropp B: marklyft och press', slots: [
        s('multi_lunge', 2, 'Uppvärmning: två kliv framåt, åt sidan och snett bakåt per ben.'), s('deadlift', 3, 'Öka vikten när alla 5 reps sitter.', [5, 5]),
        s('bb_reverse_lunge', 3, 'Per ben.', [10, 10]), s('ohp', 3, undefined, [5, 5]), s('barbell_row', 3, undefined, [10, 12]),
        s('oh_carry', 2, 'Ungefär en fjärdedel av kroppsvikten i varje hand.'), s('band_walk', 2),
      ] },
    ],
  },
  {
    id: 'allmuscles', name: 'Muskelbygge 4×: alla muskler', place: 'gym', weeks: 8, perWeek: 4,
    description: 'Över- och underkropp två gånger var, med övningar valda för att träffa varje muskel i sträckt läge – även trapezius, underarmar och baksida axlar.',
    source: 'Övningslistan "alla muskler" (användarens anteckningar, nivå D), Dr Mike (1–3 övningar per muskel), regelbas [1][4][5].',
    sessions: [
      { type: 'am_upper1', title: 'Överkropp 1: bröst och lats', slots: [
        s('db_press', 3), s('cable_incline_press', 3), s('high_cable_row', 3), s('straight_arm_pd', 2),
        s('lateral_cable', 3, 'Starta med kabeln snett framför kroppen för djupare sträckning.'), s('skullcrusher', 2), s('wall_curl', 2, 'Sista setet: kliv ut från väggen, fuska upp några till och sänk mycket långsamt.'),
      ] },
      { type: 'am_lower1', title: 'Underkropp 1: framsida lår', slots: [
        s('front_squat', 3), s('rdl', 3), s('ghr', 2), s('calf', 3), s('shrug', 2), s('cable_crunch', 2),
      ] },
      { type: 'am_upper2', title: 'Överkropp 2: press och rodd', slots: [
        s('bench', 3), s('dips', 2, '1,5-stil: botten, halvvägs upp, botten, hela vägen upp = 1 rep. Sista setet: dropset till kroppsvikt.'),
        s('barbell_row', 3), s('rear_delt_row', 2), s('lateral_db', 2, 'Tyngre vikt med lite fart i starten är okej här.'), s('cg_bench', 2), s('hammer_cross', 2),
      ] },
      { type: 'am_lower2', title: 'Underkropp 2: säte och baksida', slots: [
        s('bulgarian', 3), s('hip_thrust', 3), s('leg_curl', 2), s('leg_ext', 2), s('calf', 3), s('farmer_carry', 2), s('hanging_knee', 2),
      ] },
    ],
  },
  {
    id: 'ppl6', name: 'Push/pull/ben 6×', place: 'gym', weeks: 8, perWeek: 6,
    description: 'Sex pass i veckan: ben, press och drag två gånger var – första varvet med fokus på framsida lår, bröst och lats, andra på baksida, axlar och mitt rygg. Tunga basövningar med reps kvar i tanken, sedan isolering nära failure med dropset, myo-reps och 21:or.',
    source: 'Jeff Nippard, push/pull/ben-veckan ur Powerbuilding 2.0 (YouTube, transkript från användaren, nivå D). Sittande bencurl: Maeo m.fl. [31]. Regelbas [1][4][5].',
    sessions: [
      { type: 'ppl_legs1', title: 'Ben 1: framsida lår', slots: [
        { ...s('squat', 3, 'Första setet med 4–5 reps kvar, sista med 2–3.', [4, 4]), pct: { of: 0.8, base: '1rm' } },
        s('rdl', 3, 'Lätt första veckan – rumänska marklyft ger mycket träningsvärk. Höften rakt bakåt, vikten rakt ner.', [10, 10]),
        s('sl_leg_press', 3, 'Per ben. Här ska det gå nära failure – 1–2 reps kvar.', [15, 15]),
        s('leg_ext', 3, 'Sänk på 3–4 sekunder. Sätet lite längre bak så att rectus femoris jobbar mer.', [10, 12]),
        s('leg_curl', 3, 'Sista setet: 10 reps till failure, halvera vikten och kör till failure igen.', [10, 12]),
        s('calf', 2, 'Är ena vaden mindre: myo-reps för den efter seten – 4–5 reps, skaka loss, upprepa tills du inte klarar 4.', [10, 12]),
        s('decline_crunch', 2, 'Superset med bäckentiltplankan.', [10, 15]),
        { ex: 'pelvic_plank', sets: 2, reps: [30, 30], unit: 'sek', note: '30 sekunder per set.' },
      ] },
      { type: 'ppl_push1', title: 'Press 1: bröst', slots: [
        { ...s('bench', 3, 'Kort paus på bröstet.', [8, 8]), pct: { of: 0.725, base: '1rm' } },
        s('machine_ohp', 3, 'Ingen maskin: arnoldpress med hantlar.', [12, 12]),
        s('dips', 3, 'Djup sträckning för bröstet i botten. Inga dipsräcken: armhävningar med händerna på upphöjningar.', [12, 15]),
        s('skullcrusher', 2, 'Sänk på 3 sekunder och lås inte ut i toppen – konstant spänning.', [8, 10]),
        s('lateral_cable', 3, 'Luta dig bort från kabeln. Sista setet: myo-reps – 12 reps, två andetag, 4 till, upprepa tills du inte klarar 4.', [12, 12]),
        s('cable_kickback', 2, 'En sekund upp, en sekund ner. Avsluta när tempot inte håller.', [20, 30]),
      ] },
      { type: 'ppl_pull1', title: 'Drag 1: lats', slots: [
        s('pullup', 3, 'Upprätt kropp, benen rakt ner, bröstet mot stången. Vikt om det är lätt, hjälp om det är tungt.', [6, 6]),
        s('cable_row', 3, 'Armbågarna längs sidorna, dra ner mot magen – inte förbi mittlinjen.', [10, 12]),
        s('kneeling_pullover', 3, 'Inget repmål: en sekund ner, en upp, tills tempot tappar.', [12, 20]),
        s('hammer_curl', 3, 'Lite fusk okej – krama handtaget hårt.', [8, 12]),
        s('incline_curl', 3, 'Strikt: armbågen bakåt och stilla, vrid lillfingret uppåt.', [10, 12]),
      ] },
      { type: 'ppl_legs2', title: 'Ben 2: säte och baksida', slots: [
        { ...s('deadlift', 3, '2–4 reps kvar. Stången rakt upp över mitten av foten, nära benen.', [3, 3]), pct: { of: 0.825, base: '1rm' } },
        s('hack_squat', 3, 'Låt knäna gå fram över tårna. 2–3 reps kvar. Ingen maskin: goblet squat.', [10, 12]),
        s('sl_hip_thrust', 2, 'Per ben. Tippa bäckenet i toppen, hakan nedåt.', [10, 10]),
        s('nordic', 2, 'Superset med ryggresningar.', [4, 8]),
        s('back_ext', 2, 'Händerna bakom huvudet.', [10, 15]),
        s('lp_calf', 3, 'Per ben, svagare benet först.', [8, 10]),
        { ex: 'lsit', sets: 2, reps: [15, 30], unit: 'sek', note: 'Med en viktskiva på låren när 30 sekunder går lätt.' },
      ] },
      { type: 'ppl_push2', title: 'Press 2: axlar', slots: [
        { ...s('ohp', 4, 'Spänn ryggen och knip sätet – inga energiläckor.', [4, 4]), pct: { of: 0.8, base: '1rm' } },
        s('cg_bench', 3, 'Greppet en handbredd smalare än vanligt, armbågarna närmare kroppen. 2–3 reps kvar.', [10, 10]),
        s('cable_crossover', 3, 'Från lågt till högt för övre bröstet. Sista setet: till failure, halvera vikten, failure igen.', [10, 12]),
        s('oh_triceps', 3, 'Armbågen stilla, djup sträckning i botten, kläm i toppen.', [10, 12]),
        s('lateral_db', 3, '21:or: 7 hela, 7 i övre halvan, 7 i nedre halvan.', [21, 21]),
      ] },
      { type: 'ppl_pull2', title: 'Drag 2: mitt rygg', slots: [
        s('lat_pulldown', 3, 'Set 1 brett grepp, set 2 axelbrett, set 3 smalt omvänt grepp – samma vikt hela vägen.', [10, 12]),
        s('cs_row', 3, 'Låt skulderbladen glida isär längst ner och kläm ihop hårt i toppen.', [10, 12]),
        s('face_pull', 2, 'Dra lite uppåt och vrid ut axlarna – för bakre axel, inte bara mitt rygg.', [12, 15]),
        s('incline_shrug', 2, 'Valfri. Använd remmar.', [10, 12]),
        s('reverse_fly', 2, '15 reps med skulderbladen isär, några sekunders vila, sedan 10–15 till där du drar ihop dem.', [15, 15]),
        s('ez_reverse_curl', 2, 'Superset: direkt över till vanlig EZ-curl.', [10, 12]),
        s('ez_curl', 2, undefined, [10, 12]),
      ] },
    ],
  },
  {
    id: 'rolling', name: 'Rullande: alla gympass', place: 'gym', weeks: 12, perWeek: 3,
    description: 'Med 2–3 gympass i veckan och målet att bygga muskler: tre helkroppspass, A, B och C, i fast ordning med samma kärnlista på 17 övningar i block om tio veckor – supersets från start och varje muskel inom sitt mål. Med fler pass eller ett annat mål: alla gympass i appen i en rullande blandning, där varje gång det pass väljs som fyller de senaste sju dagarnas luckor och inte belastar trötta muskler.',
    source: 'Alla gymprogram ovan. Valet: veckovolym per muskel [2] och 48–72 timmars återhämtning [1].',
    sessions: [],
  },
  {
    id: 'hip_rehab', name: 'Efter höftprotes', place: 'home', weeks: 26, perWeek: 3,
    description: 'Förberedelser före operationen och fem faser efteråt som du går vidare i när du klarar kriterierna – från dagliga övningar till tung styrketräning med abduktorerna i fokus. Följ alltid din kirurgs och fysioterapeuts råd.',
    source: 'Svenskt vårdförlopp för höftprotes, 1177, Mass General Brigham-protokollet och en fysioterapeut med egen höftprotes (nivå D).',
    sessions: [],
  },
  {
    id: 'bodyweight', name: 'Kroppsvikt 3×', place: 'home', weeks: 6, perWeek: 3,
    description: 'Helkropp utan vikter. Du blir starkare genom svårare varianter: när du klarar toppen av repintervallet föreslås nästa steg.',
    source: 'Calisthenics Family (topp 10-övningar, 3×/v helkropp), calisthenics per muskelgrupp-videon (progressioner).',
    sessions: [
      { type: 'bw_a', title: 'Kroppsvikt A', slots: [s('decline_pushup', 3), s('chinup', 3), s('pike_pushup', 3), s('bulgarian_bw', 3), s('hollow', 3), s('frog_stand', 2)] },
      { type: 'bw_b', title: 'Kroppsvikt B', slots: [s('pushup', 3), s('pullup', 3), s('bench_dip', 2), s('split_squat', 3), s('sl_rdl', 2), s('tuck_lsit', 3)] },
    ],
  },
  {
    id: 'home_db', name: 'Hemma med hantlar', place: 'home', weeks: 6, perWeek: 3,
    description: 'Hantlar och en stol räcker. Två helkroppspass som växlar.',
    source: 'Regelbas [1][4], övningsval från transkripten.',
    sessions: [
      { type: 'home_a', title: 'Hemmapass A', slots: [s('goblet_squat', 3), s('floor_press', 3), s('db_row', 3), s('db_rdl', 2), s('lateral_db', 2), s('db_oh_triceps', 2)] },
      { type: 'home_b', title: 'Hemmapass B', slots: [s('reverse_lunge', 3), s('db_ohp', 3), s('inverted_row', 3), s('glute_bridge', 2), s('db_curl', 2), s('plank', 2)] },
    ],
  },
  {
    id: 'home20', name: 'Hemma 20 min', place: 'home', weeks: 4, perWeek: 3,
    description: 'Nybörjarpass utan utrustning: sex övningar, 40 sekunder arbete och 20 sekunder vila, tre varv.',
    source: '20 min-följ-med-videon (upplägg och övningar).',
    sessions: [
      { type: 'home20', title: 'Hemma 20 min', slots: [t('split_squat', 'Smal utfallsställning, vikten på främre benet.'), t('knee_pushup', 'Negativa: sänk dig långsamt i full position, reset på knäna.'), t('tuck_lsit', 'Sittande, lyft ett ben i taget.'), t('cossack', 'Brett, byt sida, bara så djupt det känns bra.'), t('floor_y_raise', 'Magliggande, lyft armarna i ett Y – videon saknar rygg, så den här är tillagd.'), t('half_hollow', 'Byt ben varje varv.')] },
    ],
  },
];

// Hip rehab sessions come from hip.ts (phase by phase).
PROGRAMS.find((p) => p.id === 'hip_rehab')!.sessions = ALL_HIP_SESSIONS;

// The rolling program draws from every gym session in the other gym programs.
const ROLLING = PROGRAMS.find((p) => p.id === 'rolling')!;
ROLLING.sessions = PROGRAMS.filter((p) => p.place === 'gym' && p !== ROLLING).flatMap((p) => p.sessions);

export const PROGRAM_BY_ID: Record<string, GymProgram> = Object.fromEntries(PROGRAMS.map((p) => [p.id, p]));
