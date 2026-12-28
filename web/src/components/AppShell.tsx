import React, { useEffect } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { m, useReducedMotion } from 'motion/react';
import {
  CalendarIcon,
  ChartBarBigIcon,
  ChevronLeftIcon,
  HouseIcon,
  ShoppingBasketIcon,
  UserRoundIcon,
  UtensilsIcon,
  type AnimatedIconHandle,
  type AnimatedIconProps,
} from '@/components/icons';
import { BowlMark } from '@/components/illustrations/KitchenArt';
import { Avatar } from '@/components/ui/Avatar';
import { useApp } from '@/context/AppContext';
import { cn } from '@/lib/format';
import { SPRINGS } from '@/lib/motion';
import { useT } from '@/i18n';

interface NavTab {
  to: string;
  labelKey: string;
  Icon: React.ForwardRefExoticComponent<
    AnimatedIconProps & React.RefAttributes<AnimatedIconHandle>
  >;
  match: (pathname: string) => boolean;
}

const NAV_TABS: readonly NavTab[] = [
  {
    to: '/home',
    labelKey: 'nav.home',
    Icon: HouseIcon,
    match: (p) => p === '/home',
  },
  {
    to: '/meals',
    labelKey: 'nav.meals',
    Icon: CalendarIcon,
    match: (p) => p === '/meals' || p.startsWith('/meals/'),
  },
  {
    to: '/prep',
    labelKey: 'nav.prep',
    Icon: ShoppingBasketIcon,
    match: (p) => p === '/prep' || p.startsWith('/prep/'),
  },
  {
    to: '/dishes',
    labelKey: 'nav.dishes',
    Icon: UtensilsIcon,
    match: (p) => p === '/dishes' || p.startsWith('/dishes/'),
  },
  {
    to: '/stats',
    labelKey: 'nav.stats',
    Icon: ChartBarBigIcon,
    match: (p) => p === '/stats' || p === '/wall',
  },
  {
    to: '/me',
    labelKey: 'nav.me',
    Icon: UserRoundIcon,
    match: (p) => p === '/me' || p === '/admin',
  },
];

function isDockHiddenRoute(pathname: string): boolean {
  if (pathname === '/' || pathname === '/login' || pathname === '/setup') return true;
  if (/^\/meals\/[^/]+\/order\/?$/.test(pathname)) return true;
  return false;
}

function isWideRoute(pathname: string): boolean {
  return (
    pathname.startsWith('/dishes') ||
    pathname.startsWith('/stats') ||
    pathname.startsWith('/admin') ||
    /^\/meals\/[^/]+\/order\/?$/.test(pathname)
  );
}

function DockItem({
  tab,
  active,
  label,
}: {
  tab: NavTab;
  active: boolean;
  label: string;
}) {
  const reduce = useReducedMotion();
  const { Icon } = tab;

  return (
    <Link
      to={tab.to}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'relative flex h-[56px] min-w-0 flex-1 select-none flex-col items-center justify-center gap-[2px] rounded-[40px]',
        'transition-colors duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
        active ? 'text-brand-text' : 'text-ink-muted hover:text-ink',
      )}
    >
      {active && (
        <m.span
          layoutId="dock-active-pill"
          transition={reduce ? { duration: 0 } : SPRINGS.gentle}
          className="absolute inset-0 rounded-[40px] bg-brand-wash"
        />
      )}
      <span className="relative z-10 flex items-center justify-center">
        <Icon size={23} duotone={active} strokeWidth={active ? 2.1 : 1.7} />
      </span>
      <span
        className={cn(
          'relative z-10 text-[11.5px] leading-[15px]',
          active ? 'font-bold' : 'font-medium',
        )}
      >
        {label}
      </span>
    </Link>
  );
}

function DesktopSidebar() {
  const location = useLocation();
  const t = useT();
  const { user, familyName } = useApp();

  return (
    <aside
      aria-label="Primary sidebar navigation"
      className="fixed inset-y-0 start-0 z-30 hidden w-[var(--sidebar-w)] flex-col border-r border-hairline bg-sidebar px-[18px] pt-8 pb-6 lg:flex"
    >
      <Link
        to="/home"
        className="mx-3 mb-10 inline-flex items-center gap-2.5 text-[22px] font-bold tracking-[-0.04em] text-ink"
      >
        <BowlMark size={30} />
        <span className="truncate">{familyName || 'GanCook'}</span>
      </Link>

      <nav className="grid gap-1.5">
        {NAV_TABS.map((tab) => {
          const active = tab.match(location.pathname);
          const { Icon } = tab;
          return (
            <Link
              key={tab.to}
              to={tab.to}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex h-[46px] items-center gap-3.5 rounded-[13px] px-4 text-[16px] transition-colors duration-150',
                'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                active
                  ? 'bg-sidebar-active font-semibold text-ink'
                  : 'font-normal text-ink-muted hover:bg-surface-hover/60 hover:text-ink',
              )}
            >
              <Icon size={20} strokeWidth={active ? 2.05 : 1.75} />
              <span>{t(tab.labelKey)}</span>
            </Link>
          );
        })}
      </nav>

      {user && (
        <Link
          to="/me"
          className="mt-auto flex h-[46px] items-center gap-3 rounded-[13px] px-3 text-[15px] font-medium text-ink transition-colors duration-150 hover:bg-surface-hover/60"
        >
          <Avatar name={user.name} avatarPath={user.avatarPath} size="md" className="size-[34px] text-[13px]" />
          <span className="min-w-0 flex-1 truncate">{user.name}</span>
          <span className="text-ink-muted" aria-hidden="true">
            ···
          </span>
        </Link>
      )}
    </aside>
  );
}

export function AppShell() {
  const location = useLocation();
  const t = useT();
  const hideDock = isDockHiddenRoute(location.pathname);
  const wide = isWideRoute(location.pathname);

  // Sync visualViewport height & soft-keyboard offset for iPhone Safari / standalone PWA
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const root = document.documentElement;
    const vv = window.visualViewport;

    const updateViewport = () => {
      const vh = vv ? vv.height : window.innerHeight;
      const offsetTop = vv ? vv.offsetTop : 0;
      const kbOffset = Math.max(0, Math.round(window.innerHeight - vh - offsetTop));
      root.style.setProperty('--vvh', `${Math.round(vh)}px`);
      root.style.setProperty('--kb-offset', `${kbOffset}px`);
      if (kbOffset > 100 && window.innerWidth < 1024) {
        root.setAttribute('data-kb-open', 'true');
      } else {
        root.removeAttribute('data-kb-open');
      }
    };

    updateViewport();
    vv?.addEventListener('resize', updateViewport);
    vv?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    return () => {
      vv?.removeEventListener('resize', updateViewport);
      vv?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
      root.removeAttribute('data-kb-open');
      root.style.removeProperty('--vvh');
      root.style.removeProperty('--kb-offset');
    };
  }, []);

  // Keep scroll position clean on route transitions without forced smooth scrolling
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    }
  }, [location.pathname]);

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      {!hideDock && <DesktopSidebar />}

      <main
        className="gc-shell"
        data-wide={wide ? 'true' : undefined}
        data-dock={hideDock ? 'hidden' : 'visible'}
        data-sidebar={!hideDock ? 'true' : undefined}
      >
        <Outlet />
      </main>

      {!hideDock && (
        <>
          <div
            aria-hidden="true"
            className="gc-mobile-dock gc-bottom-fade pointer-events-none fixed inset-x-0 bottom-0 z-30 h-[116px] lg:hidden"
          />
          <nav
            aria-label="Primary navigation"
            className="gc-mobile-dock pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-[13px] lg:hidden"
            style={{ paddingBottom: 'max(18px, calc(var(--safe-b) + 12px))' }}
          >
            <div className="gc-glass-bar pointer-events-auto flex h-[66px] w-full max-w-[404px] items-center rounded-[50px] p-[5px]">
              {NAV_TABS.map((tab) => (
                <DockItem
                  key={tab.to}
                  tab={tab}
                  active={tab.match(location.pathname)}
                  label={t(tab.labelKey)}
                />
              ))}
            </div>
          </nav>
        </>
      )}
    </div>
  );
}

export interface PageHeaderProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  backTo?: string | number;
  right?: React.ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  subtitle,
  backTo,
  right,
  className,
}: PageHeaderProps) {
  const navigate = useNavigate();
  const t = useT();

  if (backTo !== undefined) {
    return (
      <header className={cn('mb-4 flex min-h-[60px] items-center justify-between gap-3 pt-1', className)}>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            aria-label={t('common.back')}
            onClick={() =>
              typeof backTo === 'number' ? navigate(backTo) : navigate(backTo)
            }
            className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full -ms-0.5 text-ink transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
          >
            <span className="inline-flex size-10 items-center justify-center rounded-full bg-surface-muted">
              <ChevronLeftIcon size={21} strokeWidth={2} />
            </span>
          </button>
          <div className="min-w-0">
            <h1
              tabIndex={-1}
              className="truncate text-[21px] font-bold leading-[27px] tracking-[-0.02em] text-ink outline-none"
            >
              {title}
            </h1>
            {subtitle && (
              <p className="mt-0.5 truncate text-[13px] leading-[18px] text-ink-muted">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </header>
    );
  }

  return (
    <header
      className={cn(
        'mb-3 flex min-h-[68px] items-center justify-between gap-3 lg:mb-5 lg:min-h-[60px]',
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-baseline gap-3">
        <h1
          tabIndex={-1}
          className="shrink-0 text-[32px] font-bold leading-[42px] tracking-[-0.03em] text-ink outline-none"
        >
          {title}
        </h1>
        {subtitle && (
          <div className="min-w-0 truncate text-[14px] leading-[20px] text-ink-muted">
            {subtitle}
          </div>
        )}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2.5">{right}</div>}
    </header>
  );
}
