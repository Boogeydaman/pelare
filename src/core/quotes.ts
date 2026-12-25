// Jocko Willink's lines, on the start screen and on Idag. Only his own words go here.
export const JOCKO = [
  'Discipline equals freedom.',
  'There is no growth in the comfort zone.',
  'Stop researching every aspect of it and reading all about it and debating the pros and cons of it … Start doing it.',
  "It's not what you preach, it's what you tolerate.",
  'Get after it.',
  'There is no easy way. There is only hard work, late nights, early mornings, practice, rehearsal, repetition, study, sweat, blood, toil, frustration, and discipline.',
  "Don't count on motivation. Count on discipline.",
  'Live in defiance of the weakness and in rebellion against the decay.',
  "That's it. When things are going bad: Don't get all bummed out, don't get startled, don't get frustrated. No. Just look at the issue and say: ‘Good.’",
  'Default aggressive.',
  "Is this what I want to be? This? Is this all I've got – is this everything I can give? Is this going to be my life? Do I accept that?",
  'Prioritize and execute.',
  'Implementing Extreme Ownership requires checking your ego and operating with a high degree of humility. Admitting mistakes, taking ownership, and developing a plan to overcome challenges are integral to any successful team.',
];
export const AUTHOR = 'Jocko Willink';

const LAST_KEY = 'pelare.quoteLast';
/**
 * The next line in turn for a place in the app; all are shown before any comes back. Each place has its own
 * turn, half the list apart, and never repeats the line shown just before – also when that was elsewhere.
 */
export function nextQuote(place: 'splash' | 'today'): string {
  const n = JOCKO.length;
  try {
    const key = `pelare.quote:${place}`;
    const raw = localStorage.getItem(key);
    let k = raw === null ? (place === 'today' ? Math.floor(n / 2) : 0) : (Number(raw) + 1) % n || 0;
    if (JOCKO[k] === localStorage.getItem(LAST_KEY)) k = (k + 1) % n;
    localStorage.setItem(key, String(k));
    localStorage.setItem(LAST_KEY, JOCKO[k]);
    return JOCKO[k];
  } catch { return JOCKO[Math.floor(Math.random() * n)]; }
}

/** Long lines are typed faster, so every line is out within about seven seconds. */
export const typeSpeed = (text: string) => Math.min(1, 95 / text.length);
/** How long the finished line stays, ms: longer lines need more reading. */
export const holdMs = (text: string) => 2400 + Math.max(0, text.length - 50) * 18;

/** The typewriter's pause after a character, ms: uneven like a person typing, longer after a sentence. r = 0–1. */
export const keyDelay = (ch: string, r: number): number => (/[.?!]/.test(ch) ? 320 : /[,:]/.test(ch) ? 180 : ch === ' ' ? 40 + r * 40 : 28 + r * 50);
