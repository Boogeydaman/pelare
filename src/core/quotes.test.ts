import { describe, expect, it } from 'vitest';
import { JOCKO, OWN, keyDelay, lineAt } from './quotes';

describe('Citat på startskärmen', () => {
  it('varannan rad är Jockos med hans namn, varannan appens egen utan namn, och alla visas', () => {
    const seen = Array.from({ length: 2 * Math.max(JOCKO.length, OWN.length) }, (_, k) => lineAt(k));
    seen.forEach((l, k) => { expect(l.by).toBe(k % 2 ? undefined : 'Jocko Willink'); expect(k % 2 ? OWN : JOCKO).toContain(l.text); });
    expect(new Set(seen.map((l) => l.text)).size).toBe(JOCKO.length + OWN.length);
  });
  it('varje rad är utskriven inom fem sekunder', () => {
    for (const t of [...JOCKO, ...OWN]) expect([...t].reduce((a, c) => a + keyDelay(c, 0.5), 0), t).toBeLessThan(5000);
  });
});
