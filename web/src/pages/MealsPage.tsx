import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';
import { PageHeader } from '@/components/AppShell';
import {
  CalendarIcon,
  ClipboardListIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from '@/components/icons';
import { CreateMealSheet } from '@/components/meals/CreateMealSheet';
import { MealCard } from '@/components/meals/MealCard';
import {
  Button,
  CardSkeleton,
  EmptyState,
  Input,
  Segmented,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { DURATIONS, EASINGS } from '@/lib/motion';
import { MEAL_TYPE_MAP } from '@/lib/roles';
import type { MealListItem, MealType } from '@/lib/types';

type KindFilter = 'all' | 'home' | 'out';

const MEAL_TYPE_ALIASES: Record<MealType, readonly string[]> = {
  breakfast: ['早餐', '早饭', 'breakfast'],
  lunch: ['午餐', '午饭', '中餐', 'lunch'],
  dinner: ['晚餐', '晚饭', 'dinner'],
  snack: ['加餐', '下午茶', '零食', 'snack'],
  late: ['夜宵', '宵夜', 'late', 'late night'],
};

export default function MealsPage() {
  const { today, timezone } = useApp();
  const { locale, t } = useI18n();
  const reduce = useReducedMotion();

  const [meals, setMeals] = useState<MealListItem[]>([]);
  const [serverToday, setServerToday] = useState<string>(today);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [kindFilter, setKindFilter] = useState<KindFilter>('all');
  const [query, setQuery] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const loadMeals = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.meals.list({ scope: 'all' });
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
  const trimmedQ = query.trim().toLowerCase();
  const hasFilter = kindFilter !== 'all' || trimmedQ.length > 0 || dateFilter.length > 0;

  // Instant in-memory filtering — zero server round-trip lag on keystroke
  const filteredMeals = useMemo(() => {
    return meals.filter((m) => {
      if (kindFilter !== 'all' && m.kind !== kindFilter) return false;
      if (dateFilter && m.date !== dateFilter) return false;
      if (trimmedQ) {
        const hitTitle = m.title?.toLowerCase().includes(trimmedQ) ?? false;
        const hitVenue = m.venueName?.toLowerCase().includes(trimmedQ) ?? false;
        const hitDish = m.dishNames.some((d) => d.toLowerCase().includes(trimmedQ));
        const hitCook = m.cooks.some((c) => c.name.toLowerCase().includes(trimmedQ));
        const hitType =
          t(MEAL_TYPE_MAP[m.mealType].labelKey).toLowerCase().includes(trimmedQ) ||
          MEAL_TYPE_ALIASES[m.mealType].some((a) => a.includes(trimmedQ));
        if (!hitTitle && !hitVenue && !hitDish && !hitCook && !hitType) {
          return false;
        }
      }
      return true;
    });
  }, [meals, kindFilter, dateFilter, trimmedQ, t]);

  const { upcomingMeals, historyMeals } = useMemo(() => {
    const up: MealListItem[] = [];
    const hist: MealListItem[] = [];
    for (const m of filteredMeals) {
      if (m.status === 'ordering' || m.status === 'cooking') {
        up.push(m);
      } else {
        hist.push(m);
      }
    }
    up.sort((a, b) => a.diningTime - b.diningTime);
    hist.sort((a, b) => b.diningTime - a.diningTime);
    return { upcomingMeals: up, historyMeals: hist };
  }, [filteredMeals]);

  const clearFilters = () => {
    setKindFilter('all');
    setQuery('');
    setDateFilter('');
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('meals.title')}
        right={
          <Button
            variant="primary"
            size="sm"
            leadingIcon={<PlusIcon size={15} strokeWidth={2.2} />}
            onClick={() => setCreateOpen(true)}
          >
            {t('home.openMeal')}
          </Button>
        }
      />

      {/* Unified Filter Card: Search + Date (single calendar affordance) + Segmented */}
      <div className="gc-card space-y-2 rounded-[20px] border border-transparent bg-surface p-2.5 shadow-[var(--shadow-elev-1)]">
        <search className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-ink-muted"
            >
              <SearchIcon size={16} />
            </span>
            <Input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('meals.searchPh')}
              aria-label={t('meals.searchPh')}
              className="ps-9 pe-9"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label={t('meals.searchClear')}
                className="absolute end-1.5 top-1/2 inline-flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-surface-muted hover:text-ink"
              >
                <XIcon size={15} />
              </button>
            )}
          </div>

          <div className="relative w-[134px] shrink-0 sm:w-[148px]">
            <Input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              aria-label={t('meals.searchDate')}
              className="relative ps-2.5 pe-8 font-mono text-xs tabular-nums [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:inset-0 [&::-webkit-calendar-picker-indicator]:h-full [&::-webkit-calendar-picker-indicator]:w-full [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-0"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute end-2.5 top-1/2 -translate-y-1/2 text-ink-muted"
            >
              <CalendarIcon size={14} />
            </span>
          </div>
        </search>

        <Segmented<KindFilter>
          layoutId="meals-kind-filter"
          value={kindFilter}
          onChange={setKindFilter}
          ariaLabel={t('meals.title')}
          options={[
            { value: 'all', label: t('meals.filterAll') },
            { value: 'home', label: t('meals.filterHome') },
            { value: 'out', label: t('meals.filterOut') },
          ]}
        />

        {hasFilter && !loading && (
          <div className="flex items-center justify-between px-1 pt-0.5 text-xs text-ink-muted">
            <span className="font-medium tabular-nums">
              {t('meals.searchResult', { n: filteredMeals.length })}
            </span>
            <button
              type="button"
              onClick={clearFilters}
              className="cursor-pointer font-semibold text-brand-text hover:underline"
            >
              {t('meals.searchClear')}
            </button>
          </div>
        )}
      </div>

      {/* Meal Lists */}
      {loading ? (
        <div className="space-y-3">
          <CardSkeleton rows={2} />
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
          icon={<ClipboardListIcon size={22} duotone />}
          title={t('meals.emptyTitle')}
          description={t('meals.emptyDesc')}
          action={
            <Button
              variant="primary"
              leadingIcon={<PlusIcon size={16} />}
              onClick={() => setCreateOpen(true)}
            >
              {t('meals.openFirst')}
            </Button>
          }
        />
      ) : filteredMeals.length === 0 ? (
        <EmptyState
          icon={<SearchIcon size={20} />}
          title={t('meals.searchNone')}
          action={
            <Button variant="secondary" size="sm" onClick={clearFilters}>
              {t('meals.searchClear')}
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          {/* Upcoming Section */}
          {upcomingMeals.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center gap-2.5 px-0.5">
                <h2 className="shrink-0 text-[13px] font-bold tracking-[0.01em] text-ink-secondary">
                  {locale === 'en' ? 'Upcoming' : '即将到来'}
                </h2>
                <span aria-hidden="true" className="h-px flex-1 bg-hairline-soft" />
                <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-ink-muted">
                  {upcomingMeals.length}
                </span>
              </div>
              <div className="space-y-2.5">
                {upcomingMeals.map((meal, idx) => (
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
              </div>
            </section>
          )}

          {/* History Section */}
          {historyMeals.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center gap-2.5 px-0.5">
                <h2 className="shrink-0 text-[13px] font-bold tracking-[0.01em] text-ink-secondary">
                  {t('meals.history')}
                </h2>
                <span aria-hidden="true" className="h-px flex-1 bg-hairline-soft" />
                <span className="shrink-0 rounded-full bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-ink-muted">
                  {historyMeals.length}
                </span>
              </div>
              <div className="space-y-2.5">
                {historyMeals.map((meal, idx) => (
                  <m.div
                    key={meal.id}
                    className="gc-cv-auto"
                    initial={reduce || idx >= 6 ? false : { opacity: 0, y: 8 }}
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
              </div>
            </section>
          )}

          {/* Subtle Auto-Purge Hint */}
          <p className="px-1 pt-1 text-center text-xs leading-relaxed text-ink-muted">
            {t('meals.autoPurgeHint')}
          </p>
        </div>
      )}

      <CreateMealSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void loadMeals()}
      />
    </div>
  );
}
