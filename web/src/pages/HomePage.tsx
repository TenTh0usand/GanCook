import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { m, useReducedMotion } from 'motion/react';
import {
  ChartBarBigIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  PlusIcon,
  ShoppingBasketIcon,
  SparklesIcon,
  UtensilsIcon,
  useIconHover,
  type AnimatedIconHandle,
  type AnimatedIconProps,
} from '@/components/icons';
import { CreateMealSheet } from '@/components/meals/CreateMealSheet';
import { MealCard } from '@/components/meals/MealCard';
import {
  Button,
  Card,
  CardSkeleton,
  EmptyState,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { cn } from '@/lib/format';
import { DURATIONS, EASINGS } from '@/lib/motion';
import type { MealListItem } from '@/lib/types';

const WEEK_KEYS = [
  'week.sun',
  'week.mon',
  'week.tue',
  'week.wed',
  'week.thu',
  'week.fri',
  'week.sat',
] as const;

function formatTodayWithWeekday(
  ymd: string,
  locale: 'zh' | 'en',
  t: (k: string) => string,
): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const w = dt.getUTCDay();
  const wLabel = t(WEEK_KEYS[w]);
  return locale === 'en' ? `${ymd} · ${wLabel}` : `${ymd} · 周${wLabel}`;
}

interface ShortcutDef {
  to: string;
  label: string;
  Icon: React.ForwardRefExoticComponent<
    AnimatedIconProps & React.RefAttributes<AnimatedIconHandle>
  >;
  tone: string;
  badge?: string;
}

function ShortcutTile({ item }: { item: ShortcutDef }) {
  const { ref, triggerProps } = useIconHover<HTMLAnchorElement>();
  const { Icon } = item;

  return (
    <Link
      to={item.to}
      {...triggerProps}
      onClick={() => ref.current?.startAnimation()}
      className="gc-card gc-lift group relative flex min-h-[78px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-transparent bg-surface px-2 py-2.5 shadow-[var(--shadow-elev-1)] transition-[box-shadow,transform] duration-150 ease-[var(--ease-out)] hover:shadow-[var(--shadow-elev-hover)] active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
    >
      <span
        className={cn(
          'inline-flex size-9 items-center justify-center rounded-[11px] border shadow-[var(--sheen-top)]',
          item.tone,
        )}
      >
        <Icon ref={ref} size={18} duotone />
      </span>
      <span className="text-xs font-semibold text-ink">{item.label}</span>
      {item.badge && (
        <span className="absolute end-1.5 top-1.5 rounded-full bg-brand px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums text-brand-fg">
          {item.badge}
        </span>
      )}
    </Link>
  );
}

export default function HomePage() {
  const { user, familyName, today, timezone, bootstrap } = useApp();
  const { locale, t } = useI18n();
  const reduce = useReducedMotion();
  const heroPlusHover = useIconHover<HTMLButtonElement>();

  const [meals, setMeals] = useState<MealListItem[]>([]);
  const [serverToday, setServerToday] = useState<string>(today);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const loadMeals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.meals.list({ scope: 'home' });
      setMeals(res.meals);
      setServerToday(res.today || today);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setLoading(false);
    }
  }, [today, t]);

  useEffect(() => {
    void loadMeals();
  }, [loadMeals]);

  const effectiveToday = serverToday || today;
  const dateDisplay = formatTodayWithWeekday(effectiveToday, locale, t);

  const upcomingCount = loading
    ? (bootstrap?.upcomingCount ?? 0)
    : meals.length;
  const todayPrepCount = bootstrap?.todayPrepCount ?? 0;
  const showBriefing = upcomingCount > 0 || todayPrepCount > 0;

  const shortcuts: ShortcutDef[] = [
    {
      to: '/dishes',
      label: t('nav.dishes'),
      Icon: UtensilsIcon,
      tone: 'border-brand-wash-border bg-brand-wash text-brand-wash-fg',
    },
    {
      to: '/prep',
      label: t('nav.prep'),
      Icon: ShoppingBasketIcon,
      tone: 'border-[var(--role-prep-border)] bg-role-prep-bg text-role-prep',
      badge: todayPrepCount > 0 ? String(todayPrepCount) : undefined,
    },
    {
      to: '/meals',
      label: t('nav.meals'),
      Icon: ClipboardListIcon,
      tone: 'border-[var(--role-order-border)] bg-role-order-bg text-role-order',
    },
    {
      to: '/stats',
      label: t('nav.stats'),
      Icon: ChartBarBigIcon,
      tone: 'border-[var(--role-cook-border)] bg-role-cook-bg text-role-cook',
    },
  ];

  return (
    <div className="space-y-5">
      {/* Editorial Dark Hero Greeting Card */}
      <Card
        variant="dark"
        padding="lg"
        className="overflow-hidden shadow-[inset_0_1px_0_oklch(1_0_0/0.12),var(--shadow-elev-1)]"
      >
        {/* Subtle warm golden ambient glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -end-12 -top-14 size-44 rounded-full bg-brand/20 blur-3xl"
        />

        <div className="relative space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/8 px-2.5 py-1 text-xs font-semibold text-white/90">
              <SparklesIcon size={12} className="text-brand" />
              <span className="max-w-[160px] truncate">{familyName}</span>
            </span>
            <span className="font-mono text-xs font-medium tabular-nums text-[var(--ink-on-dark-muted)]">
              {dateDisplay}
            </span>
          </div>

          <div>
            <h1
              tabIndex={-1}
              className="text-[24px] font-bold leading-tight tracking-[-0.02em] text-white outline-none"
            >
              {t('home.hi', { name: user?.name ?? '' })}
            </h1>
            <p className="mt-1 text-sm text-[var(--ink-on-dark-muted)]">
              {t('home.tagline')}
            </p>
          </div>

          {/* Primary Action + Compact Mono Daily Briefing */}
          <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
            <Button
              variant="brand"
              size="md"
              {...heroPlusHover.triggerProps}
              leadingIcon={
                <PlusIcon ref={heroPlusHover.ref} size={17} strokeWidth={2.2} />
              }
              onClick={() => {
                heroPlusHover.ref.current?.startAnimation();
                setCreateOpen(true);
              }}
            >
              {t('home.openMeal')}
            </Button>

            {showBriefing && (
              <span className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-white/12 bg-white/8 px-3 font-mono text-xs font-medium tabular-nums text-white/78">
                <span
                  aria-hidden="true"
                  className="size-1.5 shrink-0 rounded-full bg-brand"
                />
                {t('home.todaySummary', {
                  meals: upcomingCount,
                  prep: todayPrepCount,
                })}
              </span>
            )}
          </div>
        </div>
      </Card>

      {/* Quick Navigation Tiles */}
      <nav aria-label="Quick shortcuts" className="grid grid-cols-4 gap-2">
        {shortcuts.map((item) => (
          <ShortcutTile key={item.to} item={item} />
        ))}
      </nav>

      {/* Upcoming & Today's Meals */}
      <section aria-label={t('home.upcoming')} className="space-y-3">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-[15px] font-bold tracking-[-0.015em] text-ink">
              {t('home.upcoming')}
            </h2>
            {!loading && meals.length > 0 && (
              <span className="rounded-full bg-surface-muted px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-ink-secondary">
                {meals.length}
              </span>
            )}
          </div>

          <Link
            to="/meals"
            className="inline-flex items-center gap-0.5 text-xs font-semibold text-ink-secondary transition-colors duration-150 hover:text-ink"
          >
            <span>{t('home.viewAll')}</span>
            <ChevronRightIcon size={14} />
          </Link>
        </div>

        {loading ? (
          <div className="space-y-3">
            <CardSkeleton rows={2} />
            <CardSkeleton rows={2} />
          </div>
        ) : error ? (
          <EmptyState
            title={error}
            action={
              <Button variant="secondary" size="sm" onClick={() => void loadMeals()}>
                {t('common.retry')}
              </Button>
            }
          />
        ) : meals.length === 0 ? (
          <EmptyState
            icon={<UtensilsIcon size={22} duotone />}
            title={locale === 'en' ? 'No meals planned yet' : '今天还没有饭局'}
            description={t('home.emptyUpcoming')}
            action={
              <Button
                variant="primary"
                leadingIcon={<PlusIcon size={16} />}
                onClick={() => setCreateOpen(true)}
              >
                {t('home.emptyOpenBtn')}
              </Button>
            }
          />
        ) : (
          <div className="space-y-2.5">
            {meals.map((meal, idx) => (
              <m.div
                key={meal.id}
                initial={reduce ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: DURATIONS.fast,
                  delay: Math.min(idx * 0.04, 0.16),
                  ease: EASINGS.out,
                }}
              >
                <MealCard
                  meal={meal}
                  today={effectiveToday}
                  timezone={timezone}
                />
              </m.div>
            ))}

            <Link
              to="/meals"
              className="gc-card gc-lift flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl border border-hairline bg-surface/75 px-4 text-sm font-semibold text-ink-secondary transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] hover:border-hairline-strong hover:bg-surface hover:text-ink active:scale-[0.985]"
            >
              <span>{t('home.viewAll')}</span>
              <ChevronRightIcon size={15} />
            </Link>
          </div>
        )}
      </section>

      <CreateMealSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void loadMeals()}
      />
    </div>
  );
}
