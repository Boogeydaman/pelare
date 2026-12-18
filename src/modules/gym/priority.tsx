// Krav 4: your priority per muscle – focus (×1.3) for 1–3 muscles a block, maintenance (×0.4) for muscles you
// only want to keep. Shown on the gym program page; the targets and every choice of exercise follow it.
import { useCtx } from '../../core/ctx';
import { saveProfile } from '../../core/db';
import { color } from '../../shared/ui/kit';
import { MUSCLE_NAME, type Muscle } from './exercises';
import { MUSCLE_TARGET, type Priority } from './config';
import { muscleTargets } from './planner';

const NEXT: Record<Priority, Priority> = { normal: 'fokus', fokus: 'underhåll', underhåll: 'normal' };
const LABEL: Record<Priority, string> = { normal: 'Normal', fokus: 'Fokus', underhåll: 'Underhåll' };
export const MAX_FOCUS = 3;

export function MusclePriority() {
  const ctx = useCtx();
  if (!ctx || ctx.profile.enrollments.gym?.programId === 'hip_rehab') return null;
  const p = ctx.profile;
  const prio = p.musclePriority ?? {};
  const T = muscleTargets(ctx);
  const focus = Object.values(prio).filter((v) => v === 'fokus').length;
  const set = (m: Muscle) => {
    let next = NEXT[prio[m] ?? 'normal'];
    if (next === 'fokus' && focus >= MAX_FOCUS) next = 'underhåll';
    const all = { ...prio };
    if (next === 'normal') delete all[m]; else all[m] = next;
    void saveProfile({ ...p, musclePriority: all });
  };
  const muscles = Object.keys(MUSCLE_TARGET) as Muscle[];
  return (
    <section className="mt-6 rounded-[24px] px-5 py-4" style={{ background: color('gym', 0.08) }}>
      <div className="text-[13px] font-medium" style={{ color: color('gym') }}>Prioritet per muskel</div>
      <p className="mt-1 text-[14px] leading-snug text-ink2">
        Tryck för att växla. Fokus ger 30 % fler set (högst {MAX_FOCUS} muskler), underhåll ungefär en tredjedel – det räcker för att behålla musklerna. Siffrorna är set de senaste sju dagarna: minst–mål.
        {T.note ? ` ${T.note}` : ''}
      </p>
      <ul className="mt-3 grid grid-cols-2 gap-2">
        {muscles.map((m) => {
          const v = prio[m] ?? 'normal';
          const t = T.per[m];
          return (
            <li key={m}>
              <button onClick={() => set(m)} aria-label={`${MUSCLE_NAME[m]}: ${LABEL[v]}. Tryck för att ändra.`}
                className="flex w-full items-center justify-between rounded-2xl px-3 py-2.5 text-left"
                style={{ background: v === 'fokus' ? color('gym') : v === 'underhåll' ? color('gym', 0.05) : color('gym', 0.14), color: v === 'fokus' ? 'rgb(var(--onpillar))' : undefined }}>
                <span>
                  <span className="block text-[15px] font-medium leading-tight">{MUSCLE_NAME[m]}</span>
                  <span className="block text-[12px] opacity-80">{LABEL[v]}</span>
                </span>
                {t && <span className="num text-[13px]">{String(t.min).replace('.', ',')}–{String(t.goal).replace('.', ',')}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
