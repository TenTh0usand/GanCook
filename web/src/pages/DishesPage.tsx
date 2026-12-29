import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { PageHeader } from '@/components/AppShell';
import { ChevronRightIcon, PlusIcon, useIconHover } from '@/components/icons';
import { SteamBowlIcon } from '@/components/illustrations/KitchenArt';
import { DishFormSheet } from '@/components/menu/DishFormSheet';
import { AppleSearchBar, MenuBrowser } from '@/components/menu/MenuBrowser';
import { Button, EmptyState, Skeleton } from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { cn, uploadUrl } from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
import type { DishItem, MenuData } from '@/lib/types';

export default function DishesPage() {
  const { today } = useApp();
  const { locale, t } = useI18n();
  const reduce = useLiveReducedMotion();
  const mobPlus = useIconHover<HTMLButtonElement>();
  const deskPlus = useIconHover<HTMLButtonElement>();

  const [menu, setMenu] = useState<MenuData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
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

  const countLabel = menu
    ? locale === 'en'
      ? `${activeDishes.length} dishes`
      : `${activeDishes.length} 道菜`
    : undefined;

  return (
    <div>
      {/* Header: 菜品库 12 道菜  (Mobile: [+] round; Desktop: [Search 322px] [+ 添加菜品]) */}
      <PageHeader
        title={locale === 'en' ? 'Dishes' : '菜品库'}
        subtitle={countLabel}
        right={
          <>
            {/* Desktop inline search bar (shots/05.png) */}
            {menu && activeDishes.length > 0 && (
              <AppleSearchBar
                value={query}
                onChange={setQuery}
                showCancel={false}
                placeholder={
                  locale === 'en'
                    ? 'Search dishes, tags, or categories'
                    : '搜索菜名、标签或分类'
                }
                className="hidden w-[322px] lg:flex"
              />
            )}

            {/* Mobile quiet circular + tool button (shots/01.png & 03.png) */}
            <button
              type="button"
              aria-label={t('dishform.addTitle')}
              {...mobPlus.activationProps}
              onClick={openCreate}
              className="group/dplus inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] lg:hidden"
            >
              <span
                data-press-inner="true"
                className="inline-flex size-10 items-center justify-center rounded-full bg-surface-muted transition-[transform,scale,background-color] duration-100 ease-[var(--ease-out)] group-hover/dplus:bg-surface-hover group-active/dplus:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/dplus:scale-100"
              >
                <PlusIcon ref={mobPlus.ref} size={22} strokeWidth={2} />
              </span>
            </button>

            {/* Desktop primary ink button (shots/05.png) */}
            <button
              type="button"
              {...deskPlus.activationProps}
              onClick={openCreate}
              className="group/dplusd hidden h-[44px] cursor-pointer items-center rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] lg:inline-flex"
            >
              <span
                data-press-inner="true"
                className="inline-flex h-[44px] items-center gap-1.5 rounded-[14px] bg-action px-5 text-[15px] font-semibold text-action-fg transition-[transform,scale,background-color] duration-100 ease-[var(--ease-out)] group-hover/dplusd:bg-action-hover group-active/dplusd:scale-[0.97] motion-reduce:transition-none motion-reduce:group-active/dplusd:scale-100"
              >
                <PlusIcon ref={deskPlus.ref} size={17} strokeWidth={2.2} />
                <span>{t('dishform.addTitle')}</span>
              </span>
            </button>
          </>
        }
      />

      {loading ? (
        <div className="space-y-4">
          <Skeleton className="h-[44px] w-full rounded-[15px]" />
          <div className="grid grid-cols-2 gap-3.5 pt-4 lg:grid-cols-4 lg:gap-5">
            <Skeleton className="aspect-[1.21] rounded-[18px]" />
            <Skeleton className="aspect-[1.21] rounded-[18px]" />
            <Skeleton className="aspect-[1.21] rounded-[18px]" />
            <Skeleton className="aspect-[1.21] rounded-[18px]" />
          </div>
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
          icon={<SteamBowlIcon size={26} />}
          title={t('dishes.emptyTitle')}
          description={t('dishes.emptyDesc')}
          action={
            <Button
              variant="primary"
              leadingIcon={<PlusIcon size={17} strokeWidth={2.2} />}
              onClick={openCreate}
            >
              {t('dishes.addFirst')}
            </Button>
          }
        />
      ) : (
        <div>
          <MenuBrowser
            menu={menu}
            mode="browse"
            query={query}
            onQueryChange={setQuery}
            onDishClick={openEdit}
            segmentedLayoutId="dishes-cat-underline"
          />

          {/* Quiet Collapsible Archived Section (No Box Container) */}
          {archivedDishes.length > 0 && (
            <section className="mt-8 border-t border-hairline pt-4">
              <button
                type="button"
                aria-expanded={archivedExpanded}
                onClick={() => setArchivedExpanded((v) => !v)}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 text-left"
              >
                <span className="text-[15px] font-semibold text-ink-muted">
                  {t('dishes.archived')}
                  <span className="ml-1.5 font-normal">{archivedDishes.length}</span>
                </span>
                <span
                  className={cn(
                    'text-ink-muted transition-transform duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
                    archivedExpanded && 'rotate-90',
                  )}
                >
                  <ChevronRightIcon size={16} strokeWidth={2} />
                </span>
              </button>

              <AnimatePresence initial={false}>
                {archivedExpanded && (
                  <m.div
                    key="archived-list"
                    initial={reduce ? false : { height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { height: 0, opacity: 0, transition: { duration: 0.14, ease: EASINGS.exit } }}
                    transition={reduce ? { duration: 0 } : { duration: 0.18, ease: EASINGS.out }}
                    className="overflow-hidden divide-y divide-hairline"
                  >
                    {archivedDishes.map((dish) => {
                      const imgSrc = uploadUrl(dish.imagePath);
                      return (
                        <button
                          key={dish.id}
                          type="button"
                          onClick={() => openEdit(dish)}
                          className="flex min-h-[76px] w-full cursor-pointer items-center gap-3.5 py-2 text-left opacity-70 transition-opacity hover:opacity-100"
                        >
                          <div className="size-[56px] shrink-0 overflow-hidden rounded-[13px] bg-surface-muted">
                            {imgSrc ? (
                              <img
                                src={imgSrc}
                                alt={dish.name}
                                loading="lazy"
                                className="size-full object-cover grayscale"
                              />
                            ) : (
                              <div className="flex size-full items-center justify-center text-ink-muted">
                                <SteamBowlIcon size={20} />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[16px] font-semibold text-ink">
                              {dish.name}
                            </p>
                            <p className="text-[13px] text-ink-muted">
                              {dish.cookTotal > 0
                                ? t('dish.cookedN', { n: dish.cookTotal })
                                : t('dish.cookedNone')}
                            </p>
                          </div>
                          <span className="text-[13px] text-ink-muted">
                            {t('dishform.restore')}
                          </span>
                        </button>
                      );
                    })}
                  </m.div>
                )}
              </AnimatePresence>
            </section>
          )}
        </div>
      )}

      <DishFormSheet
        open={sheetOpen}
        dish={editingDish}
        categories={menu?.categories ?? []}
        today={today}
        onClose={() => setSheetOpen(false)}
        onSaved={loadMenu}
      />
    </div>
  );
}
