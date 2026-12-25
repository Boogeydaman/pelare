import { beforeEach, describe, expect, it, vi } from 'vitest';
import { JOCKO, keyDelay, nextQuote, typeSpeed } from './quotes';

describe('Jocko-citaten', () => {
  beforeEach(() => {
    const m = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } });
  });
  it('ett nytt citat varje gång, och alla visas på båda ställena', () => {
    const splash = new Set<string>(), today = new Set<string>();
    let last = '';
    for (let k = 0; k < JOCKO.length * 3; k++) {
      const a = nextQuote('splash'), b = nextQuote('today');
      expect(a).not.toBe(last); expect(b).not.toBe(a);
      last = b; splash.add(a); today.add(b);
    }
    expect([splash.size, today.size]).toEqual([JOCKO.length, JOCKO.length]);
  });
  it('byter även när bara Idag öppnas', () => {
    const seen = Array.from({ length: JOCKO.length }, () => nextQuote('today'));
    expect(new Set(seen).size).toBe(JOCKO.length);
  });
  it('inga dubbletter, och varje citat är utskrivet inom sju sekunder', () => {
    expect(new Set(JOCKO).size).toBe(JOCKO.length);
    for (const t of JOCKO) expect([...t].reduce((a, c) => a + keyDelay(c, 0.5), 0) * typeSpeed(t), t).toBeLessThan(7500);
  });
});
