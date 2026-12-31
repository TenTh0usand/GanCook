import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowRightIcon,
  ChevronRightIcon,
  MoonIcon,
  PlusIcon,
  ShoppingBasketIcon,
  StoreIcon,
  SunIcon,
  useIconHover,
} from '@/components/icons';
import { BowlMark, RiceBowlArt, SteamBowlIcon } from '@/components/illustrations/KitchenArt';
import { CreateMealSheet } from '@/components/meals/CreateMealSheet';
import { isDefaultMealTitle } from '@/components/meals/MealDrinksAdapter';
import { Button, Skeleton } from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useFridge } from '@/context/FridgeContext';
import { useI18n } from '@/i18n';
import { FridgeWindow, prepRoutes, useFridgeSession } from '@/kit/fridge';
import { MealGreeting, MealTitle } from '@/kit/meal';
import { api } from '@/lib/api';
import {
  cn,
  formatDateLabel,
  formatOrderDeadline,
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

const WEEK_EN_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function formatTodayHeaderDate(
  ymd: string,
  locale: 'zh' | 'en',
  t: (k: string) => string,
): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  if (locale === 'en') {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[m - 1]} ${d} · ${WEEK_EN_SHORT[dow]}`;
  }
  const wLabel = t(WEEK_KEYS[dow]);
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

export default function HomePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { today, timezone, bootstrap } = useApp();
  const { session, summary, recent, appearance, refresh: refreshFridge } = useFridge();
  const { arrivals } = useFridgeSession(session);
  const [arrivalPinnedTop, setArrivalPinnedTop] = useState(
    () => session.snapshot().arrivals.length > 0,
  );
  const { locale, t } = useI18n();

  useEffect(() => {
    if (arrivals.length > 0) {
      setArrivalPinnedTop(true);
    }
  }, [arrivals.length]);
  const heroPlus = useIconHover<HTMLButtonElement>();
  const emptyCtaArrow = useIconHover<HTMLButtonElement>();
  const heroCtaArrow = useIconHover<HTMLAnchorElement>();
  const detailsChev = useIconHover<HTMLAnchorElement>();

  const [homeMeals, setHomeMeals] = useState<MealListItem[]>([]);
  const [recentMeals, setRecentMeals] = useState<MealListItem[]>([]);
  const [serverToday, setServerToday] = useState<string>(today);
  const [featuredDetail, setFeaturedDetail] = useState<MealDetail | null>(null);
  const [brokenCover, setBrokenCover] = useState<string | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<ReadonlySet<string>>(() => new Set());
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
    void refreshFridge();
  }, [loadHome, refreshFridge]);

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
  const onlyToday = secondaryMeals.every((m) => m.date === effectiveToday);

  const showPhoto = heroCoverUrl !== null && heroCoverUrl !== brokenCover;
  const mealDate = featuredMeal && formatDateLabel(featuredMeal.date, effectiveToday, t);
  const isOrdering = featuredMeal?.kind === 'home' && featuredMeal.status === 'ordering';

  const heroActionHref = featuredMeal
    ? `/meals/${featuredMeal.id}${isOrdering ? '/order' : ''}`
    : null;

  const heroActionLabel = isOrdering
    ? locale === 'en' ? 'Order' : '去点菜'
    : locale === 'en' ? 'Details' : '看饭局';

  const diningHHMM = featuredMeal
    ? formatTimeHHMM(featuredMeal.diningTime, timezone)
    : '';
  const deadline = featuredMeal && isOrdering
    ? formatOrderDeadline(featuredMeal.orderDeadline, t, timezone, effectiveToday)
    : null;

  const fridgeWindowEl = (
    <FridgeWindow
      {...appearance}
      session={session}
      summary={summary}
      recent={recent}
      active={location.pathname === '/home'}
      onOpen={() => navigate(prepRoutes.fridge)}
    />
  );

  return (
    <div className="pb-2">
      {/* When returning from Prep with pending arrivals, elevate FridgeWindow above the fold
          so the full cabinet, drop landing zone, and "View fridge" pill sit well above the bottom dock. */}
      {arrivalPinnedTop && (
        <section
          className="mb-8 pt-1 lg:mb-8 lg:pt-0"
          data-home-fridge-section="true"
          data-home-fridge-pinned="true"
        >
          {fridgeWindowEl}
        </section>
      )}

      {loading ? (
        <div className="space-y-6">
          <Skeleton className="h-[374px] w-full rounded-[32px]" />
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
        <section className="relative flex flex-wrap-reverse items-center justify-between gap-3 overflow-hidden rounded-[26px] bg-[var(--hero-art-bg)] px-[21px] py-[25px] text-[var(--hero-art-ink)]">
          <RiceBowlArt className="order-last mx-auto w-[min(55%,220px)]" />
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
              {...emptyCtaArrow.activationProps}
              onClick={() => setCreateOpen(true)}
              className="group/hcta mt-6 inline-flex min-h-[44px] cursor-pointer items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              <span
                data-press-inner="true"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[var(--hero-art-btn-bg)] px-4 text-[15px] font-semibold text-[var(--hero-art-btn-fg)] transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/hcta:scale-[0.97] motion-reduce:transition-none motion-reduce:group-active/hcta:scale-100"
              >
                <span>{t('home.openMeal')}</span>
                <ArrowRightIcon ref={emptyCtaArrow.ref} size={16} strokeWidth={2.2} />
              </span>
            </button>
          </div>
        </section>
      ) : (
        <>
          <section
            className={cn(
              'relative isolate flex flex-col justify-between overflow-hidden px-5 pb-7 lg:min-h-[396px] lg:px-9 lg:pt-7 lg:pb-9',
              arrivalPinnedTop
                ? 'mx-0 mt-0 min-h-[360px] rounded-[32px] pt-5'
                : '-mx-[20px] -mt-[calc(6px+var(--safe-t))] min-h-[calc(374px+var(--safe-t))] rounded-b-[32px] pt-[calc(14px+var(--safe-t))] min-[501px]:mx-0 min-[501px]:mt-0 min-[501px]:rounded-t-[32px]',
              showPhoto
                ? 'bg-[#21170e] text-white text-shadow-sm'
                : 'bg-linear-to-br from-[var(--hero-art-bg)] to-[var(--hero-art-end)] text-[var(--hero-art-ink)]',
            )}
          >
            {showPhoto ? (
              <>
                <img
                  src={heroCoverUrl}
                  alt=""
                  fetchPriority="high"
                  onError={() => setBrokenCover(heroCoverUrl)}
                  className="absolute inset-0 -z-20 size-full object-cover object-[50%_56%]"
                />
                <div
                  aria-hidden="true"
                  className="absolute inset-0 -z-10"
                  style={{ background: 'linear-gradient(180deg, rgba(16,9,2,0.72) 0%, rgba(16,9,2,0.34) 24%, transparent 42%, transparent 48%, rgba(16,9,2,0.78) 70%, rgba(14,8,4,0.95) 99%), radial-gradient(ellipse at left bottom, rgba(16,9,1,0.58), transparent 65%)' }}
                />
              </>
            ) : (
              <RiceBowlArt className="absolute top-[calc(54px+var(--safe-t))] right-3 -z-10 w-[min(54%,218px)] lg:top-6 lg:right-[14%] lg:w-[320px]" />
            )}

            <div className="flex items-center gap-2">
              <BowlMark size={29} className="lg:hidden" />
              <span className="text-[15px] font-semibold tracking-[-0.01em]">{dateDisplay}</span>
              <button
                type="button"
                aria-label={t('home.openMeal')}
                {...heroPlus.activationProps}
                onClick={() => setCreateOpen(true)}
                className="group/hplus ml-auto grid size-11 cursor-pointer place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
              >
                <span
                  data-press-inner="true"
                  className={cn(
                    'grid size-11 place-items-center rounded-full border transition-[transform,scale,background-color] duration-100 ease-[var(--ease-out)] group-active/hplus:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/hplus:scale-100',
                    showPhoto
                      ? 'border-white/35 bg-black/42 backdrop-blur-md shadow-[inset_0_0_0_1px_rgba(255,255,255,0.12)] group-hover/hplus:bg-black/55'
                      : 'border-white/60 bg-white/60 group-hover/hplus:bg-white/80 dark:border-white/18 dark:bg-white/12 dark:group-hover/hplus:bg-white/20',
                  )}
                >
                  <PlusIcon ref={heroPlus.ref} size={22} strokeWidth={2} />
                </span>
              </button>
            </div>

            <div className="mt-32 flex flex-wrap items-end justify-between gap-x-3 gap-y-4">
              <Link to={`/meals/${featuredMeal.id}`} className="min-w-0 flex-[1_1_160px]">
                <h1 className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[15px] font-semibold">
                  <span
                    className={cn(
                      'size-2 shrink-0 self-center rounded-full',
                      showPhoto
                        ? 'bg-[#ff9145] shadow-[0_0_0_3px_rgba(232,109,47,0.32)]'
                        : 'bg-[var(--hero-art-dot)]',
                    )}
                  />
                  {isOrdering && featuredMeal.date !== effectiveToday && <span className="shrink-0">{mealDate}</span>}
                  {isDefaultMealTitle(featuredMeal.title) ? (
                    <MealTitle mealType={featuredMeal.mealType} size="inline" />
                  ) : (
                    <span className="truncate">{mealDisplayTitle(featuredMeal, t)}</span>
                  )}
                  <span className="shrink-0 text-[13px] opacity-85">{t(`status.${featuredMeal.status}`)}</span>
                </h1>
                <div className="my-1 flex flex-wrap items-baseline gap-x-2">
                  <time
                    className="text-[clamp(46px,16.5vw,74px)] font-normal leading-[1.04] tracking-[-0.055em]"
                    style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                  >
                    {diningHHMM}
                  </time>
                  <span className="text-[15px] font-semibold">
                    {locale === 'en' ? 'Serve' : '开饭'}
                  </span>
                </div>
                <p className="text-[14px] font-medium opacity-92">
                  {deadline ?? mealDate}
                </p>
                <div className="mt-1 text-[13px] opacity-80">
                  <MealGreeting key={featuredMeal.id} />
                </div>
              </Link>
              {heroActionHref && (
                <Link
                  to={heroActionHref}
                  {...heroCtaArrow.activationProps}
                  className="group/heroact inline-flex min-h-[49px] shrink-0 items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
                >
                  <span
                    data-press-inner="true"
                    className={cn(
                      'inline-flex min-h-[49px] items-center gap-2.5 rounded-full pr-1.5 pl-[18px] text-[16px] font-semibold transition-[transform,scale,background-color] duration-100 ease-[var(--ease-out)] group-active/heroact:scale-[0.97] motion-reduce:transition-none motion-reduce:group-active/heroact:scale-100',
                      showPhoto
                        ? 'bg-[#fffefa] text-[#221d16] text-shadow-none group-hover/heroact:bg-white'
                        : 'bg-[var(--hero-art-btn-bg)] text-[var(--hero-art-btn-fg)]',
                    )}
                  >
                    {heroActionLabel}
                    <span
                      className={cn(
                        'grid size-9 place-items-center rounded-full',
                        showPhoto
                          ? 'bg-[var(--gc-orange-light)] text-white'
                          : 'bg-brand text-brand-fg',
                      )}
                    >
                      <ArrowRightIcon ref={heroCtaArrow.ref} size={16} strokeWidth={2.2} />
                    </span>
                  </span>
                </Link>
              )}
            </div>
          </section>

          <div
            className={cn(
              'lg:mt-8 lg:grid lg:items-start lg:gap-12',
              orderedDishes.length > 0 && secondaryMeals.length > 0
                ? 'lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]'
                : orderedDishes.length === 0 && secondaryMeals.length > 0
                  ? 'lg:grid-cols-2'
                  : undefined,
            )}
          >
          {/* Ordered Dishes 3-Column Photo Strip (shots/01.png & 04.png when dishes exist) */}
          {orderedDishes.length > 0 && (
            <section className="mt-[26px] lg:mt-0">
              <div className="mb-[10px] flex min-h-[36px] items-center justify-between gap-2">
                <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
                  {locale === 'en' ? 'Ordered' : '已点的菜'}
                  <span className="ml-1.5 text-[16px] font-medium text-ink-muted">
                    {orderedDishes.length}
                  </span>
                </h2>
                <Link
                  to={`/meals/${featuredMeal.id}`}
                  data-home-link="meal-details"
                  {...detailsChev.activationProps}
                  className="-my-1.5 -mr-[8px] inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end gap-0.5 rounded-[10px] px-2 text-[14px] text-ink-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
                >
                  <span>{locale === 'en' ? 'Meal details' : '饭局详情'}</span>
                  <ChevronRightIcon ref={detailsChev.ref} size={15} strokeWidth={2} />
                </Link>
              </div>

              <div className="grid grid-cols-3 gap-3 lg:gap-4">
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
                      <div className="relative h-[102px] w-full overflow-hidden rounded-[16px] bg-surface-muted lg:aspect-[4/3] lg:h-auto">
                        {imgSrc && !brokenThumbs.has(imgSrc) ? (
                          <img
                            src={imgSrc}
                            alt={item.dishName}
                            loading="lazy"
                            onError={() =>
                              setBrokenThumbs((prev) => new Set(prev).add(imgSrc))
                            }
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
            <section className="mt-[28px] lg:mt-0">
              <div className="mb-1 flex min-h-[36px] items-center justify-between gap-2">
                <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
                  {orderedDishes.length > 0
                    ? locale === 'en'
                      ? 'Earlier meals'
                      : '更早的饭局'
                    : onlyToday
                      ? locale === 'en'
                        ? "Today's meals"
                        : '今天的饭局'
                      : locale === 'en'
                        ? 'Recent meals'
                        : '最近的饭局'}
                </h2>
                <Link
                  to="/meals"
                  data-home-link="all-meals"
                  className="group/all -my-1.5 -mr-[8px] inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-end gap-0.5 rounded-[10px] px-2 text-[14px] text-ink-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
                >
                  <span
                    data-press-inner="true"
                    className="inline-flex items-center gap-0.5 transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/all:scale-[0.94] motion-reduce:group-active/all:scale-100"
                  >
                    <span>{locale === 'en' ? 'All' : '全部'}</span>
                    <ChevronRightIcon
                      size={15}
                      strokeWidth={2}
                      className="transition-transform duration-150 ease-[var(--ease-out)] group-hover/all:translate-x-[2px] motion-reduce:group-hover/all:translate-x-0"
                    />
                  </span>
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
                      {thumb && !brokenThumbs.has(thumb) ? (
                        <img
                          src={thumb}
                          alt={mealDisplayTitle(meal, t)}
                          loading="lazy"
                          onError={() =>
                            setBrokenThumbs((prev) => new Set(prev).add(thumb))
                          }
                          className="h-[60px] w-[66px] shrink-0 rounded-[15px] object-cover"
                        />
                      ) : (
                        <span className="flex size-[60px] shrink-0 items-center justify-center rounded-[15px] bg-[#fff1d7] text-[#984409] dark:bg-[#2b2216] dark:text-[#f5be62]">
                          <MealSymbol meal={meal} />
                        </span>
                      )}

                      <span className="flex min-w-0 flex-1 flex-col gap-1">
                        <span className="truncate text-[17px] font-semibold leading-[23px] tracking-[-0.015em] text-ink">
                          {isDefaultMealTitle(meal.title) ? (
                            <MealTitle mealType={meal.mealType} size="inline" />
                          ) : (
                            mealDisplayTitle(meal, t)
                          )}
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
            <section className="mt-[28px] lg:mt-0">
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
          </div>

          {/* Family Fridge Window — Normal position below meals when no pending arrival animation */}
          {!arrivalPinnedTop && (
            <section className="mt-7 lg:mt-8" data-home-fridge-section="true">
              {fridgeWindowEl}
            </section>
          )}
        </>
      )}

      {!loading && !error && !featuredMeal && !arrivalPinnedTop && (
        <section className="mt-7 lg:mt-8" data-home-fridge-section="true">
          {fridgeWindowEl}
        </section>
      )}

      <CreateMealSheet
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void loadHome()}
      />
    </div>
  );
}
