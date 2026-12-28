import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { m, useReducedMotion } from 'motion/react';
import { CheckIcon, ChevronLeftIcon } from '@/components/icons';
import { SteamBowlIcon } from '@/components/illustrations/KitchenArt';
import { MenuBrowser } from '@/components/menu/MenuBrowser';
import {
  Button,
  DialogSheet,
  EmptyState,
  Skeleton,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { cn, formatDateLabel, formatTimeHHMM, uploadUrl } from '@/lib/format';
import { prefersReducedMotion } from '@/lib/motion';
import { MEAL_TYPE_MAP } from '@/lib/roles';
import type { DishItem, MealDetail, MenuData } from '@/lib/types';

function MoreDotsGlyph() {
  return (
    <svg width={21} height={21} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="19" cy="12" r="1.6" />
    </svg>
  );
}

function ChevronDownGlyph() {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export default function MealOrderPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { today, timezone } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();
  const reduce = useReducedMotion();

  const [detail, setDetail] = useState<MealDetail | null>(null);
  const [menu, setMenu] = useState<MenuData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [cartSheetOpen, setCartSheetOpen] = useState(false);
  const [brokenCartImgs, setBrokenCartImgs] = useState<ReadonlySet<string>>(() => new Set());

  // Per-dish server-confirmed vs latest-desired sync queue (serialized per dish; zero optimistic rollback drift)
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [orderCounts, setOrderCounts] = useState<Map<string, number>>(new Map());
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [finishing, setFinishing] = useState(false);

  // Synchronous ref lock + sticky failure flag for exit-sync wait cycles
  const finishingRef = useRef(false);
  const waitCycleFailedRef = useRef(false);

  const selectedIdsRef = useRef<string[]>([]);
  selectedIdsRef.current = selectedIds;
  const orderCountsRef = useRef<Map<string, number>>(new Map());
  orderCountsRef.current = orderCounts;

  const syncMapRef = useRef<
    Map<string, { confirmed: boolean; desired: boolean; baseOtherCount: number }>
  >(new Map());
  const inFlightPromisesRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const activeFlyAnimRef = useRef<Animation | null>(null);

  const loadData = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const [mealRes, menuRes] = await Promise.all([
        api.meals.detail(id),
        api.menu.get(false),
      ]);

      if (!mealRes.canOrder || mealRes.meal.kind === 'out') {
        toast.info(t('err.orderClosed'));
        navigate(`/meals/${id}`, { replace: true });
        return;
      }

      setDetail(mealRes);
      setMenu(menuRes);
      setSelectedIds(mealRes.myOrderDishIds);

      const mySet = new Set(mealRes.myOrderDishIds);
      const counts = new Map<string, number>();
      const nextSyncMap = new Map<
        string,
        { confirmed: boolean; desired: boolean; baseOtherCount: number }
      >();

      for (const grp of mealRes.orders) {
        const total = grp.users.length;
        counts.set(grp.dishId, total);
        const mine = mySet.has(grp.dishId);
        nextSyncMap.set(grp.dishId, {
          confirmed: mine,
          desired: mine,
          baseOtherCount: Math.max(0, total - (mine ? 1 : 0)),
        });
      }
      for (const dishId of mealRes.myOrderDishIds) {
        if (!nextSyncMap.has(dishId)) {
          counts.set(dishId, 1);
          nextSyncMap.set(dishId, {
            confirmed: true,
            desired: true,
            baseOtherCount: 0,
          });
        }
      }

      syncMapRef.current = nextSyncMap;
      inFlightPromisesRef.current.clear();
      finishingRef.current = false;
      waitCycleFailedRef.current = false;
      setFinishing(false);
      setPendingSyncCount(0);
      setOrderCounts(counts);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setLoading(false);
    }
  }, [id, navigate, t, toast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const { dishById, categoryNameMap } = useMemo(() => {
    const map = new Map<string, DishItem>();
    const catMap = new Map<string, string>();
    if (menu) {
      for (const d of menu.dishes) map.set(d.id, d);
      for (const c of menu.categories) catMap.set(c.id, c.name);
    }
    return { dishById: map, categoryNameMap: catMap };
  }, [menu]);

  const orderFallbackMap = useMemo(() => {
    const map = new Map<string, { name: string; imagePath: string | null; category: string | null }>();
    if (detail) {
      for (const o of detail.orders) {
        map.set(o.dishId, {
          name: o.dishName,
          imagePath: o.dishImagePath,
          category: o.dishCategory,
        });
      }
    }
    return map;
  }, [detail]);

  const applyDishVisualState = useCallback(
    (dishId: string, isSelected: boolean, baseOtherCount: number) => {
      setSelectedIds((prev) => {
        if (isSelected) {
          return prev.includes(dishId) ? prev : [...prev, dishId];
        }
        return prev.filter((x) => x !== dishId);
      });

      setOrderCounts((prev) => {
        const next = new Map(prev);
        const total = baseOtherCount + (isSelected ? 1 : 0);
        if (total <= 0) next.delete(dishId);
        else next.set(dishId, total);
        return next;
      });
    },
    [],
  );

  const runDishSync = useCallback(
    (dishId: string): Promise<boolean> => {
      if (!id) return Promise.resolve(true);
      const existing = inFlightPromisesRef.current.get(dishId);
      if (existing) return existing;

      const promise = (async (): Promise<boolean> => {
        let hadError = false;
        try {
          while (true) {
            const entry = syncMapRef.current.get(dishId);
            if (!entry || entry.desired === entry.confirmed) {
              break;
            }
            const targetState = entry.desired;
            try {
              const res = await api.meals.toggleOrder(id, dishId);
              entry.confirmed = res.ordered;
              // If user has not changed intent while this request ran, align UI to authoritative server result
              if (entry.desired === targetState && res.ordered !== targetState) {
                entry.desired = res.ordered;
                applyDishVisualState(dishId, entry.desired, entry.baseOtherCount);
              }
              // Otherwise, if user changed desired again while in flight (desired !== confirmed),
              // the while loop immediately sends the next serialized request to converge!
            } catch (err) {
              hadError = true;
              if (finishingRef.current) {
                waitCycleFailedRef.current = true;
              }
              // Roll back safely to server-confirmed truth, NEVER an intermediate optimistic state
              entry.desired = entry.confirmed;
              applyDishVisualState(dishId, entry.confirmed, entry.baseOtherCount);
              toast.error(err instanceof Error ? err.message : t('err.network'));
              break;
            }
          }
        } finally {
          inFlightPromisesRef.current.delete(dishId);
          setPendingSyncCount(inFlightPromisesRef.current.size);
        }
        return !hadError;
      })();

      inFlightPromisesRef.current.set(dishId, promise);
      setPendingSyncCount(inFlightPromisesRef.current.size);
      return promise;
    },
    [applyDishVisualState, id, t, toast],
  );

  const toggleDishOptimistic = useCallback(
    (dishId: string) => {
      if (!id || finishingRef.current) return;
      let entry = syncMapRef.current.get(dishId);
      if (!entry) {
        const initSelected = selectedIdsRef.current.includes(dishId);
        const curTotal = orderCountsRef.current.get(dishId) ?? 0;
        entry = {
          confirmed: initSelected,
          desired: initSelected,
          baseOtherCount: Math.max(0, curTotal - (initSelected ? 1 : 0)),
        };
        syncMapRef.current.set(dishId, entry);
      }

      const nextDesired = !entry.desired;
      entry.desired = nextDesired;
      applyDishVisualState(dishId, nextDesired, entry.baseOtherCount);
      void runDishSync(dishId);
    },
    [applyDishVisualState, id, runDishSync],
  );

  const incoming = useRef<{ id: string; rect: DOMRect } | null>(null);
  const lastThumbnail = useRef<HTMLSpanElement>(null);

  const handleDishClick = useCallback(
    (dish: DishItem, source: HTMLButtonElement) => {
      if (finishingRef.current) return;
      // Cancel any in-flight fly animation before starting a new one (prevents ghosting on rapid clicks)
      if (activeFlyAnimRef.current) {
        activeFlyAnimRef.current.cancel();
        activeFlyAnimRef.current = null;
      }
      const curDesired =
        syncMapRef.current.get(dish.id)?.desired ?? selectedIdsRef.current.includes(dish.id);
      const image = source.querySelector('img');
      incoming.current = !prefersReducedMotion() && !curDesired && image?.naturalWidth
        ? { id: dish.id, rect: image.getBoundingClientRect() }
        : null;
      toggleDishOptimistic(dish.id);
    },
    [toggleDishOptimistic],
  );

  useLayoutEffect(() => {
    const pending = incoming.current;
    incoming.current = null;
    const thumb = lastThumbnail.current;
    if (!thumb || !pending || selectedIds.at(-1) !== pending.id) return;

    const destination = thumb.getBoundingClientRect();
    if (!destination.width || !thumb.animate) return;
    const start = pending.rect;
    const dx = start.left + (start.width - destination.width) / 2 - destination.left;
    const dy = start.top + (start.height - destination.height) / 2 - destination.top;
    const anim = thumb.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${start.width / destination.width}, ${start.height / destination.height})`, borderRadius: '20%' },
      { transform: `translate(${dx * 0.58 + 24}px, ${dy * 0.58 - 24}px) scale(1.25)`, offset: 0.42 },
      { transform: 'translate(0, 0) scale(1)', borderRadius: '50%' },
    ], { duration: 540, easing: 'cubic-bezier(.24,.04,.18,1)' });
    activeFlyAnimRef.current = anim;
    anim.onfinish = () => {
      if (activeFlyAnimRef.current === anim) activeFlyAnimRef.current = null;
    };
    anim.oncancel = () => {
      if (activeFlyAnimRef.current === anim) activeFlyAnimRef.current = null;
    };
  }, [selectedIds]);

  useEffect(() => {
    return () => {
      activeFlyAnimRef.current?.cancel();
      activeFlyAnimRef.current = null;
    };
  }, []);

  const mealLabel = detail
    ? t(MEAL_TYPE_MAP[detail.meal.mealType].labelKey)
    : '';
  const headerTitle = detail
    ? locale === 'en'
      ? `Order · ${detail.meal.title?.trim() || mealLabel}`
      : `${mealLabel}点菜`
    : t('order.go');

  const headerSubtitle = detail
    ? `${formatDateLabel(detail.meal.date, today, t)} ${formatTimeHHMM(detail.meal.diningTime, timezone)}`
    : undefined;

  const selectedEntries = useMemo(() => {
    return selectedIds.map((dishId) => {
      const dish = dishById.get(dishId);
      const fb = orderFallbackMap.get(dishId);
      const name = dish?.name ?? fb?.name ?? dishId;
      const imgSrc = uploadUrl(dish?.imagePath ?? fb?.imagePath);
      const cat = dish?.category ? categoryNameMap.get(dish.category) : fb?.category;
      const cookMeta =
        dish && dish.cookTotal > 0
          ? t('dish.cookedN', { n: dish.cookTotal })
          : dish
            ? t('dish.cookedNone')
            : '';
      const meta = [cat, cookMeta].filter(Boolean).join(' · ');
      return { dishId, name, imgSrc, meta };
    });
  }, [categoryNameMap, dishById, orderFallbackMap, selectedIds, t]);

  const waitForAllPendingSyncs = useCallback(async (): Promise<boolean> => {
    let allOk = true;
    while (true) {
      if (inFlightPromisesRef.current.size > 0) {
        const batch = Array.from(inFlightPromisesRef.current.values());
        const results = await Promise.all(batch);
        if (results.some((ok) => !ok)) {
          allOk = false;
          waitCycleFailedRef.current = true;
        }
        continue;
      }
      let startedAny = false;
      for (const [dishId, entry] of syncMapRef.current.entries()) {
        if (entry.desired !== entry.confirmed) {
          startedAny = true;
          const ok = await runDishSync(dishId);
          if (!ok) {
            allOk = false;
            waitCycleFailedRef.current = true;
          }
        }
      }
      if (!startedAny && inFlightPromisesRef.current.size === 0) {
        break;
      }
    }
    return allOk && !waitCycleFailedRef.current;
  }, [runDishSync]);

  const finishOrder = useCallback(async () => {
    // Synchronous ref lock prevents concurrent exit triggers & double navigation
    if (finishingRef.current) return;
    const hasPending =
      inFlightPromisesRef.current.size > 0 ||
      Array.from(syncMapRef.current.values()).some((e) => e.desired !== e.confirmed);

    if (!hasPending) {
      finishingRef.current = true;
      setCartSheetOpen(false);
      navigate(id ? `/meals/${id}` : '/meals');
      return;
    }

    finishingRef.current = true;
    waitCycleFailedRef.current = false;
    setFinishing(true);
    let navigated = false;
    try {
      const allOk = await waitForAllPendingSyncs();
      if (!allOk || waitCycleFailedRef.current) {
        // Stay on page so user sees error toast & reconciled state; unlock immediately in finally
        return;
      }
      navigated = true;
      setCartSheetOpen(false);
      navigate(id ? `/meals/${id}` : '/meals');
    } finally {
      if (!navigated) {
        finishingRef.current = false;
        setFinishing(false);
      }
    }
  }, [id, navigate, waitForAllPendingSyncs]);

  const isSyncing = finishing || pendingSyncCount > 0;

  return (
    <div className="pb-[108px]">
      {/* Centered Order Header (shots/01.png right): [<]  晚餐点菜 / 今天 18:30  [···] */}
      <header className="mb-3 flex h-[72px] items-center justify-between gap-3">
        <button
          type="button"
          data-order-back="true"
          data-order-syncing={isSyncing ? 'true' : undefined}
          aria-busy={isSyncing}
          aria-label={t('common.back')}
          onClick={() => void finishOrder()}
          className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink transition-transform duration-150 hover:bg-surface-hover active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
        >
          <ChevronLeftIcon size={21} strokeWidth={2} />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <h1
            tabIndex={-1}
            className="truncate text-[19px] font-bold leading-[24px] tracking-[-0.02em] text-ink outline-none"
          >
            {headerTitle}
          </h1>
          {headerSubtitle && (
            <p className="mt-[3px] truncate text-[13px] leading-[18px] text-ink-muted">
              {headerSubtitle}
            </p>
          )}
        </div>

        <button
          type="button"
          data-order-more="true"
          data-order-syncing={isSyncing ? 'true' : undefined}
          aria-busy={isSyncing}
          aria-label={locale === 'en' ? 'Meal details' : '查看饭局详情'}
          onClick={() => void finishOrder()}
          className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink transition-transform duration-150 hover:bg-surface-hover active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
        >
          <MoreDotsGlyph />
        </button>
      </header>

      {loading ? (
        <div className="space-y-3">
          <Skeleton className="h-[44px] w-full rounded-[15px]" />
          <Skeleton className="h-[84px] w-full rounded-[15px]" />
          <Skeleton className="h-[84px] w-full rounded-[15px]" />
          <Skeleton className="h-[84px] w-full rounded-[15px]" />
        </div>
      ) : error || !menu || !detail ? (
        <EmptyState
          title={error || t('err.mealNotFound')}
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadData()}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : (
        <MenuBrowser
          menu={menu}
          mode="order"
          disabled={finishing}
          selectedDishIds={selectedSet}
          dishOrderCounts={orderCounts}
          onDishClick={handleDishClick}
          segmentedLayoutId="order-cat-underline"
        />
      )}

      {/* Single Floating Liquid Glass Order Cart Bar (shots/01.png right & 06.png) */}
      {!loading && detail && (
        <>
          <div
            aria-hidden="true"
            className={cn(
              'gc-mobile-dock gc-bottom-fade pointer-events-none fixed inset-x-0 bottom-0 z-30 h-[116px] transition-opacity duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
              cartSheetOpen ? 'opacity-0' : 'opacity-100',
            )}
          />
          <div
            className={cn(
              'gc-mobile-dock pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-[13px] transition-[opacity,transform] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
              cartSheetOpen ? 'translate-y-2 opacity-0' : 'translate-y-0 opacity-100',
            )}
            style={{ paddingBottom: 'max(18px, calc(var(--safe-b) + 12px))' }}
          >
            <aside
              className={cn(
                'gc-glass-cart flex h-[70px] w-full max-w-[404px] items-center gap-1.5 rounded-[50px] py-[10px] pl-[16px] pr-[11px] lg:max-w-[560px]',
                cartSheetOpen ? 'pointer-events-none' : 'pointer-events-auto',
              )}
            >
              <button
                type="button"
                data-cart-expand="true"
                disabled={selectedEntries.length === 0}
                onClick={() => setCartSheetOpen(true)}
                className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left disabled:cursor-default"
              >
                {selectedEntries.length > 0 && (
                  <span className="mr-1 hidden shrink-0 items-center min-[355px]:flex">
                    {selectedEntries.slice(-3).map((item, idx) => (
                      <span
                        key={item.dishId}
                        ref={item.dishId === selectedIds.at(-1) ? lastThumbnail : undefined}
                        className={`relative size-[38px] overflow-hidden rounded-full bg-surface-muted ring-2 ring-canvas ${
                          idx > 0 ? '-ml-[13px]' : ''
                        }`}
                      >
                        {item.imgSrc && !brokenCartImgs.has(item.dishId) ? (
                          <img
                            src={item.imgSrc}
                            alt={item.name}
                            onError={() =>
                              setBrokenCartImgs((prev) => new Set(prev).add(item.dishId))
                            }
                            className="size-full object-cover"
                          />
                        ) : (
                          <span className="flex size-full items-center justify-center text-ink-muted">
                            <SteamBowlIcon size={16} />
                          </span>
                        )}
                      </span>
                    ))}
                  </span>
                )}

                <span className="truncate text-[16px] font-semibold text-ink">
                  {selectedEntries.length > 0
                    ? locale === 'en'
                      ? `${selectedEntries.length} picked`
                      : `已点 ${selectedEntries.length} 道`
                    : locale === 'en'
                      ? 'Pick dishes'
                      : '还没选菜'}
                </span>

                {selectedEntries.length > 0 && (
                  <span className="shrink-0 text-ink-muted">
                    <ChevronDownGlyph />
                  </span>
                )}
              </button>

              <button
                type="button"
                data-order-done="true"
                data-order-syncing={isSyncing ? 'true' : undefined}
                aria-busy={isSyncing}
                onClick={() => void finishOrder()}
                className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full bg-action px-5 text-[15px] font-semibold text-action-fg transition-transform duration-150 hover:bg-action-hover active:scale-[0.97]"
              >
                {finishing
                  ? locale === 'en'
                    ? 'Syncing…'
                    : '同步中…'
                  : locale === 'en'
                    ? 'Done'
                    : '完成点菜'}
              </button>
            </aside>
          </div>
        </>
      )}

      {/* Selected Dishes Solid Bottom Sheet (shots/04.png right & 06.png) */}
      <DialogSheet
        open={cartSheetOpen}
        dismissible={!finishing}
        onClose={() => setCartSheetOpen(false)}
        title={
          <span>
            {locale === 'en' ? 'Selected dishes' : '已点的菜'}
            <span className="ml-1.5 text-[16px] font-medium text-ink-muted">
              {selectedEntries.length}
            </span>
          </span>
        }
        footer={
          <button
            type="button"
            data-order-done-sheet="true"
            data-order-syncing={isSyncing ? 'true' : undefined}
            aria-busy={isSyncing}
            onClick={() => void finishOrder()}
            className="flex h-[50px] w-full cursor-pointer items-center justify-center rounded-full bg-action text-[16px] font-semibold text-action-fg transition-transform duration-150 hover:bg-action-hover active:scale-[0.98]"
          >
            {finishing
              ? locale === 'en'
                ? 'Syncing…'
                : '同步中…'
              : locale === 'en'
                ? 'Done'
                : '完成点菜'}
          </button>
        }
      >
        {selectedEntries.length === 0 ? (
          <p className="py-8 text-center text-[14px] text-ink-muted">
            {locale === 'en' ? 'No dishes picked yet' : '还没有选择菜品'}
          </p>
        ) : (
          <div className="divide-y divide-hairline">
            {selectedEntries.map((item, index) => (
              <button
                key={item.dishId}
                type="button"
                data-cart-sheet-dish={item.dishId}
                disabled={finishing}
                onClick={() => toggleDishOptimistic(item.dishId)}
                className="flex min-h-[86px] w-full cursor-pointer items-center gap-[15px] py-2 text-left disabled:cursor-not-allowed disabled:opacity-60"
              >
                <m.div
                  initial={false}
                  animate={reduce || cartSheetOpen ? { opacity: 1, y: 0 } : { opacity: 0, y: 12 }}
                  transition={reduce ? { duration: 0 } : { duration: 0.22, delay: Math.min(index, 5) * 0.026 }}
                  className="h-[65px] w-[75px] shrink-0 overflow-hidden rounded-[14px] bg-surface-muted"
                >
                  {item.imgSrc && !brokenCartImgs.has(item.dishId) ? (
                    <img
                      src={item.imgSrc}
                      alt={item.name}
                      onError={() =>
                        setBrokenCartImgs((prev) => new Set(prev).add(item.dishId))
                      }
                      className="size-full object-cover"
                    />
                  ) : (
                    <div className="flex size-full items-center justify-center text-ink-muted">
                      <SteamBowlIcon size={22} />
                    </div>
                  )}
                </m.div>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate text-[17px] font-semibold text-ink">
                    {item.name}
                  </span>
                  {item.meta && (
                    <span className="truncate text-[13px] text-ink-muted">
                      {item.meta}
                    </span>
                  )}
                </div>
                <m.span
                  whileTap={reduce ? undefined : { scale: 0.92 }}
                  className="grid size-[32px] shrink-0 place-items-center rounded-full bg-brand text-brand-fg"
                >
                  <CheckIcon size={17} strokeWidth={2.7} />
                </m.span>
              </button>
            ))}
          </div>
        )}
      </DialogSheet>
    </div>
  );
}
