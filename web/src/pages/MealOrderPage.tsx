import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { PageHeader } from '@/components/AppShell';
import { CheckIcon, XIcon } from '@/components/icons';
import { MenuBrowser } from '@/components/menu/MenuBrowser';
import {
  Button,
  CardSkeleton,
  EmptyState,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useT } from '@/i18n';
import { api } from '@/lib/api';
import { formatDeadlineCountdown } from '@/lib/format';
import { SPRINGS } from '@/lib/motion';
import { MEAL_TYPE_MAP } from '@/lib/roles';
import type { DishItem, MealDetail, MenuData } from '@/lib/types';

export default function MealOrderPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { today, timezone } = useApp();
  const t = useT();
  const toast = useToast();
  const reduce = useReducedMotion();

  const [detail, setDetail] = useState<MealDetail | null>(null);
  const [menu, setMenu] = useState<MenuData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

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

  const dishById = useMemo(() => {
    const map = new Map<string, DishItem>();
    if (menu) {
      for (const d of menu.dishes) map.set(d.id, d);
    }
    return map;
  }, [menu]);

  const orderNameFallback = useMemo(() => {
    const map = new Map<string, string>();
    if (detail) {
      for (const o of detail.orders) map.set(o.dishId, o.dishName);
    }
    return map;
  }, [detail]);

  const toggleDishOptimistic = useCallback(
    (dishId: string) => {
      if (!id) return;
      const wasSelected = selectedSet.has(dishId);
      const nextSelected = !wasSelected;

      // Track sequence per dish so overlapping taps never clobber newer intent
      const nextSeq = (seqByDishRef.current.get(dishId) ?? 0) + 1;
      seqByDishRef.current.set(dishId, nextSeq);

      // 1. Immediate synchronous optimistic update (<16ms visual response)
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

      // 2. Serialize mutations per dish so rapid double-taps never race out of order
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
          // Revert optimistic state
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

  const mealTitle = detail
    ? detail.meal.title?.trim() || t(MEAL_TYPE_MAP[detail.meal.mealType].labelKey)
    : t('order.go');

  const deadlineSubtitle = detail
    ? formatDeadlineCountdown(detail.meal.orderDeadline, t, timezone, today)
    : undefined;

  return (
    <div className="pb-28">
      <PageHeader
        title={detail ? t('order.title', { meal: mealTitle }) : t('order.go')}
        subtitle={deadlineSubtitle}
        backTo={id ? `/meals/${id}` : '/meals'}
      />

      {loading ? (
        <div className="space-y-3">
          <CardSkeleton rows={3} />
          <CardSkeleton rows={3} />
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
          segmentedLayoutId="order-menu-mode"
        />
      )}

      {/* Sticky Frosted Dark Floating Order Summary Bar */}
      {!loading && detail && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3"
          style={{ paddingBottom: 'max(12px, calc(var(--safe-b) + 8px))' }}
        >
          <div className="pointer-events-auto mx-auto flex max-w-2xl flex-col gap-2 rounded-[22px] border border-white/12 bg-hero-dark/92 px-3.5 py-2.5 text-[var(--ink-on-dark)] shadow-[var(--shadow-dock)] backdrop-blur-xl backdrop-saturate-150">
            {/* Selected dish chips strip */}
            {selectedIds.length > 0 && (
              <div className="gc-scroll-x gap-1.5 pt-0.5">
                <AnimatePresence initial={false}>
                  {selectedIds.map((dishId) => {
                    const label =
                      dishById.get(dishId)?.name ??
                      orderNameFallback.get(dishId) ??
                      dishId;
                    return (
                      <m.button
                        key={dishId}
                        type="button"
                        layout={!reduce}
                        initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                        animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1 }}
                        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
                        transition={SPRINGS.snappy}
                        onClick={() => toggleDishOptimistic(dishId)}
                        className="inline-flex h-7 shrink-0 cursor-pointer select-none items-center gap-1 rounded-full border border-white/14 bg-white/10 ps-2.5 pe-1.5 text-xs font-medium text-white transition-colors duration-150 hover:bg-white/18 active:scale-[0.95]"
                      >
                        <span className="max-w-[120px] truncate">{label}</span>
                        <XIcon size={12} className="opacity-75" />
                      </m.button>
                    );
                  })}
                </AnimatePresence>
              </div>
            )}

            {/* Bottom bar row: Count + Golden "选好了" CTA */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2">
                <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-brand/20 text-brand">
                  <CheckIcon size={15} strokeWidth={2.4} />
                </span>
                <span className="truncate text-sm font-semibold tabular-nums text-white">
                  {selectedIds.length > 0
                    ? t('order.pickedN', { n: selectedIds.length })
                    : t('order.pickedNone')}
                </span>
              </div>

              <Button
                variant="brand"
                size="md"
                onClick={() => navigate(id ? `/meals/${id}` : '/meals')}
                className="shrink-0 px-5"
              >
                {t('order.done')}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
