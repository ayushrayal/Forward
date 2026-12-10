import { LayoutDashboard, MonitorSmartphone, Plus, Settings } from 'lucide-react';
import { NavLink, Outlet } from 'react-router';
import { summarizeConnection } from '../../features/session/connection-summary.js';
import { useSession } from '../../features/session/session-context.js';
import { SessionNotice } from '../../features/session/session-notice.jsx';
import { StatusDot } from '../ui/status-dot.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/devices', label: 'Devices', icon: MonitorSmartphone },
  { to: '/pair', label: 'Pair', icon: Plus },
  { to: '/settings', label: 'Settings', icon: Settings },
];

export function BrandMark({ className = '' }) {
  return (
    <span className={`grid size-9 place-items-center rounded-xl bg-brand text-ink-950 shadow-[0_6px_24px_-8px_rgb(180_243_92/0.7)] ${className}`}>
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M5 12h12M12 6l6 6-6 6" />
      </svg>
    </span>
  );
}

function ConnectionPill() {
  const session = useSession();
  const summary = summarizeConnection(session);
  return (
    <span
      title={summary.detail}
      className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-ink-200"
    >
      <StatusDot tone={summary.tone} />
      {summary.label}
    </span>
  );
}

export function AppShell() {
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[248px_1fr]">
      {/* Desktop sidebar */}
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-white/[0.06] px-4 py-6 md:flex">
        <div className="mb-8 flex items-center gap-3 px-2">
          <BrandMark />
          <span className="text-lg font-bold tracking-tight">Forward</span>
        </div>
        <nav className="flex flex-col gap-1" aria-label="Main">
          {NAV.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  isActive ? 'bg-white/[0.07] text-ink-100' : 'text-ink-300 hover:bg-white/[0.04] hover:text-ink-100'
                }`
              }
            >
              <Icon className="size-[18px]" aria-hidden />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto px-2">
          <ConnectionPill />
        </div>
      </aside>

      <div className="flex min-h-dvh flex-col">
        {/* Mobile header */}
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-white/[0.05] bg-ink-950/75 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-xl md:hidden">
          <div className="flex items-center gap-2.5">
            <BrandMark className="size-8" />
            <span className="text-base font-bold tracking-tight">Forward</span>
          </div>
          <ConnectionPill />
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-5 md:px-8 md:pb-12 md:pt-10">
          <SessionNotice />
          <Outlet />
        </main>

        {/* Mobile tab bar */}
        <nav
          aria-label="Main"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.06] bg-ink-950/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
        >
          <div className="mx-auto grid max-w-md grid-cols-4">
            {NAV.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  `flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors ${isActive ? 'text-brand' : 'text-ink-300'}`
                }
              >
                <Icon className="size-[22px]" aria-hidden />
                {label}
              </NavLink>
            ))}
          </div>
        </nav>
      </div>
    </div>
  );
}
