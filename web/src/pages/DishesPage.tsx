import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/AppShell';
import {
  ChevronRightIcon,
  PlusIcon,
  UtensilsIcon,
} from '@/components/icons';
import { DishFormSheet } from '@/components/menu/DishFormSheet';
import { MenuBrowser } from '@/components/menu/MenuBrowser';
import {
  Badge,
  Button,
  CardSkeleton,
  EmptyState,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useT } from '@/i18n';
import { api } from '@/lib/api';
import { cn, uploadUrl } from '@/lib/format';
import type { DishItem, MenuData } from '@/lib/types';

export default function DishesPage() {
  const { today } = useApp();
  const t = useT();

  const [menu, setMenu] = useState<MenuData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Single lifted DishFormSheet state (zero per-card dialogs!)
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingDishId, setEditingDishId] = useState<string | null>(null);
  const [archivedExpanded, setArchivedExpanded] = useState(false);

  const loadMenu = useCallback(async () => {
    setError(null);
    try {
      const data = await api.menu.get(true);
      setMenu(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadMenu();
  }, [loadMenu]);

  const { activeDishes, archivedDishes, editingDish } = useMemo(() => {
    const all = menu?.dishes ?? [];
    const active: DishItem[] = [];
    const archived: DishItem[] = [];
    let found: DishItem | null = null;
    for (const d of all) {
      if (d.status === 'archived') archived.push(d);
      else active.push(d);
      if (editingDishId && d.id === editingDishId) {
        found = d;
      }
    }
    return { activeDishes: active, archivedDishes: archived, editingDish: found };
  }, [menu, editingDishId]);

  const openCreate = () => {
    setEditingDishId(null);
    setSheetOpen(true);
  };

  const openEdit = useCallback((dish: DishItem) => {
    setEditingDishId(dish.id);
    setSheetOpen(true);
  }, []);

  const closeSheet = () => {
    setSheetOpen(false);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('dishes.title')}
        subtitle={
          menu ? (
            <span className="mt-0.5 inline-flex flex-wrap items-center gap-1.5">
              <Badge tone="brand" size="xs" className="font-mono tabular-nums">
                {t('dishes.countActive', { n: activeDishes.length })}
              </Badge>
              {archivedDishes.length > 0 && (
                <Badge tone="neutral" size="xs" className="font-mono tabular-nums">
                  {t('dishes.countArchived', { n: archivedDishes.length })}
                </Badge>
              )}
            </span>
          ) : undefined
        }
        right={
          <Button
            variant="primary"
            size="sm"
            leadingIcon={<PlusIcon size={15} strokeWidth={2.2} />}
            onClick={openCreate}
          >
            {t('dishform.addTitle')}
          </Button>
        }
      />

      {loading ? (
        <div className="space-y-3">
          <CardSkeleton rows={3} />
          <CardSkeleton rows={3} />
        </div>
      ) : error || !menu ? (
        <EmptyState
          title={error || t('err.network')}
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadMenu()}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : activeDishes.length === 0 && archivedDishes.length === 0 ? (
        <EmptyState
          icon={<UtensilsIcon size={22} duotone />}
          title={t('dishes.emptyTitle')}
          description={t('dishes.emptyDesc')}
          action={
            <Button
              variant="primary"
              leadingIcon={<PlusIcon size={16} />}
              onClick={openCreate}
            >
              {t('dishes.addFirst')}
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          <MenuBrowser
            menu={menu}
            mode="browse"
            onDishClick={openEdit}
            segmentedLayoutId="dishes-menu-mode"
          />

          {/* Smooth Collapsible Archived Dishes Section */}
          {archivedDishes.length > 0 && (
            <section className="overflow-hidden rounded-[18px] border border-hairline bg-surface/75 shadow-[var(--shadow-card)]">
              <button
                type="button"
                aria-expanded={archivedExpanded}
                onClick={() => setArchivedExpanded((v) => !v)}
                className="flex min-h-[48px] w-full cursor-pointer items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors duration-150 hover:bg-surface-hover"
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-ink-secondary">
                    {t('dishes.archived')}
                  </span>
                  <Badge tone="neutral" size="xs" className="font-mono tabular-nums">
                    {archivedDishes.length}
                  </Badge>
                </div>
                <span
                  className={cn(
                    'text-ink-muted transition-transform duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
                    archivedExpanded && 'rotate-90',
                  )}
                >
                  <ChevronRightIcon size={16} />
                </span>
              </button>

              <div
                aria-hidden={!archivedExpanded}
                className={cn(
                  'grid transition-[grid-template-rows,opacity] duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
                  archivedExpanded
                    ? 'grid-rows-[1fr] opacity-100'
                    : 'grid-rows-[0fr] opacity-0',
                )}
              >
                <div className="overflow-hidden">
                  <div className="grid grid-cols-1 gap-2 border-t border-hairline-soft p-3 sm:grid-cols-2">
                    {archivedDishes.map((dish) => {
                      const imgSrc = uploadUrl(dish.imagePath);
                      return (
                        <button
                          key={dish.id}
                          type="button"
                          tabIndex={archivedExpanded ? 0 : -1}
                          onClick={() => openEdit(dish)}
                          className={cn(
                            'gc-lift flex w-full cursor-pointer items-center gap-3 rounded-xl border bg-surface p-2.5 text-left opacity-75 transition-[opacity,border-color,transform] duration-150 hover:border-hairline-strong hover:opacity-100 active:scale-[0.985]',
                            dish.pinned
                              ? 'border-brand-wash-border/70'
                              : 'border-hairline',
                          )}
                        >
                          <div className="size-12 shrink-0 overflow-hidden rounded-lg bg-surface-muted">
                            {imgSrc ? (
                              <img
                                src={imgSrc}
                                alt={dish.name}
                                loading="lazy"
                                className="h-full w-full object-cover grayscale outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-ink-subtle">
                                <UtensilsIcon size={16} />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-ink">
                              {dish.name}
                            </p>
                            <p className="font-mono text-[11px] tabular-nums text-ink-muted">
                              {dish.cookTotal > 0
                                ? t('dish.cookedN', { n: dish.cookTotal })
                                : t('dish.cookedNone')}
                            </p>
                          </div>
                          <Badge tone="neutral" size="xs">
                            {t('dishform.restore')}
                          </Badge>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Single Lifted DishFormSheet Instance */}
      <DishFormSheet
        open={sheetOpen}
        dish={editingDish}
        categories={menu?.categories ?? []}
        today={today}
        onClose={closeSheet}
        onSaved={loadMenu}
      />
    </div>
  );
}
