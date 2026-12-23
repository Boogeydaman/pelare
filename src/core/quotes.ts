// The lines on the start screen and the one a day on Idag.

/** Short, well-known lines and principles from Jocko Willink, in his own words. Only what he has actually said goes here. */
export const JOCKO = [
  'Discipline equals freedom.',
  "Don't count on motivation. Count on discipline.",
  'Get after it.',
  'Good.',
  'Default: aggressive.',
  "It's not what you preach, it's what you tolerate.",
  'Extreme ownership.',
  'Prioritize and execute.',
];
/** The app's own lines in the same spirit – never shown with his name. */
export const OWN = [
  'Inga ursäkter. Bara nästa set.',
  'Du behöver inte känna för det. Du behöver göra det.',
  'Trött? Bra. Då räknas det.',
  'Ingen kommer och gör det åt dig.',
  'Disciplinen dyker upp när lusten uteblir.',
  'Klockan ringde. Du gick upp. Fortsätt så.',
  'Gör det svåra först. Resten är lätt.',
  'Regn är inget hinder. Det är väder.',
  'Den du blir om ett år tränar i dag.',
  'Sluta förhandla med dig själv.',
  'Små steg. Varje dag. Utan undantag.',
  'Dåligt pass? Bra. Nu vet du vad du ska jobba på.',
];

export interface Line { text: string; by?: string }
/** Every other line is Jocko's, every other the app's own; all are shown before any comes back. */
export const lineAt = (k: number): Line => {
  const i = Math.floor(k / 2);
  return k % 2 === 0 ? { text: JOCKO[i % JOCKO.length], by: 'Jocko Willink' } : { text: OWN[i % OWN.length] };
};
export const quoteOfDay = (now: Date) => JOCKO[Math.floor((now.getTime() - new Date(now.getFullYear(), 0, 0).getTime()) / 864e5) % JOCKO.length];

/** The typewriter's pause after a character, ms: uneven like a person typing, longer after a sentence. r = 0–1. */
export const keyDelay = (ch: string, r: number): number => (/[.?!]/.test(ch) ? 320 : /[,:]/.test(ch) ? 180 : ch === ' ' ? 40 + r * 40 : 28 + r * 50);
