import React, { useMemo, useRef, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';
import {
  CheckIcon,
  ChevronRightIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from '@/components/icons';
import { SteamBowlIcon } from '@/components/illustrations/KitchenArt';
import { EmptyState } from '@/components/ui';
import { useI18n } from '@/i18n';
import { cn, uploadUrl } from '@/lib/format';
import { SPRINGS } from '@/lib/motion';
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
  /** Optional controlled search query (e.g. Desktop header inline search bar) */
  query?: string;
  onQueryChange?: (q: string) => void;
  hideMobileSearch?: boolean;
}

function PinGlyph() {
  return (
    <svg
      width={15}
      height={15}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m15 3 6 6-2.5.4-4 4-.4 4.6-8-8 4.5-.5 4-4ZM10 14l-7 7" />
    </svg>
  );
}

function GridGlyph() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="7" height="7" rx="1.8" />
      <rect x="14" y="3" width="7" height="7" rx="1.8" />
      <rect x="3" y="14" width="7" height="7" rx="1.8" />
      <rect x="14" y="14" width="7" height="7" rx="1.8" />
    </svg>
  );
}

function ListGlyph() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 5h12M9 12h12M9 19h12M3 5h1m-1 7h1m-1 7h1" />
    </svg>
  );
}

export function AppleSearchBar({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  className?: string;
}) {
  const { locale } = useI18n();
  const reduce = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  const active = focused || value.length > 0;

  return (
    <div className={cn('flex items-center', className)}>
      <m.div
        layout={!reduce}
        transition={SPRINGS.snappy}
        className="flex h-[44px] min-w-0 flex-1 items-center gap-2 rounded-[15px] bg-surface-muted px-[13px] text-ink-muted"
      >
        <SearchIcon size={19} strokeWidth={2} className="shrink-0" />
        <input
          ref={inputRef}
          type="search"
          value={value}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="h-full min-w-0 flex-1 bg-transparent text-[16px] leading-[23px] text-ink outline-none placeholder:text-ink-muted [&::-webkit-search-cancel-button]:hidden"
        />
        {value.length > 0 && (
          <button
            type="button"
            aria-label={locale === 'en' ? 'Clear' : '清除'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange('');
              inputRef.current?.focus();
            }}
            className="inline-flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-ink-muted text-canvas transition-opacity hover:opacity-85"
          >
            <XIcon size={11} strokeWidth={3} />
          </button>
        )}
      </m.div>

      <m.div
        initial={false}
        animate={
          active
            ? { width: 'auto', opacity: 1, marginLeft: 12 }
            : { width: 0, opacity: 0, marginLeft: 0 }
        }
        transition={reduce ? { duration: 0 } : SPRINGS.snappy}
        className="overflow-hidden"
      >
        <button
          type="button"
          tabIndex={active ? 0 : -1}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onChange('');
            setFocused(false);
            inputRef.current?.blur();
          }}
          className="h-[44px] cursor-pointer whitespace-nowrap text-[16px] font-medium text-brand-text"
        >
          {locale === 'en' ? 'Cancel' : '取消'}
        </button>
      </m.div>
    </div>
  );
}

function formatDishMeta(
  dish: DishItem,
  categoryNameMap: ReadonlyMap<string, string>,
  t: (k: string, vars?: Record<string, string | number>) => string,
  extraOrderCount = 0,
): string {
  const parts: string[] = [];
  if (dish.category) {
    const catName = categoryNameMap.get(dish.category);
    if (catName) parts.push(catName);
  }
  parts.push(
    dish.cookTotal > 0
      ? t('dish.cookedN', { n: dish.cookTotal })
      : t('dish.cookedNone'),
  );
  if (extraOrderCount > 0) {
    parts.push(t('mealcard.people', { n: extraOrderCount }));
  }
  return parts.join(' · ');
}

/** 94px Order / Search / List Dish Row — stationary photo & title, local 32px + / ✓ sign */
function DishFlatRow({
  dish,
  mode,
  selected,
  meta,
  large = false,
  onClick,
}: {
  dish: DishItem;
  mode: 'browse' | 'order';
  selected: boolean;
  meta: string;
  large?: boolean;
  onClick: () => void;
}) {
  const reduce = useReducedMotion();
  const imgSrc = uploadUrl(dish.imagePath);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={mode === 'order' ? selected : undefined}
      className={cn(
        'group flex w-full cursor-pointer items-center text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--border-focus)]',
        large ? 'h-[112px] gap-[15px]' : 'min-h-[94px] gap-[15px] py-2',
      )}
    >
      <div
        className={cn(
          'shrink-0 overflow-hidden rounded-[15px] bg-surface-muted',
          large ? 'size-[84px]' : 'h-[70px] w-[78px]',
        )}
      >
        {imgSrc ? (
          <img
            src={imgSrc}
            alt={dish.name}
            loading="lazy"
            className="size-full object-cover"
          />
        ) : (
          <div className="flex size-full items-center justify-center text-ink-muted">
            <SteamBowlIcon size={large ? 25 : 22} />
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-[5px]">
        <span className="truncate text-[17px] font-semibold leading-[23px] tracking-[-0.015em] text-ink">
          {dish.name}
        </span>
        <span className="truncate text-[13px] leading-[19px] text-ink-muted">
          {meta}
        </span>
      </div>

      {mode === 'order' ? (
        <m.span
          whileTap={reduce ? undefined : { scale: 0.92 }}
          transition={{ duration: 0.14 }}
          aria-hidden="true"
          className={cn(
            'relative mr-[3px] grid size-[32px] shrink-0 place-items-center rounded-full transition-colors duration-180 ease-[var(--ease-out)] after:absolute after:-inset-[6px] after:rounded-full',
            selected
              ? 'bg-brand text-brand-fg'
              : 'bg-surface-muted text-ink',
          )}
        >
          <span
            className={cn(
              'col-start-1 row-start-1 inline-flex transition-[opacity,transform] duration-180 ease-[var(--ease-out)] motion-reduce:transition-none',
              selected ? 'rotate-45 scale-75 opacity-0' : 'rotate-0 scale-100 opacity-100',
            )}
          >
            <PlusIcon size={18} strokeWidth={2.25} />
          </span>
          <span
            className={cn(
              'col-start-1 row-start-1 inline-flex transition-[opacity,transform] duration-180 ease-[var(--ease-out)] motion-reduce:transition-none',
              selected ? 'scale-100 opacity-100' : 'scale-75 opacity-0',
            )}
          >
            <CheckIcon size={17} strokeWidth={2.7} />
          </span>
        </m.span>
      ) : (
        <ChevronRightIcon
          size={16}
          strokeWidth={2}
          className="shrink-0 text-ink-muted opacity-70"
        />
      )}
    </button>
  );
}

/** Browse Gallery Tile (2-col mobile / 4-col desktop, zero card box) */
function DishPhotoTile({
  dish,
  meta,
  onClick,
}: {
  dish: DishItem;
  meta: string;
  onClick: () => void;
}) {
  const imgSrc = uploadUrl(dish.imagePath);

  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex min-w-0 cursor-pointer flex-col items-start text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
    >
      <div className="relative aspect-[1.21] w-full overflow-hidden rounded-[18px] bg-surface-muted lg:aspect-[1.36]">
        {imgSrc ? (
          <img
            src={imgSrc}
            alt={dish.name}
            loading="lazy"
            className="size-full object-cover transition-transform duration-360 ease-[var(--ease-out)] group-hover:scale-[1.035] motion-reduce:transform-none"
          />
        ) : (
          <div className="flex size-full items-center justify-center text-ink-muted">
            <SteamBowlIcon size={28} />
          </div>
        )}
        {dish.pinned && (
          <span
            aria-label="Pinned"
            className="pointer-events-none absolute right-[10px] top-[10px] grid size-[27px] place-items-center rounded-full bg-[#271b11]/45 text-white backdrop-blur-[12px]"
          >
            <PinGlyph />
          </span>
        )}
      </div>
      <span className="mt-[9px] ml-[1px] w-full truncate text-[17px] font-semibold leading-[23px] tracking-[-0.015em] text-ink lg:mt-[12px] lg:text-[18px]">
        {dish.name}
      </span>
      <span className="mt-[3px] ml-[1px] w-full truncate text-[13px] leading-[19px] text-ink-muted lg:text-[14px]">
        {meta}
      </span>
    </button>
  );
}

export function MenuBrowser({
  menu,
  mode,
  selectedDishIds,
  dishOrderCounts,
  onDishClick,
  segmentedLayoutId = 'menu-cat-underline',
  footerContent,
  query: controlledQuery,
  onQueryChange,
  hideMobileSearch = false,
}: MenuBrowserProps) {
  const { locale, t } = useI18n();
  const reduce = useReducedMotion();

  const [internalQuery, setInternalQuery] = useState('');
  const query = controlledQuery !== undefined ? controlledQuery : internalQuery;
  const setQuery = onQueryChange ?? setInternalQuery;

  const [activeCatId, setActiveCatId] = useState<string>('__all__');
  const [desktopLayout, setDesktopLayout] = useState<'grid' | 'list'>('grid');

  const activeDishes = useMemo(
    () => menu.dishes.filter((d) => d.status === 'active'),
    [menu.dishes],
  );

  const dishById = useMemo(() => {
    const map = new Map<string, DishItem>();
    for (const d of activeDishes) map.set(d.id, d);
    return map;
  }, [activeDishes]);

  const { rootCategories, categoryNameMap } = useMemo(() => {
    const roots: CategoryItem[] = [];
    const names = new Map<string, string>();
    for (const cat of menu.categories) {
      names.set(cat.id, cat.name);
      if (!cat.parentId) roots.push(cat);
    }
    return { rootCategories: roots, categoryNameMap: names };
  }, [menu.categories]);

  // Everyday favorites subset (preserves home-favorites capability without extra segmented clutter)
  const everydayDishes = useMemo(
    () => activeDishes.filter((d) => d.pinned || d.cookRecent90 >= 2),
    [activeDishes],
  );

  // Build horizontal category tabs: 全部, 家常 (if subset exists), then root categories that have dishes
  const categoryTabs = useMemo(() => {
    const countsByRoot = new Map<string, number>();
    for (const d of activeDishes) {
      if (d.category) {
        countsByRoot.set(d.category, (countsByRoot.get(d.category) ?? 0) + 1);
      }
    }
    const tabs: Array<{ id: string; label: string }> = [
      { id: '__all__', label: t('meals.filterAll') },
    ];
    if (everydayDishes.length > 0 && everydayDishes.length < activeDishes.length) {
      tabs.push({
        id: '__everyday__',
        label: locale === 'en' ? 'Favorites' : '家常',
      });
    }
    for (const root of rootCategories) {
      if ((countsByRoot.get(root.id) ?? 0) > 0) {
        tabs.push({ id: root.id, label: root.name });
      }
    }
    return tabs;
  }, [activeDishes, everydayDishes.length, locale, rootCategories, t]);

  const trimmedQuery = query.trim().toLowerCase();
  const isSearching = trimmedQuery.length > 0;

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

  const filteredDishes = useMemo(() => {
    let list = activeDishes;
    if (activeCatId === '__everyday__') {
      list = everydayDishes;
    } else if (activeCatId !== '__all__') {
      list = activeDishes.filter((d) => d.category === activeCatId);
    }
    // Pinned dishes float gracefully first, then cook frequency
    return list
      .slice()
      .sort(
        (a, b) =>
          Number(b.pinned) - Number(a.pinned) ||
          b.cookTotal - a.cookTotal ||
          a.name.localeCompare(b.name),
      );
  }, [activeCatId, activeDishes, everydayDishes]);

  // Sparse-data recognition (shots/03.png): 1–3 dishes in browse mode render as calm full rows with whitespace
  const isSparseBrowse = mode === 'browse' && activeDishes.length <= 3 && !isSearching;

  // Only show manually curated non-auto posters when dish library is rich & viewing All
  const manualPosters = useMemo(
    () =>
      !isSparseBrowse && activeCatId === '__all__'
        ? menu.posters.filter((p) => !p.isAuto && dishById.has(p.dishId))
        : [],
    [activeCatId, dishById, isSparseBrowse, menu.posters],
  );

  return (
    <div>
      {/* Mobile / Inline Apple Search Field */}
      {!hideMobileSearch && (
        <AppleSearchBar
          value={query}
          onChange={setQuery}
          placeholder={
            locale === 'en' ? 'Search dishes, tags, or categories' : '搜索菜名、标签或分类'
          }
          className={mode === 'browse' ? 'lg:hidden' : undefined}
        />
      )}

      {isSearching ? (
        <div className="mt-6">
          <div className="mb-1 flex items-baseline justify-between">
            <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
              {locale === 'en' ? 'Results' : '搜索结果'}
              <span className="ml-1.5 text-[16px] font-medium text-ink-muted">
                {searchResults.length}
              </span>
            </h2>
          </div>

          {searchResults.length === 0 ? (
            <EmptyState
              icon={<SearchIcon size={22} />}
              title={t('menu.searchNone')}
            />
          ) : (
            <div className="divide-y divide-hairline">
              {searchResults.map((dish) => (
                <DishFlatRow
                  key={dish.id}
                  dish={dish}
                  mode={mode}
                  selected={Boolean(selectedDishIds?.has(dish.id))}
                  meta={formatDishMeta(
                    dish,
                    categoryNameMap,
                    t,
                    mode === 'order' ? (dishOrderCounts?.get(dish.id) ?? 0) : 0,
                  )}
                  onClick={() => onDishClick(dish)}
                />
              ))}
            </div>
          )}
        </div>
      ) : isSparseBrowse ? (
        /* Sparse / Few-Dishes View (shots/03.png): 112px full rows, 84px thumbnails, natural whitespace */
        <div className="mt-[18px] divide-y divide-hairline">
          {filteredDishes.map((dish) => (
            <DishFlatRow
              key={dish.id}
              dish={dish}
              mode="browse"
              selected={false}
              large
              meta={formatDishMeta(dish, categoryNameMap, t)}
              onClick={() => onDishClick(dish)}
            />
          ))}
        </div>
      ) : (
        <>
          {/* Horizontal Category Text Ribbon with 3px Orange Active Underline + Desktop Grid/List Switch */}
          {categoryTabs.length > 1 && (
            <div className="flex items-center justify-between gap-4 lg:mt-2 lg:mb-3.5">
              <div
                role="tablist"
                aria-label={t('catmgr.sectionTitle')}
                className="gc-scroll-x gc-scroll-x-fade -mr-5 flex h-[68px] flex-1 items-center gap-[24px] pr-8 text-[15px] lg:mr-0 lg:h-[52px] lg:gap-[34px] lg:pr-0 lg:text-[16px]"
              >
                {categoryTabs.map((tab) => {
                  const active = activeCatId === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setActiveCatId(tab.id)}
                      className={cn(
                        'relative flex h-[44px] shrink-0 cursor-pointer items-center whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]',
                        active
                          ? 'font-bold text-ink'
                          : 'font-medium text-ink-muted hover:text-ink',
                      )}
                    >
                      {tab.label}
                      {active && (
                        <m.span
                          layoutId={segmentedLayoutId}
                          transition={reduce ? { duration: 0 } : SPRINGS.gentle}
                          className="absolute inset-x-[5px] bottom-0 h-[3px] rounded-full bg-brand-indicator"
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Desktop Grid / List view switcher (shots/05.png) */}
              {mode === 'browse' && (
                <div className="hidden shrink-0 items-center gap-4 pr-1 lg:flex">
                  <button
                    type="button"
                    aria-label={locale === 'en' ? 'Grid view' : '网格视图'}
                    aria-pressed={desktopLayout === 'grid'}
                    onClick={() => setDesktopLayout('grid')}
                    className={cn(
                      'cursor-pointer p-1 transition-colors',
                      desktopLayout === 'grid' ? 'text-ink' : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <GridGlyph />
                  </button>
                  <button
                    type="button"
                    aria-label={locale === 'en' ? 'List view' : '列表视图'}
                    aria-pressed={desktopLayout === 'list'}
                    onClick={() => setDesktopLayout('list')}
                    className={cn(
                      'cursor-pointer p-1 transition-colors',
                      desktopLayout === 'list' ? 'text-ink' : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <ListGlyph />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Optional Manually Curated Seasonal Posters (only when explicitly configured by admin) */}
          {manualPosters.length > 0 && (
            <div className="gc-scroll-x gc-scroll-x-fade -mr-5 mb-5 gap-3 pr-5 lg:mr-0 lg:pr-0">
              {manualPosters.map((poster) => {
                const dish = dishById.get(poster.dishId);
                if (!dish) return null;
                const imgSrc = uploadUrl(poster.posterPath ?? poster.dishImagePath);
                return (
                  <button
                    key={poster.id}
                    type="button"
                    onClick={() => onDishClick(dish)}
                    className="relative h-[124px] w-[216px] shrink-0 cursor-pointer overflow-hidden rounded-[18px] bg-surface-muted text-left"
                  >
                    {imgSrc && (
                      <img
                        src={imgSrc}
                        alt={poster.dishName}
                        loading="lazy"
                        className="size-full object-cover"
                      />
                    )}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0"
                      style={{
                        background:
                          'linear-gradient(0deg, rgba(20,10,3,0.78), transparent 60%)',
                      }}
                    />
                    <div className="absolute inset-x-3 bottom-2.5 text-white">
                      <p className="truncate text-[15px] font-semibold">{poster.dishName}</p>
                      {poster.title && (
                        <p className="truncate text-[12px] text-white/80">{poster.title}</p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Main Dish Collection */}
          {filteredDishes.length === 0 ? (
            <EmptyState
              icon={<SteamBowlIcon size={24} />}
              title={t('menu.empty')}
            />
          ) : mode === 'order' ? (
            /* Order Mode: 94px flat divider-separated rows (shots/01.png right) */
            <div className="divide-y divide-hairline">
              {filteredDishes.map((dish) => (
                <DishFlatRow
                  key={dish.id}
                  dish={dish}
                  mode="order"
                  selected={Boolean(selectedDishIds?.has(dish.id))}
                  meta={formatDishMeta(
                    dish,
                    categoryNameMap,
                    t,
                    dishOrderCounts?.get(dish.id) ?? 0,
                  )}
                  onClick={() => onDishClick(dish)}
                />
              ))}
            </div>
          ) : desktopLayout === 'list' ? (
            /* Desktop List View */
            <div className="divide-y divide-hairline">
              {filteredDishes.map((dish) => (
                <DishFlatRow
                  key={dish.id}
                  dish={dish}
                  mode="browse"
                  selected={false}
                  meta={formatDishMeta(dish, categoryNameMap, t)}
                  onClick={() => onDishClick(dish)}
                />
              ))}
            </div>
          ) : (
            /* Browse Gallery Grid: 2-col Mobile (shots/01.png) / 4-col Desktop (shots/05.png) */
            <div className="grid grid-cols-2 gap-x-[14px] gap-y-[21px] lg:grid-cols-4 lg:gap-x-[22px] lg:gap-y-[31px]">
              {filteredDishes.map((dish) => (
                <DishPhotoTile
                  key={dish.id}
                  dish={dish}
                  meta={formatDishMeta(dish, categoryNameMap, t)}
                  onClick={() => onDishClick(dish)}
                />
              ))}
            </div>
          )}

          {footerContent}
        </>
      )}
    </div>
  );
}
