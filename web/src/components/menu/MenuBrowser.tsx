import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { m } from 'motion/react';
import {
  CheckIcon,
  PlusIcon,
  SearchIcon,
  SparklesIcon,
  UtensilsIcon,
  XIcon,
} from '@/components/icons';
import { Badge, EmptyState, Input, Segmented } from '@/components/ui';
import { useT } from '@/i18n';
import { cn, uploadUrl } from '@/lib/format';
import { prefersReducedMotion, SPRINGS } from '@/lib/motion';
import type { CategoryItem, DishItem, MenuData } from '@/lib/types';

export type MenuViewMode = 'everyday' | 'full';

export interface MenuBrowserProps {
  menu: MenuData;
  mode: 'browse' | 'order';
  selectedDishIds?: ReadonlySet<string>;
  dishOrderCounts?: ReadonlyMap<string, number>;
  onDishClick: (dish: DishItem) => void;
  segmentedLayoutId?: string;
  initialView?: MenuViewMode;
  footerContent?: React.ReactNode;
}

interface SubGroup {
  id: string;
  name: string | null;
  dishes: DishItem[];
}

interface MenuSection {
  id: string;
  sidebarLabel: string;
  title: string;
  badge?: string | null;
  count: number;
  subGroups: SubGroup[];
}

function DishRowCard({
  dish,
  mode,
  selected,
  orderCount,
  onClick,
}: {
  dish: DishItem;
  mode: 'browse' | 'order';
  selected: boolean;
  orderCount: number;
  onClick: () => void;
}) {
  const t = useT();
  const imgSrc = uploadUrl(dish.imagePath);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={mode === 'order' ? selected : undefined}
      className={cn(
        'gc-card gc-lift group relative flex w-full cursor-pointer items-stretch gap-3 rounded-[16px] border p-2.5 text-left',
        'transition-[box-shadow,transform,border-color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.985]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
        mode === 'order' && selected
          ? 'border-brand-strong bg-brand-wash/45 shadow-[var(--shadow-elev-1)] ring-1 ring-brand-strong/40'
          : dish.pinned
            ? 'border-brand-wash-border/70 bg-surface shadow-[var(--shadow-elev-1)] hover:shadow-[var(--shadow-elev-hover)]'
            : 'border-transparent bg-surface shadow-[var(--shadow-elev-1)] hover:shadow-[var(--shadow-elev-hover)]',
      )}
    >
      {/* Food Photo / Minimal Placeholder */}
      <div className="relative size-[72px] shrink-0 overflow-hidden rounded-xl bg-surface-muted sm:size-[76px]">
        {imgSrc ? (
          <img
            src={imgSrc}
            alt={dish.name}
            loading="lazy"
            className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-ink-subtle">
            <UtensilsIcon size={22} strokeWidth={1.6} />
          </div>
        )}

        {dish.isNew && (
          <span className="pointer-events-none absolute start-1 top-1 rounded-md bg-brand px-1.5 py-0.5 text-[10px] font-bold leading-none text-brand-fg shadow-xs">
            {t('dish.new')}
          </span>
        )}
      </div>

      {/* Text & Meta */}
      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1">
        <div>
          <div className="flex items-start justify-between gap-1.5">
            <h4 className="line-clamp-1 text-[15px] font-semibold leading-snug text-ink">
              {dish.name}
            </h4>
            {dish.pinned && (
              <span className="mt-0.5 shrink-0 rounded bg-brand-wash px-1.5 py-0.5 text-[10px] font-semibold leading-none text-brand-wash-fg">
                {t('dish.pinnedShort')}
              </span>
            )}
          </div>

          {dish.description && (
            <p className="mt-0.5 line-clamp-1 text-xs leading-4 text-ink-muted">
              {dish.description}
            </p>
          )}
        </div>

        {/* Tags */}
        {dish.tags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            {dish.tags.slice(0, 3).map((tag) => (
              <span
                key={tag}
                className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium leading-none text-ink-secondary"
              >
                {tag}
              </span>
            ))}
          </div>
        )}

        {/* Bottom Row: Cook count + Order action indicator */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-mono text-[11px] font-medium tabular-nums text-ink-muted">
              {dish.cookTotal > 0
                ? t('dish.cookedN', { n: dish.cookTotal })
                : t('dish.cookedNone')}
            </span>
            {mode === 'order' && orderCount > 0 && (
              <span className="shrink-0 rounded-full bg-role-order-bg px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-role-order">
                {t('mealcard.people', { n: orderCount })}
              </span>
            )}
          </div>

          {mode === 'order' && (
            <m.span
              initial={false}
              animate={{ scale: selected ? [0.85, 1.08, 1] : 1 }}
              transition={SPRINGS.snappy}
              className={cn(
                'inline-flex size-7 shrink-0 items-center justify-center rounded-full border transition-colors duration-150',
                selected
                  ? 'border-transparent bg-brand text-brand-fg shadow-[var(--sheen-top)]'
                  : 'border-hairline-strong bg-surface text-ink-secondary group-hover:border-ink/40 group-hover:text-ink',
              )}
              aria-hidden="true"
            >
              {selected ? (
                <CheckIcon size={15} strokeWidth={2.4} />
              ) : (
                <PlusIcon size={15} strokeWidth={2} />
              )}
            </m.span>
          )}
        </div>
      </div>
    </button>
  );
}

export function MenuBrowser({
  menu,
  mode,
  selectedDishIds,
  dishOrderCounts,
  onDishClick,
  segmentedLayoutId = 'menu-mode-pill',
  initialView = 'everyday',
  footerContent,
}: MenuBrowserProps) {
  const t = useT();
  const [viewMode, setViewMode] = useState<MenuViewMode>(initialView);
  const [query, setQuery] = useState('');
  const [activeSectionId, setActiveSectionId] = useState<string>('');

  const sectionElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const clickLockUntilRef = useRef<number>(0);

  const activeDishes = useMemo(
    () => menu.dishes.filter((d) => d.status === 'active'),
    [menu.dishes],
  );

  const dishById = useMemo(() => {
    const map = new Map<string, DishItem>();
    for (const d of activeDishes) map.set(d.id, d);
    return map;
  }, [activeDishes]);

  const { rootCategories, subCategoriesByParent, categoryNameMap } = useMemo(() => {
    const roots: CategoryItem[] = [];
    const subs = new Map<string, CategoryItem[]>();
    const names = new Map<string, string>();
    for (const cat of menu.categories) {
      names.set(cat.id, cat.name);
      if (!cat.parentId) {
        roots.push(cat);
      } else {
        const arr = subs.get(cat.parentId) ?? [];
        arr.push(cat);
        subs.set(cat.parentId, arr);
      }
    }
    return {
      rootCategories: roots,
      subCategoriesByParent: subs,
      categoryNameMap: names,
    };
  }, [menu.categories]);

  const trimmedQuery = query.trim().toLowerCase();
  const isSearching = trimmedQuery.length > 0;

  // Instant search across active dishes (name, description, tags, category/subcategory names)
  const searchResults = useMemo(() => {
    if (!isSearching) return [];
    return activeDishes.filter((d) => {
      if (d.name.toLowerCase().includes(trimmedQuery)) return true;
      if (d.description?.toLowerCase().includes(trimmedQuery)) return true;
      if (d.tags.some((tag) => tag.toLowerCase().includes(trimmedQuery))) return true;
      if (d.category && categoryNameMap.get(d.category)?.toLowerCase().includes(trimmedQuery)) {
        return true;
      }
      if (
        d.subcategory &&
        categoryNameMap.get(d.subcategory)?.toLowerCase().includes(trimmedQuery)
      ) {
        return true;
      }
      return false;
    });
  }, [activeDishes, categoryNameMap, isSearching, trimmedQuery]);

  // Visible dishes based on everyday vs full menu mode
  const visibleDishes = useMemo(() => {
    if (viewMode === 'full' || menu.everydayFallbackAll) {
      return activeDishes;
    }
    return activeDishes.filter((d) => d.pinned || d.cookRecent90 >= 2);
  }, [activeDishes, menu.everydayFallbackAll, viewMode]);

  // Build ordered sections: TOP 6 first, then root categories (with subcategories in full mode)
  const sections = useMemo<MenuSection[]>(() => {
    const result: MenuSection[] = [];

    const topItems = visibleDishes
      .filter((d) => d.cookTotal > 0)
      .slice()
      .sort((a, b) => b.cookTotal - a.cookTotal || a.name.localeCompare(b.name))
      .slice(0, 6);

    if (topItems.length > 0) {
      result.push({
        id: '__top__',
        sidebarLabel: t('menu.topShort'),
        title: `${t('menu.top')} 6`,
        count: topItems.length,
        subGroups: [{ id: '__top_all__', name: null, dishes: topItems }],
      });
    }

    const rootIds = new Set(rootCategories.map((c) => c.id));
    const fallbackRootId = rootIds.has('other')
      ? 'other'
      : rootCategories[rootCategories.length - 1]?.id ?? '__uncat__';

    const byRoot = new Map<string, DishItem[]>();
    for (const dish of visibleDishes) {
      const targetRoot =
        dish.category && rootIds.has(dish.category) ? dish.category : fallbackRootId;
      const bucket = byRoot.get(targetRoot) ?? [];
      bucket.push(dish);
      byRoot.set(targetRoot, bucket);
    }

    for (const root of rootCategories) {
      const list = byRoot.get(root.id);
      if (!list || list.length === 0) continue;

      const subs = subCategoriesByParent.get(root.id) ?? [];
      let subGroups: SubGroup[];

      if (viewMode === 'full' && subs.length > 0) {
        const subIdSet = new Set(subs.map((s) => s.id));
        const bySub = new Map<string, DishItem[]>();
        const ungrouped: DishItem[] = [];

        for (const d of list) {
          if (d.subcategory && subIdSet.has(d.subcategory)) {
            const arr = bySub.get(d.subcategory) ?? [];
            arr.push(d);
            bySub.set(d.subcategory, arr);
          } else {
            ungrouped.push(d);
          }
        }

        subGroups = [];
        for (const s of subs) {
          const items = bySub.get(s.id);
          if (items && items.length > 0) {
            subGroups.push({ id: s.id, name: s.name, dishes: items });
          }
        }
        if (ungrouped.length > 0) {
          subGroups.push({
            id: `${root.id}-rest`,
            name: subGroups.length > 0 ? t('prep.src.other') : null,
            dishes: ungrouped,
          });
        }
      } else {
        subGroups = [{ id: `${root.id}-all`, name: null, dishes: list }];
      }

      result.push({
        id: root.id,
        sidebarLabel: root.name,
        title: root.name,
        badge: root.badge,
        count: list.length,
        subGroups,
      });
    }

    // Handle edge case where categories table is completely empty
    if (rootCategories.length === 0 && visibleDishes.length > 0) {
      result.push({
        id: '__all__',
        sidebarLabel: t('meals.filterAll'),
        title: t('meals.filterAll'),
        count: visibleDishes.length,
        subGroups: [{ id: '__all_sub__', name: null, dishes: visibleDishes }],
      });
    }

    return result;
  }, [rootCategories, subCategoriesByParent, t, viewMode, visibleDishes]);

  // Keep activeSectionId valid when sections change
  useEffect(() => {
    if (sections.length === 0) {
      setActiveSectionId('');
      return;
    }
    if (!sections.some((s) => s.id === activeSectionId)) {
      setActiveSectionId(sections[0].id);
    }
  }, [sections, activeSectionId]);

  // Passive scroll listener with click-lock debounce to highlight current category
  useEffect(() => {
    if (isSearching || sections.length === 0) return;

    let rafId = 0;
    const syncActive = () => {
      rafId = 0;
      if (Date.now() < clickLockUntilRef.current) return;
      const threshold = 136;
      let current = sections[0].id;
      for (const sec of sections) {
        const el = sectionElsRef.current.get(sec.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= threshold) {
          current = sec.id;
        }
      }
      setActiveSectionId((prev) => (prev === current ? prev : current));
    };

    const onScroll = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(syncActive);
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isSearching, sections]);

  const registerSectionEl = useCallback((id: string, node: HTMLElement | null) => {
    if (node) {
      sectionElsRef.current.set(id, node);
    } else {
      sectionElsRef.current.delete(id);
    }
  }, []);

  const scrollToSection = (sectionId: string) => {
    setActiveSectionId(sectionId);
    clickLockUntilRef.current = Date.now() + 750;
    const el = sectionElsRef.current.get(sectionId);
    if (el) {
      el.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'start',
      });
    }
  };

  const validPosters = useMemo(
    () => menu.posters.filter((p) => dishById.has(p.dishId)),
    [dishById, menu.posters],
  );

  return (
    <div className="space-y-3.5">
      {/* Top Instant Search Bar */}
      <search className="relative">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute start-3.5 top-1/2 -translate-y-1/2 text-ink-muted"
        >
          <SearchIcon size={17} />
        </span>
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('menu.searchPh')}
          aria-label={t('menu.searchPh')}
          className="ps-10 pe-10"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label={t('meals.searchClear')}
            className="absolute end-1.5 top-1/2 inline-flex size-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-surface-muted hover:text-ink"
          >
            <XIcon size={16} />
          </button>
        )}
      </search>

      {/* Search Mode View */}
      {isSearching ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span className="font-medium tabular-nums">
              {t('menu.searchResult', { n: searchResults.length })}
            </span>
            <button
              type="button"
              onClick={() => setQuery('')}
              className="cursor-pointer font-semibold text-brand-text hover:underline"
            >
              {t('meals.searchClear')}
            </button>
          </div>

          {searchResults.length === 0 ? (
            <EmptyState
              icon={<SearchIcon size={20} />}
              title={t('menu.searchNone')}
            />
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {searchResults.map((dish) => (
                <DishRowCard
                  key={dish.id}
                  dish={dish}
                  mode={mode}
                  selected={Boolean(selectedDishIds?.has(dish.id))}
                  orderCount={dishOrderCounts?.get(dish.id) ?? 0}
                  onClick={() => onDishClick(dish)}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Horizontal Snap-Scroll Seasonal Posters */}
          {validPosters.length > 0 && (
            <section aria-label={t('menu.seasonal')} className="space-y-2">
              <div className="flex items-center gap-1.5 px-0.5 text-xs font-semibold text-ink-secondary">
                <SparklesIcon size={14} className="text-brand-text" />
                <span>{t('menu.seasonal')}</span>
              </div>

              <div className="gc-scroll-x gc-scroll-x-fade snap-x snap-proximity gap-2.5 pb-1">
                {validPosters.map((poster) => {
                  const dish = dishById.get(poster.dishId);
                  if (!dish) return null;
                  const imgSrc = uploadUrl(poster.posterPath ?? poster.dishImagePath);
                  const selected = Boolean(selectedDishIds?.has(dish.id));

                  return (
                    <button
                      key={poster.id}
                      type="button"
                      onClick={() => onDishClick(dish)}
                      className={cn(
                        'gc-card group relative aspect-[16/10] w-[208px] shrink-0 cursor-pointer snap-start overflow-hidden rounded-2xl border text-left sm:w-[232px]',
                        'transition-[transform,box-shadow,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                        mode === 'order' && selected
                          ? 'border-brand-strong ring-2 ring-brand-strong/60'
                          : 'border-transparent shadow-[var(--shadow-elev-1)]',
                      )}
                    >
                      {imgSrc ? (
                        <img
                          src={imgSrc}
                          alt={poster.dishName}
                          loading="lazy"
                          className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10 transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-brand-wash to-surface-muted text-brand-wash-fg">
                          <UtensilsIcon size={28} strokeWidth={1.6} />
                        </div>
                      )}

                      {/* Bottom dark scrim for AAA white text legibility */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-black/5"
                      />

                      {/* Top pills */}
                      <div className="pointer-events-none absolute inset-x-2.5 top-2.5 flex items-center justify-between gap-2">
                        <span className="truncate rounded-full bg-hero-dark/70 px-2 py-0.5 text-[10px] font-semibold text-[var(--ink-on-dark)] backdrop-blur-sm">
                          {poster.title || (poster.isAuto ? t('menu.topShort') : t('menu.seasonal'))}
                        </span>
                        {mode === 'order' && selected ? (
                          <span className="inline-flex size-5 items-center justify-center rounded-full bg-brand text-brand-fg shadow-xs">
                            <CheckIcon size={12} strokeWidth={2.5} />
                          </span>
                        ) : poster.cookCount > 0 ? (
                          <span className="rounded-full bg-hero-dark/70 px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--ink-on-dark)] backdrop-blur-sm">
                            {t('dish.cookedN', { n: poster.cookCount })}
                          </span>
                        ) : null}
                      </div>

                      {/* Bottom title */}
                      <div className="pointer-events-none absolute inset-x-2.5 bottom-2.5">
                        <p className="truncate text-[15px] font-bold leading-snug text-white drop-shadow-xs">
                          {poster.dishName}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Sticky Segmented Dual Menu Switcher */}
          <div className="sticky top-0 z-20 -mx-1 bg-canvas/92 px-1 py-2 backdrop-blur-md">
            <Segmented
              layoutId={segmentedLayoutId}
              value={viewMode}
              onChange={setViewMode}
              ariaLabel={t('dishes.title')}
              options={[
                { value: 'everyday', label: t('menu.home') },
                { value: 'full', label: t('menu.full') },
              ]}
            />
          </div>

          {/* Everyday fallback info banner or subtle rule cue */}
          {viewMode === 'everyday' && menu.everydayFallbackAll ? (
            <div className="rounded-xl border border-brand-wash-border bg-brand-wash/70 px-3.5 py-2.5 text-xs leading-relaxed text-brand-wash-fg">
              {t('menu.fallbackHint')}
            </div>
          ) : (
            <p className="px-0.5 text-xs text-ink-muted">
              {viewMode === 'everyday'
                ? t('menu.homeRule', { n: 2 })
                : t('menu.fullRule')}
            </p>
          )}

          {/* 2-Pane Mobile-Optimized Naixue Layout */}
          {sections.length === 0 ? (
            <EmptyState
              icon={<UtensilsIcon size={22} />}
              title={t('menu.empty')}
            />
          ) : (
            <div className="flex items-start gap-2.5 sm:gap-4">
              {/* Sticky Left Category Sidebar */}
              <nav
                aria-label={t('catmgr.sectionTitle')}
                className="sticky top-[56px] max-h-[calc(100dvh-156px)] w-[84px] shrink-0 overflow-y-auto pb-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                <div className="flex flex-col gap-1">
                  {sections.map((sec) => {
                    const active = activeSectionId === sec.id;
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        aria-current={active ? 'location' : undefined}
                        onClick={() => scrollToSection(sec.id)}
                        className={cn(
                          'relative flex min-h-[44px] w-full cursor-pointer select-none flex-col items-start justify-center gap-0.5 rounded-xl px-2.5 py-2 text-left',
                          'transition-[background-color,color,box-shadow] duration-150 ease-[var(--ease-out)] active:scale-[0.97]',
                          active
                            ? 'bg-surface font-semibold text-ink shadow-[var(--shadow-elev-1)]'
                            : 'text-ink-muted hover:bg-surface-muted/70 hover:text-ink-secondary',
                        )}
                      >
                        {active && (
                          <span
                            aria-hidden="true"
                            className="absolute start-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-e-full bg-brand-strong"
                          />
                        )}
                        {sec.badge && (
                          <span className="rounded bg-brand-wash px-1 py-0.5 text-[9px] font-bold leading-none text-brand-wash-fg">
                            {sec.badge}
                          </span>
                        )}
                        <span className="line-clamp-2 text-xs leading-tight">
                          {sec.sidebarLabel}
                        </span>
                        <span className="font-mono text-[10px] tabular-nums opacity-65">
                          {sec.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </nav>

              {/* Right Scrollable Dish Cards Pane */}
              <div className="min-w-0 flex-1 space-y-5">
                {sections.map((sec) => (
                  <section
                    key={sec.id}
                    ref={(el) => registerSectionEl(sec.id, el)}
                    className="scroll-mt-[64px] space-y-3"
                  >
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <h3 className="truncate text-[14px] font-bold tracking-[-0.01em] text-ink">
                          {sec.title}
                        </h3>
                        {sec.badge && (
                          <Badge tone="brand" size="xs" shape="tag">
                            {sec.badge}
                          </Badge>
                        )}
                      </div>
                      <span className="font-mono text-xs font-medium tabular-nums text-ink-muted">
                        {sec.count}
                      </span>
                    </div>

                    <div className="space-y-3.5">
                      {sec.subGroups.map((sg) => (
                        <div key={sg.id} className="space-y-2">
                          {sg.name && (
                            <h4 className="px-0.5 text-xs font-semibold text-ink-muted">
                              {sg.name}
                            </h4>
                          )}
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            {sg.dishes.map((dish) => (
                              <DishRowCard
                                key={dish.id}
                                dish={dish}
                                mode={mode}
                                selected={Boolean(selectedDishIds?.has(dish.id))}
                                orderCount={dishOrderCounts?.get(dish.id) ?? 0}
                                onClick={() => onDishClick(dish)}
                              />
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ))}

                {footerContent}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
