import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '@/components/AppShell';
import {
  ChevronRightIcon,
  MoonIcon,
  PlusIcon,
  ShoppingBasketIcon,
  StoreIcon,
  SunIcon,
} from '@/components/icons';
import { RiceBowlArt, SteamBowlIcon } from '@/components/illustrations/KitchenArt';
import { CreateMealSheet } from '@/components/meals/CreateMealSheet';
import { Button, Skeleton } from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import {
  cn,
  formatDateLabel,
  formatTimeHHMM,
  uploadUrl,
} from '@/lib/format';
import { MEAL_TYPE_MAP } from '@/lib/roles';
import type { MealDetail, MealListItem } from '@/lib/types';

const WEEK_KEYS = [
  'week.sun',
  'week.mon',
  'week.tue',
  'week.wed',
  'week.thu',
  'week.fri',
  'week.sat',
] as const;

function formatTodayHeaderDate(
  ymd: string,
  locale: 'zh' | 'en',
  t: (k: string) => string,
): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const wLabel = t(WEEK_KEYS[dt.getUTCDay()]);
  if (locale === 'en') {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[m - 1]} ${d} · ${wLabel}`;
  }
  return `${m}月${d}日 · 周${wLabel}`;
}

function mealDisplayTitle(meal: MealListItem, t: (k: string) => string): string {
  const trimmed = meal.title?.trim();
  if (trimmed) return trimmed;
  const meta = MEAL_TYPE_MAP[meal.mealType];
  return t(meta.labelKey);
}

function MealSymbol({ meal }: { meal: MealListItem }) {
  if (meal.kind === 'out') {
    return <StoreIcon size={23} strokeWidth={1.8} />;
  }
  if (meal.mealType === 'dinner' || meal.mealType === 'late') {
    return <MoonIcon size={22} strokeWidth={1.8} />;
  }
  return <SunIcon size={23} strokeWidth={1.8} />;
}

function ArrowRightGlyph() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 12h16m-6-6 6 6-6 6" />
    </svg>
  );
}

export default function HomePage() {
  const { today, timezone, bootstrap } = useApp();
  const { locale, t } = useI18n();

  const [homeMeals, setHomeMeals] = useState<MealListItem[]>([]);
  const [recentMeals, setRecentMeals] = useState<MealListItem[]>([]);
  const [serverToday, setServerToday] = useState<string>(today);
  const [featuredDetail, setFeaturedDetail] = useState<MealDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const loadHome = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [homeRes, allRes] = await Promise.all([
        api.meals.list({ scope: 'home' }),
        api.meals.list({ scope: 'all' }),
      ]);
      const effToday = homeRes.today || allRes.today || today;
      setServerToday(effToday);
      setHomeMeals(homeRes.meals);
      setRecentMeals(allRes.meals);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setLoading(false);
    }
  }, [today, t]);

  useEffect(() => {
    void loadHome();
  }, [loadHome]);

  const effectiveToday = serverToday || today;

  // Pick single hero meal: active today/upcoming meal first, then next upcoming, then latest today meal
  const featuredMeal = useMemo<MealListItem | null>(() => {
    const active = homeMeals.find(
      (m) => m.status === 'ordering' || m.status === 'cooking',
    );
    if (active) return active;
    if (homeMeals.length > 0) return homeMeals[0];
    const todayAny = recentMeals.find((m) => m.date === effectiveToday);
    return todayAny ?? recentMeals[0] ?? null;
  }, [homeMeals, recentMeals, effectiveToday]);

  useEffect(() => {
    if (!featuredMeal) {
      setFeaturedDetail(null);
      return;
    }
    let cancelled = false;
    api.meals
      .detail(featuredMeal.id)
      .then((detail) => {
        if (!cancelled) setFeaturedDetail(detail);
      })
      .catch(() => {
        if (!cancelled) setFeaturedDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [featuredMeal]);

  const secondaryMeals = useMemo(() => {
    const seen = new Set<string>(featuredMeal ? [featuredMeal.id] : []);
    const list: MealListItem[] = [];
    for (const m of [...homeMeals, ...recentMeals]) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      list.push(m);
      if (list.length >= 3) break;
    }
    return list;
  }, [featuredMeal, homeMeals, recentMeals]);

  const dateDisplay = formatTodayHeaderDate(effectiveToday, locale, t);
  const todayPrepCount = bootstrap?.todayPrepCount ?? 0;

  // Determine hero cover photo from real meal cover or uploaded photos (never fabricated)
  const heroCoverUrl = useMemo(() => {
    if (!featuredMeal) return null;
    const direct = uploadUrl(featuredMeal.coverThumbPath);
    if (direct) return direct;
    const firstPhoto = featuredDetail?.photos?.[0];
    if (firstPhoto) return uploadUrl(firstPhoto.path || firstPhoto.thumbPath);
    return null;
  }, [featuredMeal, featuredDetail]);

  const orderedDishes = featuredDetail?.orders ?? [];
  const hasTodaySecondary = secondaryMeals.some((m) => m.date === effectiveToday);

  const heroStatusLabel = featuredMeal
    ? featuredMeal.status === 'ordering'
      ? t('status.ordering')
      : featuredMeal.status === 'cooking'
        ? t('status.cooking')
        : featuredMeal.status === 'done'
          ? t('status.done')
          : t('status.cancelled')
    : null;

  const heroActionHref = featuredMeal
    ? featuredMeal.status === 'ordering' && featuredMeal.kind === 'home'
      ? `/meals/${featuredMeal.id}/order`
      : `/meals/${featuredMeal.id}`
    : null;

  const heroActionLabel = featuredMeal
    ? featuredMeal.status === 'ordering' && featuredMeal.kind === 'home'
      ? locale === 'en'
        ? 'Order'
        : '去点菜'
      : locale === 'en'
        ? 'Details'
        : '看饭局'
    : null;

  const diningHHMM = featuredMeal
    ? formatTimeHHMM(featuredMeal.diningTime, timezone)
    : '';
  const deadlineHHMM = featuredMeal
    ? formatTimeHHMM(featuredMeal.orderDeadline, timezone)
    : '';

  return (
    <div className="pb-2">
      {/* Screen Header: 今天 12月28日 · 周一  [+] */}
      <PageHeader
        title={locale === 'en' ? 'Today' : '今天'}
        subtitle={dateDisplay}
        right={
          <button
            type="button"
            aria-label={t('home.openMeal')}
            onClick={() => setCreateOpen(true)}
            className="relative inline-flex size-10 cursor-pointer items-center justify-center rounded-full bg-surface-muted text-ink transition-transform duration-150 ease-[var(--ease-out)] hover:bg-surface-hover active:scale-[0.95] after:absolute after:-inset-[3px] after:rounded-full focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
          >
            <PlusIcon size={22} strokeWidth={2} />
          </button>
        }
      />

      {loading ? (
        <div className="space-y-6">
          <Skeleton className="h-[268px] w-full rounded-[26px]" />
          <div className="space-y-3">
            <Skeleton className="h-6 w-28 rounded-lg" />
            <div className="grid grid-cols-3 gap-3">
              <Skeleton className="h-[99px] rounded-[16px]" />
              <Skeleton className="h-[99px] rounded-[16px]" />
              <Skeleton className="h-[99px] rounded-[16px]" />
            </div>
          </div>
        </div>
      ) : error ? (
        <div className="py-12 text-center">
          <p className="text-[15px] text-ink-muted">{error}</p>
          <div className="mt-4">
            <Button variant="secondary" size="sm" onClick={() => void loadHome()}>
              {t('common.retry')}
            </Button>
          </div>
        </div>
      ) : !featuredMeal ? (
        /* Completely empty state — warm wheat card with RiceBowlArt & single primary CTA */
        <section className="relative overflow-hidden rounded-[26px] bg-[var(--hero-art-bg)] px-[21px] py-[25px] text-[var(--hero-art-ink)]">
          <RiceBowlArt className="absolute right-[5px] bottom-[22px] w-[196px]" />
          <div className="relative z-10 max-w-[190px]">
            <h2 className="text-[26px] font-bold leading-[1.25] tracking-[-0.03em]">
              {locale === 'en' ? 'No meals yet' : '今天还没开饭'}
            </h2>
            <p className="mt-2 text-[14px] leading-[1.65] opacity-80">
              {locale === 'en'
                ? 'Start a meal so everyone can pick dishes.'
                : '开一顿饭局，叫上家人一起选想吃的菜。'}
            </p>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="mt-6 inline-flex min-h-[43px] cursor-pointer items-center gap-1.5 rounded-full bg-[var(--hero-art-btn-bg)] px-4 text-[15px] font-semibold text-[var(--hero-art-btn-fg)] transition-transform duration-150 active:scale-[0.97]"
            >
              <span>{t('home.openMeal')}</span>
              <ArrowRightGlyph />
            </button>
          </div>
        </section>
      ) : (
        <>
          {/* Focal Meal Hero: Rich Full-Bleed Photo (01/04) vs. Warm Wheat + RiceBowlArt (03) */}
          {heroCoverUrl ? (
            <section className="relative flex h-[275px] items-end justify-between overflow-hidden rounded-[26px] p-5 text-white lg:h-[320px] lg:p-7">
              <img
                src={heroCoverUrl}
                alt={mealDisplayTitle(featuredMeal, t)}
                className="absolute inset-0 size-full object-cover object-[50%_58%]"
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(0deg, rgba(20, 10, 3, 0.84), transparent 54%)',
                }}
              />

              {/* Top-left frosted status indicator */}
              {heroStatusLabel && (
                <span className="absolute left-4 top-4 z-10 inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-[#1b140f]/60 px-[11px] py-[6px] text-[13px] font-medium text-white backdrop-blur-[14px]">
                  <i
                    aria-hidden="true"
                    className={cn(
                      'inline-block size-[7px] rounded-full',
                      featuredMeal.status === 'ordering'
                        ? 'bg-[#ffb144]'
                        : featuredMeal.status === 'cooking'
                          ? 'bg-[#4cd495]'
                          : 'bg-white/75',
                    )}
                  />
                  {heroStatusLabel}
                </span>
              )}

              {/* Bottom left: Meal title + dining & deadline time */}
              <Link
                to={`/meals/${featuredMeal.id}`}
                className="relative z-10 min-w-0 pr-3 focus-visible:outline-2 focus-visible:outline-white"
              >
                <h2 className="truncate text-[27px] font-bold leading-[1.2] tracking-[-0.03em] text-white">
                  {mealDisplayTitle(featuredMeal, t)}
                </h2>
                <p className="mt-1.5 text-[14px] font-medium leading-[1.4] text-white/90">
                  {featuredMeal.date !== effectiveToday && (
                    <span>
                      {formatDateLabel(featuredMeal.date, effectiveToday, t)}{' '}
                    </span>
                  )}
                  {locale === 'en'
                    ? `${diningHHMM} serve · ${deadlineHHMM} close`
                    : `${diningHHMM} 开饭 · ${deadlineHHMM} 截止`}
                </p>
              </Link>

              {/* Single Primary Action — inverted crisp white pill over dark scrim */}
              {heroActionHref && heroActionLabel && (
                <Link
                  to={heroActionHref}
                  className="relative z-10 inline-flex min-h-[43px] shrink-0 items-center gap-1.5 rounded-full bg-white px-4 text-[15px] font-semibold text-[#191917] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                >
                  <span>{heroActionLabel}</span>
                  <ArrowRightGlyph />
                </Link>
              )}
            </section>
          ) : (
            <section className="relative h-[263px] overflow-hidden rounded-[26px] bg-[var(--hero-art-bg)] px-[21px] py-[25px] text-[var(--hero-art-ink)]">
              <RiceBowlArt className="absolute right-[5px] bottom-[30px] w-[201px]" />

              {heroStatusLabel && (
                <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--hero-art-flag)]">
                  <i
                    aria-hidden="true"
                    className="inline-block size-[7px] rounded-full bg-[var(--hero-art-dot)]"
                  />
                  {heroStatusLabel}
                </span>
              )}

              <Link
                to={`/meals/${featuredMeal.id}`}
                className="relative z-10 mt-5 block max-w-[180px]"
              >
                <h2 className="truncate text-[27px] font-bold leading-[1.22] tracking-[-0.03em]">
                  {mealDisplayTitle(featuredMeal, t)}
                </h2>
                <p className="mt-1.5 text-[14px] leading-[1.75] opacity-85">
                  {locale === 'en' ? (
                    <>
                      {diningHHMM} serve
                      <br />
                      {deadlineHHMM} close
                    </>
                  ) : (
                    <>
                      {diningHHMM} 开饭
                      <br />
                      {deadlineHHMM} 截止
                    </>
                  )}
                </p>
              </Link>

              {heroActionHref && heroActionLabel && (
                <Link
                  to={heroActionHref}
                  className="relative z-10 mt-[22px] inline-flex min-h-[43px] items-center gap-1.5 rounded-full bg-[var(--hero-art-btn-bg)] px-4 text-[15px] font-semibold text-[var(--hero-art-btn-fg)] transition-transform duration-150 ease-[var(--ease-out)] active:scale-[0.97] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
                >
                  <span>{heroActionLabel}</span>
                  <ArrowRightGlyph />
                </Link>
              )}
            </section>
          )}

          {/* Ordered Dishes 3-Column Photo Strip (shots/01.png & 04.png when dishes exist) */}
          {orderedDishes.length > 0 && (
            <section className="mt-[26px]">
              <div className="mb-[14px] flex min-h-[29px] items-baseline justify-between gap-2">
                <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
                  {locale === 'en' ? 'Ordered' : '已点的菜'}
                  <span className="ml-1.5 text-[16px] font-medium text-ink-muted">
                    {orderedDishes.length}
                  </span>
                </h2>
                <Link
                  to={`/meals/${featuredMeal.id}`}
                  className="inline-flex items-center gap-0.5 text-[14px] text-ink-muted transition-colors hover:text-ink"
                >
                  <span>{locale === 'en' ? 'Meal details' : '饭局详情'}</span>
                  <ChevronRightIcon size={15} strokeWidth={2} />
                </Link>
              </div>

              <div className="grid grid-cols-3 gap-3 lg:grid-cols-6 lg:gap-4">
                {orderedDishes.slice(0, 6).map((item, idx) => {
                  const imgSrc = uploadUrl(item.dishImagePath);
                  return (
                    <Link
                      key={item.dishId}
                      to={`/meals/${featuredMeal.id}`}
                      className={cn(
                        'group flex min-w-0 flex-col gap-2 text-left',
                        idx >= 3 && 'hidden lg:flex',
                      )}
                    >
                      <div className="relative h-[99px] w-full overflow-hidden rounded-[16px] bg-surface-muted lg:aspect-[1.25] lg:h-auto">
                        {imgSrc ? (
                          <img
                            src={imgSrc}
                            alt={item.dishName}
                            loading="lazy"
                            className="size-full object-cover transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-[1.03]"
                          />
                        ) : (
                          <div className="flex size-full items-center justify-center text-ink-muted">
                            <SteamBowlIcon size={24} />
                          </div>
                        )}
                      </div>
                      <span className="truncate text-[15px] font-semibold leading-[21px] text-ink">
                        {item.dishName}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {/* Earlier / Today's Other Meals — Cardless Flat Rows (shots/01.png & 03.png) */}
          {secondaryMeals.length > 0 && (
            <section className="mt-[28px]">
              <div className="mb-2 flex min-h-[29px] items-baseline justify-between gap-2">
                <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
                  {orderedDishes.length > 0
                    ? locale === 'en'
                      ? 'Earlier meals'
                      : '更早的饭局'
                    : hasTodaySecondary
                      ? locale === 'en'
                        ? "Today's meals"
                        : '今天的饭局'
                      : locale === 'en'
                        ? 'Recent meals'
                        : '最近的饭局'}
                </h2>
                <Link
                  to="/meals"
                  className="inline-flex items-center gap-0.5 text-[14px] text-ink-muted transition-colors hover:text-ink"
                >
                  <span>{locale === 'en' ? 'All' : '全部'}</span>
                  <ChevronRightIcon size={15} strokeWidth={2} />
                </Link>
              </div>

              <div className="divide-y divide-hairline">
                {secondaryMeals.map((meal) => {
                  const thumb = uploadUrl(meal.coverThumbPath);
                  const dateTxt = formatDateLabel(meal.date, effectiveToday, t);
                  const hhmm = formatTimeHHMM(meal.diningTime, timezone);
                  const dishCount = meal.dishNames.length;
                  const metaLine =
                    meal.kind === 'out'
                      ? `${dateTxt} ${hhmm}${meal.venueName ? ` · ${meal.venueName}` : ''}`
                      : dishCount > 0
                        ? locale === 'en'
                          ? `${dateTxt} ${hhmm} · ${dishCount} dishes`
                          : `${dateTxt} ${hhmm} · ${dishCount} 道菜`
                        : `${dateTxt} ${hhmm}`;
                  const statusText =
                    meal.status === 'ordering'
                      ? t('status.ordering')
                      : meal.status === 'cooking'
                        ? t('status.cooking')
                        : meal.status === 'done'
                          ? t('status.done')
                          : t('status.cancelled');

                  return (
                    <Link
                      key={meal.id}
                      to={`/meals/${meal.id}`}
                      className="flex min-h-[79px] w-full items-center gap-[13px] py-2 transition-opacity duration-150 active:opacity-70"
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={mealDisplayTitle(meal, t)}
                          loading="lazy"
                          className="size-[60px] shrink-0 rounded-[15px] object-cover"
                        />
                      ) : (
                        <span className="flex size-[60px] shrink-0 items-center justify-center rounded-[15px] bg-[#fff1d7] text-[#984409] dark:bg-[#2b2216] dark:text-[#f5be62]">
                          <MealSymbol meal={meal} />
                        </span>
                      )}

                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="truncate text-[17px] font-semibold leading-[23px] tracking-[-0.015em] text-ink">
                          {mealDisplayTitle(meal, t)}
                        </span>
                        <span className="truncate text-[13px] leading-[19px] text-ink-muted">
                          {metaLine}
                        </span>
                      </span>

                      <span
                        className={cn(
                          'shrink-0 text-[13px]',
                          meal.status === 'ordering'
                            ? 'font-medium text-brand-text'
                            : 'text-ink-muted',
                        )}
                      >
                        {statusText}
                      </span>
                      <ChevronRightIcon
                        size={16}
                        strokeWidth={2}
                        className="shrink-0 text-ink-muted opacity-70"
                      />
                    </Link>
                  );
                })}
              </div>
            </section>
          )}

          {/* Kitchen Activity / Prep Row (shown cleanly when sparse/no-orders, matching shots/03.png) */}
          {orderedDishes.length === 0 && (
            <section className="mt-[28px]">
              <div className="mb-2 flex min-h-[29px] items-baseline justify-between">
                <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
                  {locale === 'en' ? 'Kitchen' : '厨房动态'}
                </h2>
              </div>
              <Link
                to="/prep"
                className="flex min-h-[79px] w-full items-center gap-[13px] py-2 transition-opacity duration-150 active:opacity-70"
              >
                <span className="flex size-[60px] shrink-0 items-center justify-center rounded-[15px] bg-[#ecf3e9] text-[#386249] dark:bg-[#162920] dark:text-[#63d4a3]">
                  <ShoppingBasketIcon size={23} strokeWidth={1.8} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-[17px] font-semibold leading-[23px] tracking-[-0.015em] text-ink">
                    {todayPrepCount > 0
                      ? locale === 'en'
                        ? `${todayPrepCount} prep logs today`
                        : `今日已记 ${todayPrepCount} 笔备菜`
                      : locale === 'en'
                        ? 'No prep logged yet'
                        : '还没有备菜记录'}
                  </span>
                  <span className="truncate text-[13px] leading-[19px] text-ink-muted">
                    {locale === 'en'
                      ? 'Record groceries bought or used today'
                      : '记下今天买的食材'}
                  </span>
                </span>
                <ChevronRightIcon
                  size={16}
                  strokeWidth={2}
                  className="shrink-0 text-ink-muted opacity-70"
                />
              </Link>
            </section>
          )}
        </>
      )}

      <CreateMealSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void loadHome()}
      />
    </div>
  );
}
