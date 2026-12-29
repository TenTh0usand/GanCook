import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronRightIcon,
  MoonIcon,
  StoreIcon,
  SunIcon,
} from '@/components/icons';
import { useI18n } from '@/i18n';
import { isDefaultMealTitle } from '@/components/meals/MealDrinksAdapter';
import { MealTitle } from '@/kit/meal';
import {
  cn,
  formatCents,
  formatTimeHHMM,
  uploadUrl,
} from '@/lib/format';
import { MEAL_TYPE_MAP } from '@/lib/roles';
import type { MealListItem } from '@/lib/types';

export interface MealCardProps {
  meal: MealListItem;
  today: string;
  timezone?: string;
  className?: string;
  /** Hide date column text for subsequent meals on the same day (shots/02.png) */
  showDate?: boolean;
}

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

function parseDayAndWeek(
  ymd: string,
  locale: 'zh' | 'en',
  t: (k: string) => string,
): { day: string; week: string } {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return { day: '', week: '' };
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const w = t(WEEK_KEYS[dow]);
  return {
    day: String(d),
    week: locale === 'en' ? WEEK_EN_SHORT[dow] : `周${w}`,
  };
}

function MealLineSymbol({ meal }: { meal: MealListItem }) {
  if (meal.kind === 'out') {
    return <StoreIcon size={21} strokeWidth={1.8} />;
  }
  if (meal.mealType === 'dinner' || meal.mealType === 'late') {
    return <MoonIcon size={20} strokeWidth={1.8} />;
  }
  return <SunIcon size={21} strokeWidth={1.8} />;
}

/**
 * Flat timeline schedule row (shots/02.png):
 * [38px Day/Weekday column] [56x56 photo/monochrome icon] [Title + Time·Place] [Trailing state/price] [>]
 */
export function MealCard({
  meal,
  today,
  timezone,
  className,
  showDate = true,
}: MealCardProps) {
  const { locale, t } = useI18n();
  const [imgFailed, setImgFailed] = useState(false);
  const meta = MEAL_TYPE_MAP[meal.mealType];
  const isOut = meal.kind === 'out';
  const coverSrc = uploadUrl(meal.coverThumbPath);
  const displayTitle = meal.title?.trim() || t(meta.labelKey);
  const timeLabel = formatTimeHHMM(meal.diningTime, timezone);
  const { day, week } = parseDayAndWeek(meal.date, locale, t);

  const placeLabel = isOut
    ? meal.venueName?.trim() || t('meals.filterOut')
    : t('meals.filterHome');

  const isLive = meal.status === 'ordering';
  let trailingLabel = t(`status.${meal.status}`);
  if (isOut && meal.status === 'done') {
    const cents =
      meal.paidCents != null && meal.paidCents > 0
        ? meal.paidCents
        : meal.totalCents != null && meal.totalCents > 0
          ? meal.totalCents
          : null;
    if (cents != null) {
      trailingLabel = `¥${formatCents(cents)}`;
    }
  }

  return (
    <Link
      to={`/meals/${meal.id}`}
      className={cn(
        'flex min-h-[88px] w-full items-center gap-[11px] py-2 text-left transition-opacity duration-150 active:opacity-70',
        'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--border-focus)]',
        meal.status === 'cancelled' && 'opacity-60',
        className,
      )}
    >
      {/* Fixed 38px Date Column — keeps dates and meal titles aligned on two crisp vertical lines */}
      <span
        aria-hidden={!showDate}
        className={cn('grid w-[38px] shrink-0 text-center leading-[1.2]', meal.date === today && 'text-brand-text')}
      >
        {showDate && (
          <>
            <span className="text-[21px] font-semibold tracking-[-0.02em]">
              {day}
            </span>
            <span className={cn('mt-[3px] text-[12px]', meal.date !== today && 'text-ink-muted')}>{week}</span>
          </>
        )}
      </span>

      {/* 56x56 Thumbnail or Monochrome Line Icon (Zero Emoji!) */}
      <span className="size-[56px] shrink-0 overflow-hidden rounded-[14px] bg-surface-muted">
        {coverSrc && !imgFailed ? (
          <img
            src={coverSrc}
            alt={displayTitle}
            loading="lazy"
            onError={() => setImgFailed(true)}
            className="size-full object-cover"
          />
        ) : (
          <span className="flex size-full items-center justify-center text-ink-muted">
            <MealLineSymbol meal={meal} />
          </span>
        )}
      </span>

      {/* Title & Single Quiet Meta Line */}
      <span className="flex min-w-0 flex-1 flex-col gap-[5px]">
        <span className="truncate text-[17px] font-semibold leading-[23px] tracking-[-0.015em] text-ink">
          {isDefaultMealTitle(meal.title) ? (
            <MealTitle mealType={meal.mealType} size="inline" />
          ) : (
            displayTitle
          )}
        </span>
        <span className="truncate text-[13px] leading-[19px] text-ink-muted">
          {timeLabel} · {placeLabel}
        </span>
      </span>

      {/* Trailing Value: ONLY live ordering uses burnt-orange dot + accent ink */}
      <span
        className={cn(
          'inline-flex shrink-0 items-center gap-[5px] text-[13px]',
          isLive ? 'font-medium text-brand-text' : 'text-ink-muted',
        )}
      >
        {isLive && (
          <i
            aria-hidden="true"
            className="inline-block size-[7px] rounded-full bg-brand-indicator"
          />
        )}
        {trailingLabel}
      </span>

      <ChevronRightIcon
        size={15}
        strokeWidth={2}
        className="shrink-0 text-ink-muted opacity-70"
      />
    </Link>
  );
}
