// Vibration that also works with the screen off during a run: the native vibrator in the Android app,
// the browser's vibrate() on the web. A pattern is on/off times in milliseconds, like navigator.vibrate.
import { NATIVE } from './native';

/** The running signals: different rhythms, so they can be told apart without looking. */
export const BUZZ = {
  /** Many quick buzzes: you are running too fast – ease off. */
  fast: [90, 90, 90, 90, 90],
  /** Two long buzzes: too slow – speed up. */
  slow: [450, 250, 450],
  /** One short buzz: good pace, in the green. */
  good: [120],
  /** One long buzz: a new part of the session starts. */
  segment: [800],
  /** Three long buzzes: the session is done. */
  done: [500, 200, 500, 200, 500],
};

export async function buzz(pattern: number[]) {
  try {
    if (NATIVE) {
      const { Haptics } = await import('@capacitor/haptics');
      let t = 0;
      pattern.forEach((ms, k) => {
        if (k % 2 === 0) setTimeout(() => { Haptics.vibrate({ duration: ms }).catch(() => {}); }, t);
        t += ms;
      });
      return;
    }
    navigator.vibrate?.(pattern);
  } catch { /* no vibrator */ }
}
