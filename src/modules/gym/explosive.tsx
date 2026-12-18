// The explosive start on the gym program page: what it is, why, and a switch to turn it off.
import { Link } from 'react-router-dom';
import { useCtx } from '../../core/ctx';
import { saveProfile } from '../../core/db';
import { Segmented, color } from '../../shared/ui/kit';
import { explosiveOn } from './primer';

export function ExplosiveSetting() {
  const ctx = useCtx();
  if (!ctx || ctx.profile.enrollments.gym?.programId === 'hip_rehab') return null;
  const p = ctx.profile;
  const on = p.explosive !== false;
  const paused = on && !explosiveOn(p, ctx.now);
  return (
    <section className="mt-6 rounded-[24px] px-5 py-4" style={{ background: color('gym', 0.08) }}>
      <div className="text-[13px] font-medium" style={{ color: color('gym') }}>Explosivstart</div>
      <p className="mt-1 text-[14px] leading-snug text-ink2">
        Cirka 5 minuter hopp med full kraft först i varje gympass, med längre vila emellan. Förmågan att ta i snabbt är det första som försvinner med åren, och varken tunga lyft eller löpning tränar den. Hoppar du över den i ett pass går det lika bra.
        {p.rehab && !paused && on ? ' Med höftprotes: bara låga hopp och explosiva armhävningar.' : ''}
      </p>
      {paused && <p className="mt-2 text-[14px] leading-snug">Pausad tills du har fått klartecken för fri träning efter höftoperationen.</p>}
      <div className="mt-3">
        <Segmented label="Explosivstart" value={on ? 'on' : 'off'} onChange={(v) => { const { explosive: _, ...rest } = p; void saveProfile(v === 'on' ? rest : { ...rest, explosive: false }); }}
          options={[{ value: 'on', label: 'På' }, { value: 'off', label: 'Av' }]} />
      </div>
      <Link to="/las/explosivt" className="mt-3 inline-flex min-h-[40px] items-center text-[14px] font-medium underline underline-offset-4">Därför hoppar du först</Link>
    </section>
  );
}
