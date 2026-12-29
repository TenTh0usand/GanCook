import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { PageHeader } from '@/components/AppShell';
import {
  CalendarIcon,
  ChevronDownIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
  useIconHover,
} from '@/components/icons';
import { CreateMealSheet } from '@/components/meals/CreateMealSheet';
import { MealCard } from '@/components/meals/MealCard';
import { AppleSearchBar } from '@/components/menu/MenuBrowser';
import {
  Button,
  EmptyState,
  Segmented,
  Skeleton,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { cn } from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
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

function formatMonthLabel(ymd: string, locale: 'zh' | 'en'): string {
  const parts = ymd.split('-').map(Number);
  const m = parts[1];
  if (!m) return '';
  if (locale === 'en') {
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return names[m - 1] ?? '';
  }
  return `${m}月`;
}

export default function MealsPage() {
  const { today, timezone } = useApp();
  const { locale, t } = useI18n();
  const reduce = useLiveReducedMotion();
  const dateInputRef = useRef<HTMLInputElement>(null);
  const mobileAddIcon = useIconHover();
  const desktopAddIcon = useIconHover();
  const calendarBtnIcon = useIconHover();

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

  // Group into Future / Today / Earlier (shots/02.png: 今天 / 之前)
  const sections = useMemo(() => {
    const future: MealListItem[] = [];
    const todayList: MealListItem[] = [];
    const earlier: MealListItem[] = [];

    for (const m of filteredMeals) {
      if (m.date > effectiveToday) future.push(m);
      else if (m.date === effectiveToday) todayList.push(m);
      else earlier.push(m);
    }

    future.sort((a, b) => a.diningTime - b.diningTime);
    // Today: live ordering first, then newest dining time
    todayList.sort(
      (a, b) =>
        Number(b.status === 'ordering') - Number(a.status === 'ordering') ||
        b.diningTime - a.diningTime,
    );
    earlier.sort((a, b) => b.diningTime - a.diningTime);

    const out: Array<{ key: string; title: string; items: MealListItem[] }> = [];
    if (future.length > 0) {
      out.push({
        key: 'future',
        title: locale === 'en' ? 'Upcoming' : '之后',
        items: future,
      });
    }
    if (todayList.length > 0) {
      out.push({
        key: 'today',
        title: t('date.today'),
        items: todayList,
      });
    }
    if (earlier.length > 0) {
      out.push({
        key: 'earlier',
        title: locale === 'en' ? 'Earlier' : '之前',
        items: earlier,
      });
    }
    return out;
  }, [effectiveToday, filteredMeals, locale, t]);

  const clearFilters = () => {
    setKindFilter('all');
    setQuery('');
    setDateFilter('');
  };

  const openDatePicker = () => {
    const el = dateInputRef.current;
    if (!el) return;
    if (typeof el.showPicker === 'function') {
      try {
        el.showPicker();
        return;
      } catch {
        // fallback to focus/click
      }
    }
    el.focus();
    el.click();
  };

  const monthLabel = formatMonthLabel(dateFilter || effectiveToday, locale);

  return (
    <div className="lg:max-w-[780px]">
      {/* Header: 饭局 12月 ⌄   [+] */}
      <PageHeader
        title={t('meals.title')}
        subtitle={
          <button
            type="button"
            onClick={openDatePicker}
            className="group/month inline-flex cursor-pointer items-center gap-0.5 text-[14px] text-ink-muted hover:text-ink"
          >
            <span>{dateFilter || monthLabel}</span>
            <ChevronDownIcon size={14} triggerKey={dateFilter} />
          </button>
        }
        right={
          <>
            <button
              type="button"
              aria-label={t('home.openMeal')}
              onClick={() => setCreateOpen(true)}
              {...mobileAddIcon.activationProps}
              className="group/add relative inline-flex size-11 cursor-pointer items-center justify-center rounded-full bg-surface-muted text-ink transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] lg:hidden"
            >
              <span
                data-press-inner="true"
                className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/add:scale-[0.94] motion-reduce:group-active/add:scale-100"
              >
                <PlusIcon ref={mobileAddIcon.ref} size={22} strokeWidth={2} />
              </span>
            </button>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              {...desktopAddIcon.activationProps}
              className="group/addd hidden h-[44px] cursor-pointer items-center gap-1.5 rounded-[14px] bg-action px-5 text-[15px] font-semibold text-action-fg transition-colors duration-150 hover:bg-action-hover lg:inline-flex"
            >
              <span
                data-press-inner="true"
                className="inline-flex items-center gap-1.5 transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/addd:scale-[0.96] motion-reduce:group-active/addd:scale-100"
              >
                <PlusIcon ref={desktopAddIcon.ref} size={17} strokeWidth={2.2} />
                <span>{t('home.openMeal')}</span>
              </span>
            </button>
          </>
        }
      />

      {/* Flat Search + 44px Calendar Button + Segmented Filter (Zero Outer Card Box, shots/02.png) */}
      <div className="space-y-4">
        <div className="flex items-center gap-2.5">
          <AppleSearchBar
            value={query}
            onChange={setQuery}
            placeholder={locale === 'en' ? 'Search dishes or meals' : '搜索菜名或饭局'}
            className="flex-1"
          />

          <div className="relative shrink-0">
            <input
              ref={dateInputRef}
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              aria-label={t('meals.searchDate')}
              className="pointer-events-none absolute inset-0 size-full opacity-0"
              tabIndex={-1}
            />
            <AnimatePresence mode="wait" initial={false}>
              {dateFilter ? (
                <button
                  key="clear-date"
                  type="button"
                  onClick={() => setDateFilter('')}
                  aria-label={t('meals.searchClear')}
                  className="group/date inline-flex size-[44px] cursor-pointer items-center justify-center rounded-[15px] bg-brand-wash text-brand-text transition-colors"
                >
                  <m.span
                    data-press-inner="true"
                    initial={reduce ? false : { opacity: 0, scale: 0.78, rotate: -45 }}
                    animate={{ opacity: 1, scale: 1, rotate: 0 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.78 }}
                    transition={reduce ? { duration: 0.08 } : { duration: 0.16, ease: EASINGS.out }}
                    className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/date:scale-[0.94] motion-reduce:group-active/date:scale-100"
                  >
                    <XIcon size={18} strokeWidth={2.2} />
                  </m.span>
                </button>
              ) : (
                <button
                  key="pick-date"
                  type="button"
                  onClick={openDatePicker}
                  aria-label={t('meals.searchDate')}
                  {...calendarBtnIcon.activationProps}
                  className="group/date inline-flex size-[44px] cursor-pointer items-center justify-center rounded-[15px] bg-surface-muted text-ink transition-colors hover:bg-surface-hover"
                >
                  <m.span
                    data-press-inner="true"
                    initial={reduce ? false : { opacity: 0, scale: 0.85 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.85 }}
                    transition={reduce ? { duration: 0.08 } : { duration: 0.16, ease: EASINGS.out }}
                    className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/date:scale-[0.94] motion-reduce:group-active/date:scale-100"
                  >
                    <CalendarIcon ref={calendarBtnIcon.ref} size={20} strokeWidth={1.85} />
                  </m.span>
                </button>
              )}
            </AnimatePresence>
          </div>
        </div>

        <Segmented<KindFilter>
          pills
          fullWidth={false}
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
          <div className="flex items-center justify-between text-[13px] text-ink-muted">
            <span>{t('meals.searchResult', { n: filteredMeals.length })}</span>
            <button
              type="button"
              onClick={clearFilters}
              className="cursor-pointer font-medium text-brand-text"
            >
              {t('meals.searchClear')}
            </button>
          </div>
        )}
      </div>

      {/* Flat Grouped Timeline Schedule */}
      {loading ? (
        <div className="mt-6 space-y-3">
          <Skeleton className="h-[72px] w-full rounded-[15px]" />
          <Skeleton className="h-[72px] w-full rounded-[15px]" />
          <Skeleton className="h-[72px] w-full rounded-[15px]" />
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
          icon={<CalendarIcon size={24} />}
          title={t('meals.emptyTitle')}
          description={t('meals.emptyDesc')}
          action={
            <Button
              variant="primary"
              leadingIcon={<PlusIcon size={17} strokeWidth={2.2} />}
              onClick={() => setCreateOpen(true)}
            >
              {t('meals.openFirst')}
            </Button>
          }
        />
      ) : filteredMeals.length === 0 ? (
        <EmptyState
          icon={<SearchIcon size={22} />}
          title={t('meals.searchNone')}
          action={
            <Button variant="secondary" size="sm" onClick={clearFilters}>
              {t('meals.searchClear')}
            </Button>
          }
        />
      ) : (
        <m.div
          key={`meals-list-${kindFilter}-${dateFilter}`}
          initial={reduce ? false : { opacity: 0.86, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduce ? { duration: 0 } : { duration: 0.15, ease: EASINGS.out }}
        >
          {sections.map((sec) => {
            let lastDate = '';
            return (
              <section key={sec.key} className="mt-6">
                <h2 className="mb-1 text-[19px] font-bold leading-[26px] tracking-[-0.02em] text-ink">
                  {sec.title}
                </h2>
                <div className="divide-y divide-hairline">
                  {sec.items.map((meal) => {
                    const showDate = meal.date !== lastDate;
                    lastDate = meal.date;
                    return (
                      <div key={meal.id} className={cn('gc-cv-auto')}>
                        <MealCard
                          meal={meal}
                          today={effectiveToday}
                          timezone={timezone}
                          showDate={showDate}
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </m.div>
      )}

      <CreateMealSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void loadMeals()}
      />
    </div>
  );
}
