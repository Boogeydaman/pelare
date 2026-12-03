// What the week plan said about the coming days, saved once a day. The coach keeps to it (a plan you can
// rely on) unless a safety rule, your day form or a missed session says otherwise – then I dag explains why.
const PLAN_KEY = 'pelare.plan';
export const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

/** Save the plan for the days after today (today's own entry is kept from earlier days). */
export function rememberPlan(days: { date: Date; past: boolean; today: boolean; planned: string[] }[], now: Date) {
  try {
    const old = JSON.parse(localStorage.getItem(PLAN_KEY) ?? '{}') as Record<string, string[]>;
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const keep = Object.fromEntries(Object.entries(old).filter(([k]) => {
      const [y, m, d] = k.split('-').map(Number);
      return new Date(y, m - 1, d).getTime() >= start;
    }));
    for (const d of days) if (!d.past && !d.today) keep[dayKey(d.date)] = d.planned;
    localStorage.setItem(PLAN_KEY, JSON.stringify(keep));
  } catch { /* ignore */ }
}

/** What an earlier day's plan said for this day (gym and/or run), or null. */
export function plannedFor(now: Date): string[] | null {
  try { return (JSON.parse(localStorage.getItem(PLAN_KEY) ?? '{}') as Record<string, string[]>)[dayKey(now)] ?? null; } catch { return null; }
}
