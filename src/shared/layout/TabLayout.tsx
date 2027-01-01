import { BookOpen, CircleUser, ClipboardList, Gauge, Sun, X } from 'lucide-react';
import { useCtx } from '../../core/ctx';
import { inRehab } from '../../rehab/state';
import { setRehabTheme } from '../../core/theme';
import { useEffect } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useActive } from '../../core/db';
import { MODULE_LIST } from '../../modules/registry';
import { color } from '../ui/kit';

const TABS = [
  { to: '/idag', label: 'Idag', icon: Sun, kind: undefined },
  ...MODULE_LIST.map((m) => ({ to: `/${m.slug}`, label: m.name, icon: m.icon, kind: m.id })),
  { to: '/du', label: 'Du', icon: CircleUser, kind: undefined },
];

// Rehab mode is its own part of the app, with its own tabs.
const REHAB_TABS = [
  { to: '/idag', label: 'I dag', icon: Sun, kind: undefined },
  { to: '/rehab/plan', label: 'Plan', icon: ClipboardList, kind: undefined },
  { to: '/rehab/tester', label: 'Tester', icon: Gauge, kind: undefined },
  { to: '/rehab/las', label: 'Lär dig', icon: BookOpen, kind: undefined },
  { to: '/du', label: 'Du', icon: CircleUser, kind: undefined },
];

export function TabLayout() {
  const { pathname } = useLocation();
  const active = useActive();
  const ctx = useCtx();
  const rehab = inRehab(ctx?.profile, ctx?.now);
  const tabs = rehab ? REHAB_TABS : TABS;
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  useEffect(() => { setRehabTheme(rehab); }, [rehab]);

  return (
    <div className="min-h-full">
      <main className="safe-top mx-auto w-full max-w-lg px-6 pb-28">
        <Outlet />
      </main>
      {active && !(rehab && pathname === '/idag') && (
        <div className="fixed inset-x-0 bottom-[66px] z-40 mx-auto flex max-w-lg items-center rounded-full text-[15px] font-semibold shadow-lg sm:mx-auto"
          style={{ background: color(active.plan.module), color: 'rgb(var(--onpillar))', marginInline: 16 }}>
          <Link to="/pass" className="flex min-w-0 flex-1 items-center justify-between gap-3 py-3 pl-5">
            <span className="truncate">Pass pågår: {active.plan.title}</span><span className="shrink-0">Fortsätt ›</span>
          </Link>
          <Link to="/pass" state={{ close: true }} aria-label="Avsluta passet" className="flex h-12 w-12 shrink-0 items-center justify-center"><X size={20} /></Link>
        </div>
      )}
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-rule bg-paper" aria-label="Huvudmeny">
        <div className="mx-auto flex max-w-lg px-2">
          {tabs.map(({ to, label, icon: Icon, kind }) => (
            <NavLink key={to} to={to} className="flex-1">
              {({ isActive }) => (
                <span className={`flex h-[58px] flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${isActive ? 'text-ink' : 'text-ink2'}`}>
                  <Icon size={22} strokeWidth={isActive ? 2.1 : 1.6} style={isActive && kind ? { color: color(kind) } : isActive && rehab ? { color: 'rgb(var(--rehab))' } : undefined} aria-hidden="true" />
                  {label}
                </span>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  );
}
