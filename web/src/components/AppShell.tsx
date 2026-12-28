import React, { useEffect, useRef } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { m, useReducedMotion } from 'motion/react';
import {
  ChartBarBigIcon,
  ChevronLeftIcon,
  ClipboardListIcon,
  HouseIcon,
  ShoppingBasketIcon,
  UserRoundIcon,
  UtensilsIcon,
  type AnimatedIconHandle,
  type AnimatedIconProps,
} from '@/components/icons';
import { cn } from '@/lib/format';
import { SPRINGS } from '@/lib/motion';
import { useT } from '@/i18n';

interface DockTab {
  to: string;
  labelKey: string;
  Icon: React.ForwardRefExoticComponent<
    AnimatedIconProps & React.RefAttributes<AnimatedIconHandle>
  >;
  match: (pathname: string) => boolean;
}

const DOCK_TABS: readonly DockTab[] = [
  {
    to: '/home',
    labelKey: 'nav.home',
    Icon: HouseIcon,
    match: (p) => p === '/home',
  },
  {
    to: '/meals',
    labelKey: 'nav.meals',
    Icon: ClipboardListIcon,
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
  tab: DockTab;
  active: boolean;
  label: string;
}) {
  const iconRef = useRef<AnimatedIconHandle>(null);
  const prevActive = useRef(active);
  const reduce = useReducedMotion();

  useEffect(() => {
    if (active && !prevActive.current) {
      iconRef.current?.startAnimation();
    }
    prevActive.current = active;
  }, [active]);

  const { Icon } = tab;

  return (
    <Link
      to={tab.to}
      aria-current={active ? 'page' : undefined}
      onClick={() => iconRef.current?.startAnimation()}
      className={cn(
        'relative flex h-12 min-w-[50px] flex-1 select-none flex-col items-center justify-center gap-0.5 rounded-full',
        'transition-colors duration-150 ease-[var(--ease-out)] active:scale-[0.95]',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
        active ? 'text-ink' : 'text-ink-muted hover:text-ink-secondary',
      )}
    >
      {active && (
        <m.span
          layoutId="dock-active-pill"
          transition={reduce ? { duration: 0 } : SPRINGS.gentle}
          className="absolute inset-0 rounded-full bg-surface shadow-[var(--shadow-elev-1)]"
        />
      )}
      <span
        className={cn(
          'relative z-10 flex items-center justify-center',
          active && 'text-brand-text',
        )}
      >
        <Icon ref={iconRef} size={20} strokeWidth={active ? 1.95 : 1.75} duotone={active} />
      </span>
      <span
        className={cn(
          'relative z-10 text-[11px] leading-none',
          active ? 'font-semibold text-ink' : 'font-medium',
        )}
      >
        {label}
      </span>
    </Link>
  );
}

export function AppShell() {
  const location = useLocation();
  const t = useT();
  const hideDock = isDockHiddenRoute(location.pathname);
  const wide = isWideRoute(location.pathname);

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <main
        className="gc-shell"
        data-wide={wide ? 'true' : undefined}
        data-dock={hideDock ? 'hidden' : 'visible'}
      >
        <Outlet />
      </main>

      {!hideDock && (
        <nav
          aria-label="Primary navigation"
          className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-3"
          style={{ paddingBottom: 'max(12px, calc(var(--safe-b) + 8px))' }}
        >
          <div className="pointer-events-auto flex w-full max-w-[432px] items-center gap-0.5 rounded-full bg-[var(--bg-glass)] p-1.5 backdrop-blur-xl backdrop-saturate-150 shadow-[var(--shadow-dock)]">
            {DOCK_TABS.map((tab) => (
              <DockItem
                key={tab.to}
                tab={tab}
                active={tab.match(location.pathname)}
                label={t(tab.labelKey)}
              />
            ))}
          </div>
        </nav>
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

  return (
    <header className={cn('mb-4 flex items-center justify-between gap-3 pt-1', className)}>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {backTo !== undefined && (
          <button
            type="button"
            aria-label={t('common.back')}
            onClick={() =>
              typeof backTo === 'number' ? navigate(backTo) : navigate(backTo)
            }
            className="relative -ms-1.5 inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-secondary transition-colors duration-150 hover:bg-surface-muted hover:text-ink active:scale-[0.95] after:absolute after:left-1/2 after:top-1/2 after:size-11 after:-translate-x-1/2 after:-translate-y-1/2"
          >
            <ChevronLeftIcon size={22} />
          </button>
        )}
        <div className="min-w-0">
          <h1
            tabIndex={-1}
            className="truncate text-[24px] font-bold leading-[30px] tracking-[-0.02em] text-ink outline-none"
          >
            {title}
          </h1>
          {subtitle && (
            <p className="mt-0.5 truncate text-xs font-medium text-ink-muted">
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
    </header>
  );
}
