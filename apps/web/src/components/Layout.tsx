import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import type { AuthUser } from '../lib/api.js';
import type { CollectorStatusInfo } from '../lib/format.js';
import { VI } from '../vi.js';
import { CollectorBanner } from './CollectorBanner.js';

interface LayoutProps {
  user: AuthUser | null;
  collector: CollectorStatusInfo | null;
  onLogout: () => void;
  children: ReactNode;
}

export function Layout({ user, collector, onLogout, children }: LayoutProps) {
  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `min-h-9 inline-flex items-center rounded-[100px] px-4 py-2 text-[14px] font-bold tracking-[-0.14px] transition-colors ${
      isActive
        ? 'bg-meta-ink-deep text-meta-canvas border border-transparent'
        : 'bg-meta-canvas text-meta-ink border border-meta-hairline hover:bg-meta-surface-soft'
    }`;

  return (
    <div className="min-h-dvh flex flex-col bg-meta-surface-soft text-meta-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-[100px] focus:bg-meta-primary focus:px-4 focus:py-2 focus:text-white focus:font-bold"
      >
        {VI.nav.skipToContent}
      </a>

      <header
        className="sticky top-0 z-30 border-b border-meta-hairline-soft bg-meta-canvas"
        style={{ boxShadow: 'var(--shadow-sticky)' }}
      >
        <div className="mx-auto flex min-h-16 max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-4">
            <Link to="/" className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="flex h-9 w-9 items-center justify-center rounded-full bg-meta-primary text-base font-bold text-white"
              >
                G
              </span>
              <span className="text-[18px] font-bold tracking-[-0.16px] text-meta-ink-deep">
                {VI.brand}
              </span>
            </Link>
            <nav aria-label="Chính" className="flex flex-wrap items-center gap-2">
              <NavLink to="/" end className={navLinkClass}>
                {VI.nav.explore}
              </NavLink>
              {user && (
                <NavLink to="/groups" className={navLinkClass}>
                  {VI.nav.groups}
                </NavLink>
              )}
              {user?.role === 'admin' && (
                <NavLink to="/settings" className={navLinkClass}>
                  {VI.nav.settings}
                </NavLink>
              )}
              {user && (
                <NavLink to="/tv" className={navLinkClass}>
                  {VI.nav.tvWall}
                </NavLink>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-3 text-[12px] text-meta-steel">
            {user ? (
              <>
                <span className="hidden sm:inline">
                  {user.email} · <strong className="text-meta-ink">{VI.roles[user.role]}</strong>
                </span>
                <button
                  type="button"
                  onClick={onLogout}
                  className="min-h-9 rounded-[100px] border-2 border-[rgba(10,19,23,0.12)] bg-transparent px-4 py-1.5 text-[14px] font-bold tracking-[-0.14px] text-meta-ink-deep hover:border-meta-ink-deep cursor-pointer"
                >
                  {VI.nav.logout}
                </button>
              </>
            ) : (
              <Link
                to="/login"
                className="min-h-9 inline-flex items-center rounded-[100px] bg-meta-primary px-5 py-1.5 text-[14px] font-bold tracking-[-0.14px] text-meta-canvas hover:bg-meta-primary-deep"
              >
                {VI.nav.login}
              </Link>
            )}
          </div>
        </div>
      </header>

      {user && <CollectorBanner collector={collector} />}

      <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-7xl flex-1 px-5 py-8">
        {children}
      </main>
    </div>
  );
}
