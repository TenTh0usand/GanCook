import React, { useMemo, useRef, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';
import {
  CheckIcon,
  ChevronRightIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from '@/components/icons';
import {
  HeroTomatoArt,
  PepperArt,
  RiceBowlArt,
  SteamBowlIcon,
} from '@/components/illustrations/KitchenArt';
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
  onDishClick: (dish: DishItem, source: HTMLButtonElement) => void;
  segmentedLayoutId?: string;
  initialView?: MenuViewMode;
  footerContent?: React.ReactNode;
  /** Optional controlled search query (e.g. Desktop header inline search bar) */
  query?: string;
  onQueryChange?: (q: string) => void;
  hideMobileSearch?: boolean;
  /** Lock dish selection buttons (e.g. while MealOrderPage is draining pending syncs before exit) */
  disabled?: boolean;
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

function ArrowRightGlyph() {
  return (
    <svg
      width={17}
      height={17}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 12h16m-6-6 6 6-6 6" />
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
  showCancel = true,
  className,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  showCancel?: boolean;
  className?: string;
}) {
  const { locale } = useI18n();
  const reduce = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);

  const active = showCancel && (focused || value.length > 0);

  return (
    <div className={cn('flex items-center', className)}>
      <m.div
        layout={!reduce && showCancel}
        transition={SPRINGS.snappy}
        className="flex h-[44px] min-w-0 flex-1 items-center gap-2 rounded-full bg-surface-muted px-[13px] lg:rounded-[14px] text-ink-muted"
      >
        <SearchIcon size={19} strokeWidth={2} className="shrink-0" />
        <input
          ref={inputRef}
          type="search"
          value={value}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && value.length > 0) {
              e.stopPropagation();
              onChange('');
            }
          }}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          className="h-full min-w-0 flex-1 bg-transparent text-[16px] leading-[23px] text-ink outline-none placeholder:text-ink-muted [&::-webkit-search-cancel-button]:hidden lg:text-[15px]"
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
            className="relative after:absolute after:-inset-[13px] inline-flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-ink-muted text-canvas transition-opacity hover:opacity-85"
          >
            <XIcon size={11} strokeWidth={3} />
          </button>
        )}
      </m.div>

      {showCancel && (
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
            className="h-[44px] min-w-11 cursor-pointer whitespace-nowrap text-[16px] font-medium text-brand-text"
          >
            {locale === 'en' ? 'Cancel' : '取消'}
          </button>
        </m.div>
      )}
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

function FeaturedDish({
  dish,
  imagePath,
  label,
  onClick,
  compact = false,
  disabled = false,
}: {
  dish: DishItem;
  imagePath: string | null;
  label: string;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  compact?: boolean;
  disabled?: boolean;
}) {
  const { locale } = useI18n();
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const image = uploadUrl(imagePath);
  const hasImage = image && image !== failedPath;
  const isPepper = /椒|pepper|chili/i.test(dish.name);
  const Art = /番茄|西红柿|tomato/i.test(dish.name)
    ? HeroTomatoArt
    : isPepper ? PepperArt : RiceBowlArt;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'group relative isolate flex w-full shrink-0 snap-start cursor-pointer overflow-hidden rounded-[21px] text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-60',
        compact ? 'min-h-[214px] lg:min-h-[246px]' : 'min-h-[176px] lg:min-h-[276px]',
        hasImage
          ? 'items-end bg-[var(--season)] text-white'
          : compact
            ? 'items-center bg-[var(--sketch-bg)] text-[var(--sketch-ink)]'
            : 'items-center bg-[var(--season)] text-[var(--season-ink)]',
        !compact && 'lg:items-stretch lg:rounded-[26px] lg:text-[var(--season-ink)]',
      )}
    >
      {hasImage ? (
        <>
          <img
            alt=""
            src={image}
            onError={() => setFailedPath(image)}
            className={cn(
              'absolute inset-y-0 right-0 -z-20 size-full object-cover object-[50%_60%] transition-transform duration-500 ease-[var(--ease-out)] group-hover:scale-[1.02] motion-reduce:transform-none',
              !compact && 'lg:w-[60%]',
            )}
          />
          <span
            className={cn(
              'absolute inset-0 -z-10 bg-linear-to-tr from-[#120602f0] via-[#12060275] to-transparent',
              !compact && 'lg:hidden',
            )}
          />
        </>
      ) : (
        <Art
          className={cn(
            'absolute top-1/2 right-[6%] -z-10 w-[42%] max-w-[190px] -translate-y-1/2',
            isPepper && '-rotate-[10deg]',
          )}
        />
      )}

      <span
        className={cn(
          'min-w-0 p-5',
          hasImage ? 'w-[83%]' : 'w-[58%]',
          !compact &&
            'lg:relative lg:flex lg:w-[40%] lg:flex-col lg:justify-center lg:overflow-hidden lg:py-9 lg:pr-6 lg:pl-10',
        )}
      >
        {hasImage && !compact && (
          <HeroTomatoArt className="absolute -right-3 -bottom-9 -z-10 hidden w-[176px] -rotate-[16deg] opacity-95 lg:block" />
        )}
        <span
          className={cn(
            'flex items-center gap-2 truncate text-[13px] font-semibold',
            !hasImage && compact && 'text-[var(--sketch-muted)]',
            !compact && 'lg:text-[14px] lg:text-brand-text',
          )}
        >
          {!compact && <SteamBowlIcon size={18} strokeWidth={1.9} className="hidden lg:inline-block" />}
          <span className="truncate">{label}</span>
        </span>
        <span
          className={cn(
            'mt-1 line-clamp-2 text-[23px] leading-[1.2] font-bold tracking-[-0.02em]',
            !compact &&
              'lg:mt-3 lg:font-serif lg:text-[clamp(34px,3.3vw,48px)] lg:leading-[1.22] lg:tracking-[-0.03em]',
          )}
        >
          {dish.name}
        </span>
        {!compact && (
          <>
            {dish.description && (
              <span className="mt-2 hidden text-[15px] leading-[1.55] text-[var(--season-muted)] lg:line-clamp-2 xl:max-w-[82%]">
                {dish.description}
              </span>
            )}
            <span className="mt-7 hidden h-[43px] w-fit items-center gap-3 rounded-full bg-canvas px-5 text-[15px] font-semibold text-ink transition-transform duration-150 ease-[var(--ease-out)] group-hover:translate-x-0.5 lg:inline-flex">
              <span>{locale === 'en' ? 'View dish' : '查看菜品'}</span>
              <ArrowRightGlyph />
            </span>
          </>
        )}
      </span>

      <span
        className={cn(
          'absolute right-4 bottom-4 grid size-9 place-items-center rounded-full border',
          hasImage
            ? 'border-white/45 bg-[#170e09]/35 text-white backdrop-blur-md'
            : compact
              ? 'border-black/10 bg-white/75 text-[var(--sketch-ink)] dark:border-white/15 dark:bg-white/12'
              : 'border-black/10 bg-white/60 text-ink dark:border-white/15 dark:bg-white/12',
          !compact && 'lg:hidden',
        )}
      >
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M5 19 19 5M6 5h13v13" />
        </svg>
      </span>
    </button>
  );
}

function DishFlatRow({
  dish,
  mode,
  selected,
  meta,
  onClick,
  disabled = false,
}: {
  dish: DishItem;
  mode: 'browse' | 'order';
  selected: boolean;
  meta: string;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
}) {
  const reduce = useReducedMotion();
  const [imgFailed, setImgFailed] = useState(false);
  const imgSrc = uploadUrl(dish.imagePath);

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={mode === 'order' ? selected : undefined}
      className={cn(
        'group flex w-full cursor-pointer items-center text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-60',
        'min-h-[89px] gap-[15px] py-2',
      )}
    >
      <div className="h-[65px] w-[75px] shrink-0 overflow-hidden rounded-[15px] bg-surface-muted">
        {imgSrc && !imgFailed ? (
          <img
            src={imgSrc}
            alt={dish.name}
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="size-full object-cover"
          />
        ) : (
          <div className="flex size-full items-center justify-center text-ink-muted">
            <SteamBowlIcon size={22} />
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
            'relative mr-[3px] grid size-[32px] shrink-0 place-items-center rounded-full transition-colors duration-190 ease-[var(--ease-out)] after:absolute after:-inset-[6px] after:rounded-full',
            selected
              ? 'bg-brand text-brand-fg'
              : 'bg-surface-muted text-ink',
          )}
        >
          <span
            className={cn(
              'col-start-1 row-start-1 inline-flex transition-[opacity,transform] duration-190 ease-[var(--ease-out)] motion-reduce:transition-none',
              selected ? 'rotate-45 scale-75 opacity-0' : 'rotate-0 scale-100 opacity-100',
            )}
          >
            <PlusIcon size={18} strokeWidth={2.25} />
          </span>
          <span
            className={cn(
              'col-start-1 row-start-1 inline-flex transition-[opacity,transform] duration-190 ease-[var(--ease-out)] motion-reduce:transition-none',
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
  disabled = false,
}: {
  dish: DishItem;
  meta: string;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const imgSrc = uploadUrl(dish.imagePath);

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="group flex min-w-0 cursor-pointer flex-col items-start text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <div className="relative aspect-[1.21] w-full overflow-hidden rounded-[18px] bg-surface-muted lg:aspect-[1.42]">
        {imgSrc && !imgFailed ? (
          <img
            src={imgSrc}
            alt={dish.name}
            loading="lazy"
            onError={() => setImgFailed(true)}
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
            className="pointer-events-none absolute right-[10px] top-[10px] grid size-[27px] place-items-center rounded-full border border-white/25 bg-[#271b11]/45 text-white backdrop-blur-[12px] lg:right-3 lg:top-3 lg:size-[30px]"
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
  disabled = false,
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

  const isSparseBrowse = mode === 'browse' && activeDishes.length <= 3;
  const highlights = useMemo(() => {
    if (isSparseBrowse || isSearching || activeCatId !== '__all__') return [];
    const available = menu.posters.filter((poster) => dishById.has(poster.dishId));
    const curated = available.filter((poster) => !poster.isAuto);
    if (curated.length || mode === 'order') return curated;
    const automatic = available.find((poster) => poster.dishImagePath);
    return automatic && desktopLayout === 'grid' ? [automatic] : [];
  }, [activeCatId, desktopLayout, dishById, isSearching, isSparseBrowse, menu.posters, mode]);
  const gallery = highlights.length === 1
    ? filteredDishes.filter((dish) => dish.id !== highlights[0].dishId)
    : filteredDishes;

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
                  disabled={disabled}
                  meta={formatDishMeta(
                    dish,
                    categoryNameMap,
                    t,
                    mode === 'order' ? (dishOrderCounts?.get(dish.id) ?? 0) : 0,
                  )}
                  onClick={(event) => onDishClick(dish, event.currentTarget)}
                />
              ))}
            </div>
          )}
        </div>
      ) : isSparseBrowse ? (
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          {filteredDishes.map((dish) => (
            <FeaturedDish
              key={dish.id}
              dish={dish}
              compact
              disabled={disabled}
              imagePath={dish.imagePath}
              label={formatDishMeta(dish, categoryNameMap, t)}
              onClick={(event) => onDishClick(dish, event.currentTarget)}
            />
          ))}
        </div>
      ) : (
        <>
          {categoryTabs.length > 1 && (
            <div className="flex items-center justify-between gap-4 lg:mt-1 lg:mb-5">
              <div
                role="tablist"
                aria-label={t('catmgr.sectionTitle')}
                className="gc-scroll-x gc-scroll-x-fade -mr-[20px] flex h-[64px] min-w-0 flex-1 items-center gap-1.5 pr-8 text-[14px] lg:mr-0 lg:h-[44px] lg:gap-[32px] lg:pr-0 lg:text-[16px]"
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
                        'isolate px-3 lg:px-0',
                        active ? 'font-bold text-action-fg lg:text-ink' : 'font-medium text-ink lg:text-ink-muted lg:hover:text-ink',
                      )}
                    >
                      <span className="absolute inset-x-0 inset-y-[5px] -z-20 rounded-full bg-surface-muted lg:hidden" />
                      {tab.label}
                      {active && (
                        <m.span
                          layoutId={segmentedLayoutId}
                          transition={reduce ? { duration: 0 } : SPRINGS.gentle}
                          className="absolute inset-x-0 inset-y-[5px] -z-10 rounded-full bg-action lg:inset-x-[3px] lg:top-auto lg:bottom-0 lg:h-[3px] lg:bg-brand-indicator"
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

          {highlights.length > 0 && (
            <div className="gc-scroll-x mb-4 snap-x snap-mandatory gap-4 lg:mb-8 [&:has(>button+button)>button]:w-[93%]">
              {highlights.map((poster) => {
                const dish = dishById.get(poster.dishId);
                return dish && (
                  <FeaturedDish
                    key={poster.id}
                    dish={dish}
                    disabled={disabled}
                    imagePath={poster.posterPath || dish.imagePath}
                    label={poster.title || t('menu.seasonal')}
                    onClick={(event) => onDishClick(dish, event.currentTarget)}
                  />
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
            <div className="divide-y divide-hairline">
              {filteredDishes.map((dish) => (
                <DishFlatRow
                  key={dish.id}
                  dish={dish}
                  mode="order"
                  disabled={disabled}
                  selected={Boolean(selectedDishIds?.has(dish.id))}
                  meta={formatDishMeta(
                    dish,
                    categoryNameMap,
                    t,
                    dishOrderCounts?.get(dish.id) ?? 0,
                  )}
                  onClick={(event) => onDishClick(dish, event.currentTarget)}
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
                  disabled={disabled}
                  selected={false}
                  meta={formatDishMeta(dish, categoryNameMap, t)}
                  onClick={(event) => onDishClick(dish, event.currentTarget)}
                />
              ))}
            </div>
          ) : (
            /* Browse Gallery Grid: 2-col Mobile (shots/01.png) / 4-col Desktop (shots/05.png) */
            <div className="gc-gallery">
              {gallery.map((dish) => (
                <DishPhotoTile
                  key={dish.id}
                  dish={dish}
                  disabled={disabled}
                  meta={formatDishMeta(dish, categoryNameMap, t)}
                  onClick={(event) => onDishClick(dish, event.currentTarget)}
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
