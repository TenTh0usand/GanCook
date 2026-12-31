import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { LayoutGroup, m, useAnimationControls } from 'motion/react';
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
import { prepRoutes } from '@/kit/fridge';
import { SectionNav } from '@/kit/menu';
import { cn } from '@/lib/format';
import { DURATIONS, EASINGS, SPRINGS, useLiveReducedMotion } from '@/lib/motion';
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
    match: (p) => p === '/stats' || p.startsWith('/stats/') || p === '/wall',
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
    pathname.startsWith('/prep/fridge') ||
    pathname.startsWith('/stats') ||
    pathname.startsWith('/admin') ||
    /^\/meals\/[^/]+\/order\/?$/.test(pathname)
  );
}

function getRouteDepth(pathname: string): number {
  if (/^\/meals\/[^/]+\/order\/?$/.test(pathname)) return 2;
  if (/^\/meals\/[^/]+\/?$/.test(pathname)) return 1;
  if (pathname.startsWith('/admin')) return 1;
  return 0;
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
  const reduce = useLiveReducedMotion();
  const [pressed, setPressed] = useState(false);
  const { Icon } = tab;
  const releasePress = () => setPressed(false);

  return (
    <Link
      to={tab.to}
      aria-current={active ? 'page' : undefined}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        setPressed(true);
      }}
      onPointerUp={releasePress}
      onPointerCancel={releasePress}
      onPointerLeave={releasePress}
      onBlur={releasePress}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') setPressed(true);
      }}
      onKeyUp={releasePress}
      className={cn(
        'relative flex h-[56px] min-w-0 flex-1 select-none flex-col items-center justify-center gap-[2px] rounded-[40px]',
        'transition-colors duration-150 ease-[var(--ease-out)]',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
        active ? 'text-brand-text' : 'text-ink-muted hover:text-ink',
      )}
    >
      {active && (
        <m.span
          data-dock-pill="true"
          layoutId="mobile-dock-active-pill"
          transition={reduce ? { duration: 0 } : SPRINGS.gentle}
          className="absolute inset-0 rounded-[40px] bg-brand-wash"
        />
      )}
      <m.span
        animate={reduce ? { scale: 1 } : { scale: pressed ? 0.94 : 1 }}
        transition={
          reduce
            ? { duration: 0 }
            : pressed
              ? { duration: DURATIONS.press, ease: EASINGS.out }
              : SPRINGS.snappy
        }
        className="relative z-10 flex items-center justify-center"
      >
        <Icon
          size={23}
          duotone={active}
          active={active}
          strokeWidth={active ? 2.1 : 1.7}
        />
      </m.span>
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

function SidebarItem({
  tab,
  active,
  label,
}: {
  tab: NavTab;
  active: boolean;
  label: string;
}) {
  const reduce = useLiveReducedMotion();
  const [pressed, setPressed] = useState(false);
  const { Icon } = tab;
  const releasePress = () => setPressed(false);

  return (
    <Link
      to={tab.to}
      aria-current={active ? 'page' : undefined}
      onPointerDown={(e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        setPressed(true);
      }}
      onPointerUp={releasePress}
      onPointerCancel={releasePress}
      onPointerLeave={releasePress}
      onBlur={releasePress}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') setPressed(true);
      }}
      onKeyUp={releasePress}
      className={cn(
        'relative flex h-[46px] items-center gap-3.5 rounded-[13px] px-4 text-[16px] transition-colors duration-150',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
        active
          ? 'font-semibold text-ink'
          : 'font-normal text-ink-muted hover:bg-surface-hover/60 hover:text-ink',
      )}
    >
      {active && (
        <m.span
          data-sidebar-pill="true"
          layoutId="desktop-sidebar-active-pill"
          transition={reduce ? { duration: 0 } : SPRINGS.gentle}
          className="absolute inset-0 rounded-[13px] bg-sidebar-active"
        />
      )}
      <m.span
        animate={reduce ? { scale: 1 } : { scale: pressed ? 0.94 : 1 }}
        transition={
          reduce
            ? { duration: 0 }
            : pressed
              ? { duration: DURATIONS.press, ease: EASINGS.out }
              : SPRINGS.snappy
        }
        className={cn(
          'relative z-10 flex items-center justify-center',
          active && 'text-brand-text',
        )}
      >
        <Icon
          size={20}
          duotone={active}
          active={active}
          strokeWidth={active ? 2.05 : 1.75}
        />
      </m.span>
      <span className="relative z-10">{label}</span>
    </Link>
  );
}

function DesktopSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const t = useT();
  const { user, familyName } = useApp();

  const prepSubValue =
    location.pathname === prepRoutes.fridge
      ? 'fridge'
      : location.pathname.startsWith('/prep')
        ? 'prep'
        : '';

  const menuSubValue =
    location.pathname === '/dishes/prep'
      ? 'ready'
      : location.pathname.startsWith('/dishes')
        ? 'official'
        : '';

  const statsSubValue =
    location.pathname === '/stats/dining'
      ? 'dining'
      : location.pathname === '/stats/notes'
        ? 'notes'
        : location.pathname === '/stats' || location.pathname === '/wall'
          ? 'cooking'
          : '';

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

      <LayoutGroup id="desktop-sidebar-nav">
        <nav className="grid gap-1.5">
          {NAV_TABS.map((tab) => {
            if (tab.to === '/prep') {
              const active = tab.match(location.pathname);
              return (
                <div key={tab.to} data-sidebar-section="prep" className="grid gap-0.5">
                  <SidebarItem
                    tab={tab}
                    active={active}
                    label={t(tab.labelKey)}
                  />
                  <SectionNav
                    section="prep"
                    variant="sidebar"
                    hideParent
                    open={active}
                    value={prepSubValue}
                    onChange={(next) =>
                      navigate(next === 'fridge' ? prepRoutes.fridge : prepRoutes.prep)
                    }
                  />
                </div>
              );
            }
            if (tab.to === '/dishes') {
              const active = tab.match(location.pathname);
              return (
                <div key={tab.to} data-sidebar-section="menu" className="grid gap-0.5">
                  <SidebarItem
                    tab={tab}
                    active={active}
                    label={t(tab.labelKey)}
                  />
                  <SectionNav
                    section="menu"
                    variant="sidebar"
                    hideParent
                    open={active}
                    value={menuSubValue}
                    onChange={(next) =>
                      navigate(next === 'ready' ? '/dishes/prep' : '/dishes')
                    }
                  />
                </div>
              );
            }
            if (tab.to === '/stats') {
              const active = tab.match(location.pathname);
              return (
                <div key={tab.to} data-sidebar-section="stats" className="grid gap-0.5">
                  <SidebarItem
                    tab={tab}
                    active={active}
                    label={t(tab.labelKey)}
                  />
                  <SectionNav
                    section="stats"
                    variant="sidebar"
                    hideParent
                    open={active}
                    value={statsSubValue}
                    onChange={(next) =>
                      navigate(
                        next === 'dining'
                          ? '/stats/dining'
                          : next === 'notes'
                            ? '/stats/notes'
                            : '/stats',
                      )
                    }
                  />
                </div>
              );
            }
            return (
              <SidebarItem
                key={tab.to}
                tab={tab}
                active={tab.match(location.pathname)}
                label={t(tab.labelKey)}
              />
            );
          })}
        </nav>
      </LayoutGroup>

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
  const navType = useNavigationType();
  const reduce = useLiveReducedMotion();
  const t = useT();
  const hideDock = isDockHiddenRoute(location.pathname);
  const wide = isWideRoute(location.pathname);

  // Track previous pathname cleanly and drive directional route entrance without remounting <Outlet />
  const prevPathRef = useRef<string>(location.pathname);
  const stageRef = useRef<HTMLDivElement>(null);
  const stageSeqRef = useRef(0);
  const stageControls = useAnimationControls();

  useLayoutEffect(() => {
    const prevPath = prevPathRef.current;
    if (prevPath === location.pathname) return;
    prevPathRef.current = location.pathname;
    const seq = ++stageSeqRef.current;

    if (reduce) {
      stageControls.stop();
      stageControls.set({ opacity: 1, x: 0, y: 0 });
      if (stageRef.current) stageRef.current.style.transform = '';
      return;
    }

    const isDesktop = typeof window !== 'undefined' && window.innerWidth >= 1024;
    const prevDepth = getRouteDepth(prevPath);
    const currDepth = getRouteDepth(location.pathname);

    let routeInitial: { opacity: number; x: number; y: number };
    let routeDuration: number;

    if (navType === 'POP') {
      // Native browser/iOS edge-back: subtle opacity settle only, never double-slide
      routeInitial = { opacity: 0.92, x: 0, y: 0 };
      routeDuration = 0.12;
    } else if (currDepth > prevDepth) {
      // Entering detail / order / admin: from right 16px (8px desktop), 250ms; start opacity 0.85 to avoid white flash
      routeInitial = { opacity: 0.85, x: isDesktop ? 8 : 16, y: 0 };
      routeDuration = DURATIONS.base;
    } else if (currDepth < prevDepth) {
      // In-app back button to shallower route: from left 12px (6px desktop), 200ms
      routeInitial = { opacity: 0.85, x: isDesktop ? -6 : -12, y: 0 };
      routeDuration = DURATIONS.backEnter;
    } else {
      // Peer 6-Tab switch: upward 4px (2px desktop), 180ms; start opacity 0.85 to preserve warm canvas without white flash
      routeInitial = { opacity: 0.85, x: 0, y: isDesktop ? 2 : 4 };
      routeDuration = DURATIONS.tabEnter;
    }

    stageControls.stop();
    stageControls.set(routeInitial);
    void stageControls
      .start({
        opacity: 1,
        x: 0,
        y: 0,
        transition: { duration: routeDuration, ease: EASINGS.out },
      })
      .then(() => {
        if (stageSeqRef.current === seq && stageRef.current) {
          stageRef.current.style.transform = '';
        }
      });
  }, [location.pathname, navType, reduce, stageControls]);

  useEffect(() => {
    if (reduce) {
      stageSeqRef.current += 1;
      stageControls.stop();
      stageControls.set({ opacity: 1, x: 0, y: 0 });
      if (stageRef.current) stageRef.current.style.transform = '';
    }
  }, [reduce, stageControls]);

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
        className="gc-shell overflow-x-clip"
        data-wide={wide ? 'true' : undefined}
        data-dock={hideDock ? 'hidden' : 'visible'}
        data-sidebar={!hideDock ? 'true' : undefined}
      >
        <m.div
          ref={stageRef}
          data-route-stage="true"
          animate={stageControls}
        >
          <Outlet />
        </m.div>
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
            <LayoutGroup id="mobile-dock-nav">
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
            </LayoutGroup>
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
            data-page-back="true"
            aria-label={t('common.back')}
            onClick={() =>
              typeof backTo === 'number' ? navigate(backTo) : navigate(backTo)
            }
            className="group/back inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full -ms-0.5 text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
          >
            <span
              data-press-inner="true"
              className="inline-flex size-10 items-center justify-center rounded-full bg-surface-muted transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/back:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/back:scale-100"
            >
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
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h1
          tabIndex={-1}
          className="shrink-0 text-[32px] font-bold leading-[42px] tracking-[-0.03em] text-ink outline-none"
        >
          {title}
        </h1>
        {subtitle && (
          <div className="min-w-0 break-words text-[14px] leading-[20px] text-ink-muted">
            {subtitle}
          </div>
        )}
      </div>
      {right && <div className="flex shrink-0 items-center gap-2.5">{right}</div>}
    </header>
  );
}
