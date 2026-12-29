import React, { forwardRef, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, m, useIsPresent } from 'motion/react';
import {
  ArrowRightIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ChevronRightIcon,
  GridIcon,
  ListIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
  useIconHover,
  type AnimatedIconHandle,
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
import { DURATIONS, EASINGS, SPRINGS, useLiveReducedMotion } from '@/lib/motion';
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
  const reduce = useLiveReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [iconPressed, setIconPressed] = useState(false);

  const active = showCancel && (focused || value.length > 0);
  const releaseIconPress = () => setIconPressed(false);

  return (
    <div className={cn('flex items-center', className)}>
      <m.div
        layout={!reduce && showCancel}
        transition={reduce ? { duration: 0 } : { duration: 0.18, ease: EASINGS.out }}
        className="flex h-[44px] min-w-0 flex-1 items-center rounded-full bg-surface-muted pl-0 pr-[13px] lg:rounded-[14px] text-ink-muted"
      >
        <button
          type="button"
          data-search-icon-btn="true"
          tabIndex={-1}
          aria-label={placeholder}
          onMouseDown={(e) => e.preventDefault()}
          onPointerDown={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            setIconPressed(true);
          }}
          onPointerUp={releaseIconPress}
          onPointerCancel={releaseIconPress}
          onPointerLeave={releaseIconPress}
          onBlur={releaseIconPress}
          onClick={() => inputRef.current?.focus()}
          className="group/sicon inline-flex size-[44px] min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted focus:outline-none lg:rounded-[14px]"
        >
          <span
            data-press-inner="true"
            className={cn(
              'inline-flex items-center justify-center',
              !reduce &&
                'transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/sicon:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/sicon:scale-100',
              !reduce && iconPressed && 'scale-[0.94]',
            )}
          >
            <SearchIcon size={19} strokeWidth={2} active={focused} className="shrink-0" />
          </span>
        </button>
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
        <AnimatePresence initial={false}>
          {value.length > 0 && (
            <m.button
              key="clear-search"
              type="button"
              aria-label={locale === 'en' ? 'Clear' : '清除'}
              initial={reduce ? false : { opacity: 0, scale: 0.7 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.7, transition: { duration: 0.12, ease: EASINGS.exit } }}
              transition={reduce ? { duration: 0 } : { duration: 0.15, ease: EASINGS.out }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange('');
                inputRef.current?.focus();
              }}
              className="relative after:absolute after:-inset-[13px] inline-flex size-[18px] shrink-0 cursor-pointer items-center justify-center rounded-full bg-ink-muted text-canvas transition-opacity hover:opacity-85"
            >
              <XIcon size={11} strokeWidth={3} isAnimated={false} />
            </m.button>
          )}
        </AnimatePresence>
      </m.div>

      {showCancel && (
        <m.div
          initial={false}
          animate={
            active
              ? { width: 'auto', opacity: 1, marginLeft: 12 }
              : { width: 0, opacity: 0, marginLeft: 0 }
          }
          transition={reduce ? { duration: 0 } : { duration: 0.18, ease: EASINGS.out }}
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
  const reduce = useLiveReducedMotion();
  const [failedPath, setFailedPath] = useState<string | null>(null);
  const arrowRightHover = useIconHover<HTMLButtonElement>(disabled);
  const arrowUpRightHover = useIconHover<HTMLButtonElement>(disabled);
  const image = uploadUrl(imagePath);
  const hasImage = image && image !== failedPath;
  const isPepper = /椒|pepper|chili/i.test(dish.name);
  const Art = /番茄|西红柿|tomato/i.test(dish.name)
    ? HeroTomatoArt
    : isPepper ? PepperArt : RiceBowlArt;

  return (
    <button
      type="button"
      data-season-banner="true"
      disabled={disabled}
      onClick={onClick}
      onPointerEnter={(e) => {
        arrowRightHover.activationProps.onPointerEnter(e);
        arrowUpRightHover.activationProps.onPointerEnter(e);
      }}
      onPointerLeave={(e) => {
        arrowRightHover.activationProps.onPointerLeave(e);
        arrowUpRightHover.activationProps.onPointerLeave(e);
      }}
      onPointerDown={(e) => {
        arrowRightHover.activationProps.onPointerDown(e);
        arrowUpRightHover.activationProps.onPointerDown(e);
      }}
      onKeyDown={(e) => {
        arrowRightHover.activationProps.onKeyDown(e);
        arrowUpRightHover.activationProps.onKeyDown(e);
      }}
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
            <span
              data-press-inner="true"
              className={cn(
                'mt-7 hidden h-[43px] w-fit items-center gap-3 rounded-full bg-canvas px-5 text-[15px] font-semibold text-ink transition-[transform,scale] duration-150 ease-[var(--ease-out)] group-hover:translate-x-0.5 lg:inline-flex',
                !reduce && 'group-active:scale-[0.96] motion-reduce:group-active:scale-100',
              )}
            >
              <span>{locale === 'en' ? 'View dish' : '查看菜品'}</span>
              <ArrowRightIcon ref={arrowRightHover.ref} size={17} strokeWidth={2} />
            </span>
          </>
        )}
      </span>

      <span
        data-press-inner="true"
        className={cn(
          'absolute right-4 bottom-4 grid size-9 place-items-center rounded-full border transition-[transform,scale] duration-150 ease-[var(--ease-out)] group-hover:translate-x-[1px] group-hover:-translate-y-[1px] motion-reduce:transition-none',
          !reduce && 'group-active:scale-[0.94] motion-reduce:group-active:scale-100',
          hasImage
            ? 'border-white/45 bg-[#170e09]/35 text-white backdrop-blur-md'
            : compact
              ? 'border-black/10 bg-white/75 text-[var(--sketch-ink)] dark:border-white/15 dark:bg-white/12'
              : 'border-black/10 bg-white/60 text-ink dark:border-white/15 dark:bg-white/12',
          !compact && 'lg:hidden',
        )}
      >
        <ArrowUpRightIcon ref={arrowUpRightHover.ref} size={18} strokeWidth={2} />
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
  exiting = false,
}: {
  dish: DishItem;
  mode: 'browse' | 'order';
  selected: boolean;
  meta: string;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  exiting?: boolean;
}) {
  const reduce = useLiveReducedMotion();
  const [imgFailed, setImgFailed] = useState(false);
  const [rowPressed, setRowPressed] = useState(false);
  const checkIconRef = useRef<AnimatedIconHandle>(null);
  const prevSelectedRef = useRef(selected);
  const checkTimerRef = useRef<number | null>(null);
  const imgSrc = uploadUrl(dish.imagePath);

  // Trigger real short-to-long CheckIcon stroke draw (60ms -> 190ms) when selected transitions false -> true
  useEffect(() => {
    if (checkTimerRef.current !== null) {
      window.clearTimeout(checkTimerRef.current);
      checkTimerRef.current = null;
    }
    if (mode === 'order' && selected && !prevSelectedRef.current && !reduce) {
      checkTimerRef.current = window.setTimeout(() => {
        checkTimerRef.current = null;
        checkIconRef.current?.startAnimation();
      }, 60);
    }
    prevSelectedRef.current = selected;
    return () => {
      if (checkTimerRef.current !== null) {
        window.clearTimeout(checkTimerRef.current);
        checkTimerRef.current = null;
      }
    };
  }, [mode, selected, reduce]);

  const releasePress = () => setRowPressed(false);

  const rowInner = (
    <>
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
          data-order-sign="true"
          animate={reduce ? { scale: 1 } : { scale: rowPressed ? 0.94 : 1 }}
          transition={
            reduce
              ? { duration: 0 }
              : rowPressed
                ? { duration: DURATIONS.press, ease: EASINGS.out }
                : SPRINGS.snappy
          }
          aria-hidden="true"
          className={cn(
            'relative mr-[3px] grid size-[32px] shrink-0 place-items-center rounded-full transition-colors duration-190 ease-[var(--ease-out)] motion-reduce:duration-[80ms] after:absolute after:-inset-[6px] after:rounded-full',
            selected
              ? 'bg-brand text-brand-fg'
              : 'bg-surface-muted text-ink',
          )}
        >
          {/* 0-90ms: Plus rotates 45deg and fades out; unpick restores cleanly in-place */}
          <m.span
            initial={false}
            animate={
              reduce
                ? { opacity: selected ? 0 : 1, rotate: 0, scale: 1 }
                : selected
                  ? { opacity: 0, rotate: 45, scale: 0.72 }
                  : { opacity: 1, rotate: 0, scale: 1 }
            }
            transition={
              reduce
                ? { duration: 0.08, ease: 'linear' }
                : selected
                  ? { duration: 0.09, ease: EASINGS.out }
                  : { duration: 0.14, delay: 0.04, ease: EASINGS.out }
            }
            className="col-start-1 row-start-1 inline-flex"
          >
            <PlusIcon size={18} strokeWidth={2.25} isAnimated={false} />
          </m.span>

          {/* 60-190ms: Check draws short-to-long stroke and pops into place */}
          <m.span
            initial={false}
            animate={
              reduce
                ? { opacity: selected ? 1 : 0, scale: 1 }
                : selected
                  ? { opacity: 1, scale: 1 }
                  : { opacity: 0, scale: 0.72 }
            }
            transition={
              reduce
                ? { duration: 0.08, ease: 'linear' }
                : selected
                  ? { duration: 0.13, delay: 0.06, ease: EASINGS.out }
                  : { duration: 0.09, ease: EASINGS.exit }
            }
            className="col-start-1 row-start-1 inline-flex"
          >
            <CheckIcon
              ref={checkIconRef}
              size={17}
              strokeWidth={2.7}
              duration={0.68}
              disabled={disabled}
            />
          </m.span>
        </m.span>
      ) : (
        <m.span
          animate={reduce ? { scale: 1 } : { scale: rowPressed ? 0.94 : 1 }}
          transition={reduce ? { duration: 0 } : SPRINGS.snappy}
          className="inline-flex shrink-0"
        >
          <ChevronRightIcon
            size={16}
            strokeWidth={2}
            className="shrink-0 text-ink-muted opacity-70"
          />
        </m.span>
      )}
    </>
  );

  if (exiting) {
    return (
      <div
        aria-hidden="true"
        className="pointer-events-none flex min-h-[89px] w-full select-none items-center gap-[15px] py-2 text-left"
      >
        {rowInner}
      </div>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      onPointerDown={(e) => {
        if (disabled) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        setRowPressed(true);
      }}
      onPointerUp={releasePress}
      onPointerCancel={releasePress}
      onPointerLeave={releasePress}
      onBlur={releasePress}
      onKeyDown={(e) => {
        if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
          setRowPressed(true);
        }
      }}
      onKeyUp={releasePress}
      aria-pressed={mode === 'order' ? selected : undefined}
      className={cn(
        'group/row flex w-full cursor-pointer items-center text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-60',
        'min-h-[89px] gap-[15px] py-2',
      )}
    >
      {rowInner}
    </button>
  );
}

/** Browse Gallery Tile (2-col mobile / 4-col desktop, zero card box) */
function DishPhotoTile({
  dish,
  meta,
  onClick,
  disabled = false,
  exiting = false,
}: {
  dish: DishItem;
  meta: string;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  disabled?: boolean;
  exiting?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const pinHover = useIconHover<HTMLButtonElement>(disabled || exiting);
  const imgSrc = uploadUrl(dish.imagePath);

  const tileInner = (
    <>
      <div
        data-dish-photo-frame="true"
        className="relative aspect-[1.21] w-full overflow-hidden rounded-[18px] bg-surface-muted lg:aspect-[1.42]"
      >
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
            <PinIcon ref={pinHover.ref} size={15} disabled={disabled || exiting} />
          </span>
        )}
      </div>
      <span className="mt-[9px] ml-[1px] w-full truncate text-[17px] font-semibold leading-[23px] tracking-[-0.015em] text-ink lg:mt-[12px] lg:text-[18px]">
        {dish.name}
      </span>
      <span className="mt-[3px] ml-[1px] w-full truncate text-[13px] leading-[19px] text-ink-muted lg:text-[14px]">
        {meta}
      </span>
    </>
  );

  if (exiting) {
    return (
      <div
        aria-hidden="true"
        data-dish-tile={dish.id}
        className="pointer-events-none flex w-full min-w-0 select-none flex-col items-start text-left"
      >
        {tileInner}
      </div>
    );
  }

  return (
    <button
      type="button"
      data-dish-tile={dish.id}
      disabled={disabled}
      onClick={onClick}
      {...pinHover.activationProps}
      className="group flex w-full min-w-0 cursor-pointer flex-col items-start text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {tileInner}
    </button>
  );
}

/** Browse item wrapper for AnimatePresence popLayout:
 *  - Preserved items stay mounted (same DOM node) and glide smoothly via layout="position".
 *  - Removed items immediately become inert + non-interactive on exit frame 0 and fade out over 120ms (0ms in reduced motion). */
const BrowseDishLayoutItem = forwardRef<
  HTMLDivElement,
  {
    dish: DishItem;
    desktopLayout: 'grid' | 'list';
    enterDelay: number;
    reduce: boolean;
    disabled: boolean;
    meta: string;
    onDishClick: (dish: DishItem, source: HTMLButtonElement) => void;
  }
>(function BrowseDishLayoutItem(
  { dish, desktopLayout, enterDelay, reduce, disabled, meta, onDishClick },
  forwardedRef,
) {
  const isPresent = useIsPresent();
  const localRef = useRef<HTMLDivElement | null>(null);

  const setRefs = (node: HTMLDivElement | null) => {
    localRef.current = node;
    if (typeof forwardedRef === 'function') {
      forwardedRef(node);
    } else if (forwardedRef) {
      forwardedRef.current = node;
    }
  };

  useLayoutEffect(() => {
    const el = localRef.current;
    if (!el) return;
    (el as HTMLElement & { inert: boolean }).inert = !isPresent;
  }, [isPresent]);

  return (
    <m.div
      ref={setRefs}
      data-dish-layout-item={dish.id}
      data-dish-exiting={!isPresent ? 'true' : undefined}
      layout={!reduce && isPresent ? 'position' : false}
      initial={reduce ? false : { opacity: 0, y: 6 }}
      animate={{
        opacity: 1,
        y: 0,
        scale: 1,
        transition: reduce
          ? { duration: 0 }
          : {
              duration: 0.15,
              delay: enterDelay,
              ease: EASINGS.out,
            },
      }}
      exit={
        reduce
          ? { opacity: 0, transition: { duration: 0 } }
          : {
              opacity: 0,
              scale: 0.98,
              transition: { duration: 0.12, ease: EASINGS.exit },
            }
      }
      transition={
        reduce
          ? { duration: 0 }
          : { layout: { duration: 0.22, ease: EASINGS.out } }
      }
      className={cn(
        desktopLayout === 'list'
          ? 'relative'
          : isPresent
            ? 'gc-gallery-item relative z-[1]'
            : 'gc-gallery-item-exiting z-0',
        !isPresent && 'pointer-events-none select-none',
      )}
    >
      {desktopLayout === 'list' ? (
        <DishFlatRow
          dish={dish}
          mode="browse"
          disabled={disabled || !isPresent}
          exiting={!isPresent}
          selected={false}
          meta={meta}
          onClick={(event) => {
            if (!isPresent) return;
            onDishClick(dish, event.currentTarget);
          }}
        />
      ) : (
        <DishPhotoTile
          dish={dish}
          disabled={disabled || !isPresent}
          exiting={!isPresent}
          meta={meta}
          onClick={(event) => {
            if (!isPresent) return;
            onDishClick(dish, event.currentTarget);
          }}
        />
      )}
    </m.div>
  );
});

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
  const reduce = useLiveReducedMotion();

  const [internalQuery, setInternalQuery] = useState('');
  const query = controlledQuery !== undefined ? controlledQuery : internalQuery;
  const setQuery = onQueryChange ?? setInternalQuery;

  const [activeCatId, setActiveCatId] = useState<string>('__all__');
  const [pressedCatId, setPressedCatId] = useState<string | null>(null);
  const [desktopLayout, setDesktopLayout] = useState<'grid' | 'list'>('grid');
  const hasMountedBrowseRef = useRef(false);
  useEffect(() => {
    hasMountedBrowseRef.current = true;
  }, []);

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
      ) : (
        <>
          {(categoryTabs.length > 1 || mode === 'browse') && (
            <div
              className={cn(
                'flex items-center gap-2 lg:mt-1 lg:mb-5 lg:gap-4',
                categoryTabs.length > 1 ? 'justify-between' : 'justify-end py-1.5',
              )}
            >
              {categoryTabs.length > 1 && (
                <LayoutGroup id={segmentedLayoutId}>
                  <div
                    role="tablist"
                    aria-label={t('catmgr.sectionTitle')}
                    className={cn(
                      'gc-scroll-x gc-scroll-x-fade flex h-[64px] min-w-0 flex-1 items-center gap-1.5 pr-4 text-[14px] lg:mr-0 lg:h-[44px] lg:gap-[20px] lg:pr-0 lg:text-[16px]',
                      mode !== 'browse' && '-mr-[20px] pr-8',
                    )}
                  >
                    {categoryTabs.map((tab) => {
                      const active = activeCatId === tab.id;
                      const pressed = pressedCatId === tab.id;
                      const releaseTabPress = () =>
                        setPressedCatId((curr) => (curr === tab.id ? null : curr));
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          data-cat-tab={tab.id}
                          aria-selected={active}
                          onPointerDown={(e) => {
                            if (e.pointerType === 'mouse' && e.button !== 0) return;
                            setPressedCatId(tab.id);
                          }}
                          onPointerUp={releaseTabPress}
                          onPointerCancel={releaseTabPress}
                          onPointerLeave={releaseTabPress}
                          onBlur={releaseTabPress}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') setPressedCatId(tab.id);
                          }}
                          onKeyUp={releaseTabPress}
                          onClick={() => setActiveCatId(tab.id)}
                          className={cn(
                            'group/cattab relative flex h-[44px] min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center whitespace-nowrap transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]',
                            'px-3 lg:px-1.5',
                            active ? 'font-bold text-action-fg lg:text-ink' : 'font-medium text-ink lg:text-ink-muted lg:hover:text-ink',
                          )}
                        >
                          <span className="pointer-events-none absolute inset-x-0 inset-y-[5px] z-0 rounded-full bg-surface-muted lg:hidden" />
                          {active && (
                            <m.span
                              layoutId={segmentedLayoutId}
                              transition={reduce ? { duration: 0 } : SPRINGS.snappy}
                              className="pointer-events-none absolute inset-x-0 inset-y-[5px] z-[1] rounded-full bg-action lg:inset-x-[3px] lg:top-auto lg:bottom-0 lg:h-[3px] lg:bg-brand-indicator"
                            />
                          )}
                          <span
                            data-press-inner="true"
                            className={cn(
                              'relative z-[2] inline-flex items-center justify-center',
                              !reduce &&
                                'transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/cattab:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/cattab:scale-100',
                              !reduce && pressed && 'scale-[0.94]',
                            )}
                          >
                            {tab.label}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </LayoutGroup>
              )}

              {/* Grid / List view switcher (enabled on mobile & desktop, sparse & full menus) */}
              {mode === 'browse' && (
                <div className="flex shrink-0 items-center gap-1 pr-0.5 lg:gap-2 lg:pr-1">
                  <button
                    type="button"
                    data-view-toggle="grid"
                    aria-label={locale === 'en' ? 'Grid view' : '网格视图'}
                    aria-pressed={desktopLayout === 'grid'}
                    onClick={() => setDesktopLayout('grid')}
                    className={cn(
                      'group/vgrid inline-flex size-11 cursor-pointer items-center justify-center rounded-full transition-colors',
                      desktopLayout === 'grid' ? 'text-ink' : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <span
                      data-press-inner="true"
                      className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/vgrid:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/vgrid:scale-100"
                    >
                      <GridIcon size={20} active={desktopLayout === 'grid'} />
                    </span>
                  </button>
                  <button
                    type="button"
                    data-view-toggle="list"
                    aria-label={locale === 'en' ? 'List view' : '列表视图'}
                    aria-pressed={desktopLayout === 'list'}
                    onClick={() => setDesktopLayout('list')}
                    className={cn(
                      'group/vlist inline-flex size-11 cursor-pointer items-center justify-center rounded-full transition-colors',
                      desktopLayout === 'list' ? 'text-ink' : 'text-ink-muted hover:text-ink',
                    )}
                  >
                    <span
                      data-press-inner="true"
                      className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/vlist:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/vlist:scale-100"
                    >
                      <ListIcon size={20} active={desktopLayout === 'list'} />
                    </span>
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
          ) : (
            /* Browse Gallery / List unified stable layout container:
               - Preserved dishes NEVER remount on category switch or grid<->list toggle; they glide smoothly via layout="position" (220ms).
               - Only truly entering (150ms) / exiting (120ms) items play opacity/y transitions.
               - First-paint stagger (<=6 x 20ms) runs ONLY on initial mount. */
            <LayoutGroup id="menu-browse-items">
              <div
                data-menu-browse-layout={desktopLayout}
                className={
                  desktopLayout === 'list'
                    ? 'relative divide-y divide-hairline'
                    : 'gc-gallery'
                }
              >
                <AnimatePresence mode="popLayout" initial={false}>
                  {(desktopLayout === 'list' ? filteredDishes : gallery).map((dish, idx) => {
                    const enterDelay =
                      !hasMountedBrowseRef.current && !reduce
                        ? Math.min(idx, 5) * 0.02
                        : 0;
                    return (
                      <BrowseDishLayoutItem
                        key={dish.id}
                        dish={dish}
                        desktopLayout={desktopLayout}
                        enterDelay={enterDelay}
                        reduce={reduce}
                        disabled={disabled}
                        meta={formatDishMeta(dish, categoryNameMap, t)}
                        onDishClick={onDishClick}
                      />
                    );
                  })}
                </AnimatePresence>
              </div>
            </LayoutGroup>
          )}

          {footerContent}
        </>
      )}
    </div>
  );
}
