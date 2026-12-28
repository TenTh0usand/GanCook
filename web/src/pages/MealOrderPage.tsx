import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { formatDateLabel, formatTimeHHMM, uploadUrl } from '@/lib/format';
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

  // Optimistic local state for <16ms single-tap ordering
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [orderCounts, setOrderCounts] = useState<Map<string, number>>(new Map());
  const seqByDishRef = useRef<Map<string, number>>(new Map());
  const queueByDishRef = useRef<Map<string, Promise<void>>>(new Map());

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

      const counts = new Map<string, number>();
      for (const grp of mealRes.orders) {
        counts.set(grp.dishId, grp.users.length);
      }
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

  const toggleDishOptimistic = useCallback(
    (dishId: string) => {
      if (!id) return;
      const wasSelected = selectedSet.has(dishId);
      const nextSelected = !wasSelected;

      const nextSeq = (seqByDishRef.current.get(dishId) ?? 0) + 1;
      seqByDishRef.current.set(dishId, nextSeq);

      setSelectedIds((prev) => {
        if (nextSelected) {
          return prev.includes(dishId) ? prev : [...prev, dishId];
        }
        return prev.filter((x) => x !== dishId);
      });

      setOrderCounts((prev) => {
        const next = new Map(prev);
        const cur = next.get(dishId) ?? 0;
        const bumped = Math.max(0, cur + (nextSelected ? 1 : -1));
        if (bumped === 0) next.delete(dishId);
        else next.set(dishId, bumped);
        return next;
      });

      const prevChain = queueByDishRef.current.get(dishId) ?? Promise.resolve();
      const nextChain = prevChain.then(async () => {
        try {
          const res = await api.meals.toggleOrder(id, dishId);
          if (seqByDishRef.current.get(dishId) !== nextSeq) return;
          if (res.ordered !== nextSelected) {
            setSelectedIds((prev) =>
              res.ordered
                ? prev.includes(dishId)
                  ? prev
                  : [...prev, dishId]
                : prev.filter((x) => x !== dishId),
            );
            setOrderCounts((prev) => {
              const next = new Map(prev);
              const cur = next.get(dishId) ?? 0;
              const adj = Math.max(0, cur + (res.ordered ? 1 : -1));
              if (adj === 0) next.delete(dishId);
              else next.set(dishId, adj);
              return next;
            });
          }
        } catch (err) {
          if (seqByDishRef.current.get(dishId) !== nextSeq) return;
          setSelectedIds((prev) =>
            wasSelected
              ? prev.includes(dishId)
                ? prev
                : [...prev, dishId]
              : prev.filter((x) => x !== dishId),
          );
          setOrderCounts((prev) => {
            const next = new Map(prev);
            const cur = next.get(dishId) ?? 0;
            const restored = Math.max(0, cur + (wasSelected ? 1 : -1));
            if (restored === 0) next.delete(dishId);
            else next.set(dishId, restored);
            return next;
          });
          toast.error(err instanceof Error ? err.message : t('err.network'));
        }
      });
      queueByDishRef.current.set(dishId, nextChain);
    },
    [id, selectedSet, t, toast],
  );

  const handleDishClick = useCallback(
    (dish: DishItem) => {
      toggleDishOptimistic(dish.id);
    },
    [toggleDishOptimistic],
  );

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

  const finishOrder = () => {
    setCartSheetOpen(false);
    navigate(id ? `/meals/${id}` : '/meals');
  };

  return (
    <div className="pb-[108px]">
      {/* Centered Order Header (shots/01.png right): [<]  晚餐点菜 / 今天 18:30  [···] */}
      <header className="mb-3 flex h-[72px] items-center justify-between gap-3">
        <button
          type="button"
          aria-label={t('common.back')}
          onClick={() => navigate(id ? `/meals/${id}` : '/meals')}
          className="relative inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-surface-muted text-ink transition-transform duration-150 hover:bg-surface-hover active:scale-[0.95] after:absolute after:-inset-[3px] after:rounded-full focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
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
          aria-label={locale === 'en' ? 'Meal details' : '查看饭局详情'}
          onClick={() => navigate(id ? `/meals/${id}` : '/meals')}
          className="relative inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-surface-muted text-ink transition-transform duration-150 hover:bg-surface-hover active:scale-[0.95] after:absolute after:-inset-[3px] after:rounded-full focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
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
            className="gc-bottom-fade pointer-events-none fixed inset-x-0 bottom-0 z-30 h-[116px]"
          />
          <div
            className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-[13px]"
            style={{ paddingBottom: 'max(18px, calc(var(--safe-b) + 12px))' }}
          >
            <aside className="gc-glass-cart pointer-events-auto flex h-[70px] w-full max-w-[404px] items-center gap-1.5 rounded-[50px] py-[10px] pl-[16px] pr-[11px] lg:max-w-[560px]">
              <button
                type="button"
                data-cart-expand="true"
                disabled={selectedEntries.length === 0}
                onClick={() => setCartSheetOpen(true)}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left disabled:cursor-default"
              >
                {selectedEntries.length > 0 && (
                  <span className="mr-1.5 flex shrink-0 items-center">
                    {selectedEntries.slice(0, 3).map((item, idx) => (
                      <span
                        key={item.dishId}
                        className={`relative size-[38px] overflow-hidden rounded-full bg-surface-muted ring-2 ring-canvas ${
                          idx > 0 ? '-ml-[13px]' : ''
                        }`}
                      >
                        {item.imgSrc ? (
                          <img
                            src={item.imgSrc}
                            alt={item.name}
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
                onClick={finishOrder}
                className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-action px-6 text-[16px] font-semibold text-action-fg transition-transform duration-150 hover:bg-action-hover active:scale-[0.97]"
              >
                {locale === 'en' ? 'Done' : '完成'}
              </button>
            </aside>
          </div>
        </>
      )}

      {/* Selected Dishes Solid Bottom Sheet (shots/04.png right & 06.png) */}
      <DialogSheet
        open={cartSheetOpen}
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
            onClick={finishOrder}
            className="flex h-[50px] w-full cursor-pointer items-center justify-center rounded-full bg-action text-[16px] font-semibold text-action-fg transition-transform duration-150 hover:bg-action-hover active:scale-[0.98]"
          >
            {locale === 'en' ? 'Done' : '完成'}
          </button>
        }
      >
        {selectedEntries.length === 0 ? (
          <p className="py-8 text-center text-[14px] text-ink-muted">
            {locale === 'en' ? 'No dishes picked yet' : '还没有选择菜品'}
          </p>
        ) : (
          <div className="divide-y divide-hairline">
            {selectedEntries.map((item) => (
              <button
                key={item.dishId}
                type="button"
                onClick={() => toggleDishOptimistic(item.dishId)}
                className="flex min-h-[86px] w-full cursor-pointer items-center gap-[15px] py-2 text-left"
              >
                <div className="h-[64px] w-[72px] shrink-0 overflow-hidden rounded-[14px] bg-surface-muted">
                  {item.imgSrc ? (
                    <img
                      src={item.imgSrc}
                      alt={item.name}
                      className="size-full object-cover"
                    />
                  ) : (
                    <div className="flex size-full items-center justify-center text-ink-muted">
                      <SteamBowlIcon size={22} />
                    </div>
                  )}
                </div>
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
