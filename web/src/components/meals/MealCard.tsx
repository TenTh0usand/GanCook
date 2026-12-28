import React from 'react';
import { Link } from 'react-router-dom';
import {
  CameraIcon,
  ChefHatIcon,
  StoreIcon,
} from '@/components/icons';
import { AvatarStack, Badge, HalfStarsDisplay, type BadgeTone } from '@/components/ui';
import { useT } from '@/i18n';
import {
  cn,
  formatCents,
  formatDateLabel,
  formatDeadlineCountdown,
  formatTimeHHMM,
  uploadUrl,
} from '@/lib/format';
import { MEAL_TYPE_MAP, OUT_CATEGORIES } from '@/lib/roles';
import type { MealListItem, MealStatus } from '@/lib/types';

export interface MealCardProps {
  meal: MealListItem;
  today: string;
  timezone?: string;
  className?: string;
  showDate?: boolean;
}

const STATUS_TONE: Record<MealStatus, BadgeTone> = {
  ordering: 'order',
  cooking: 'prep',
  done: 'cook',
  cancelled: 'neutral',
};

export function MealCard({
  meal,
  today,
  timezone,
  className,
  showDate = true,
}: MealCardProps) {
  const t = useT();
  const meta = MEAL_TYPE_MAP[meal.mealType];
  const isOut = meal.kind === 'out';
  const coverSrc = uploadUrl(meal.coverThumbPath);
  const displayTitle = meal.title?.trim() || t(meta.labelKey);
  const dateLabel = formatDateLabel(meal.date, today, t);
  const timeLabel = formatTimeHHMM(meal.diningTime, timezone);
  const statusLabel = t(`status.${meal.status}`);

  const outCatMeta = meal.outCategory
    ? OUT_CATEGORIES.find((c) => c.key === meal.outCategory)
    : undefined;

  let spendText: string | null = null;
  if (isOut) {
    if (meal.totalCents != null && meal.headcount != null && meal.headcount > 0) {
      spendText = t('outing.perShort', {
        n: formatCents(Math.round(meal.totalCents / meal.headcount)),
      });
    } else if (meal.paidCents != null && meal.paidCents > 0) {
      spendText = t('outing.paidShort', { n: formatCents(meal.paidCents) });
    } else if (meal.totalCents != null && meal.totalCents > 0) {
      spendText = t('outing.totalShort', { n: formatCents(meal.totalCents) });
    }
  }

  const previewDishes = meal.dishNames.slice(0, 3);
  const extraDishes = meal.dishNames.length - previewDishes.length;

  const showDeadline = meal.status === 'ordering';
  const deadlineText = showDeadline
    ? formatDeadlineCountdown(meal.orderDeadline, t, timezone, today)
    : null;

  const hasMiddleRow = isOut || previewDishes.length > 0;
  const hasFooter =
    (!isOut && (meal.cooks.length > 0 || meal.orderCount > 0)) ||
    (isOut && meal.companions.length > 0) ||
    meal.avgScoreX10 != null ||
    (meal.photoCount > 0 && !coverSrc);

  return (
    <Link
      to={`/meals/${meal.id}`}
      className={cn(
        'group block rounded-[20px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
        className,
      )}
    >
      <article
        className={cn(
          'gc-card gc-lift relative flex gap-3.5 overflow-hidden rounded-[20px] border bg-surface p-3.5 shadow-[var(--shadow-elev-1)]',
          'transition-[box-shadow,transform,border-color] duration-150 ease-[var(--ease-out)]',
          'group-hover:shadow-[var(--shadow-elev-hover)] group-active:scale-[0.985]',
          isOut ? 'border-[var(--role-out-border)]/70' : 'border-transparent',
          meal.status === 'cancelled' && 'opacity-70',
        )}
      >
        {/* Subtle tonal wash corner for outing cards */}
        {isOut && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 start-0 w-1 bg-role-out-solid/75"
          />
        )}

        {/* Cover Thumbnail or Subtle Warm/Berry Placeholder */}
        <div
          className={cn(
            'relative size-[76px] shrink-0 overflow-hidden rounded-xl sm:size-[84px]',
            !coverSrc &&
              (isOut
                ? 'border border-[var(--role-out-border)] bg-role-out-bg'
                : 'border border-brand-wash-border bg-brand-wash/70'),
          )}
        >
          {coverSrc ? (
            <img
              src={coverSrc}
              alt={displayTitle}
              loading="lazy"
              className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
            />
          ) : (
            <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 select-none">
              <span className="text-2xl leading-none" aria-hidden="true">
                {meta.emoji}
              </span>
              <span
                className={cn(
                  'text-[10px] font-semibold',
                  isOut ? 'text-role-out' : 'text-brand-wash-fg',
                )}
              >
                {t(meta.labelKey)}
              </span>
            </div>
          )}

          {meal.photoCount > 0 && coverSrc && (
            <span className="pointer-events-none absolute bottom-1 end-1 inline-flex items-center gap-0.5 rounded-full bg-hero-dark/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--ink-on-dark)] backdrop-blur-sm">
              <CameraIcon size={10} />
              {meal.photoCount}
            </span>
          )}
        </div>

        {/* Main Content — vertically centered when sparse (no orders/footer) to prevent stretched blank gap */}
        <div
          className={cn(
            'flex min-w-0 flex-1 flex-col gap-1.5',
            !hasMiddleRow && !hasFooter ? 'justify-center' : 'justify-start',
          )}
        >
          {/* Header + Time tightly grouped */}
          <div className="space-y-1">
            {/* Top Row: Emoji + Title + Status Pill */}
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                {coverSrc && (
                  <span className="shrink-0 text-sm leading-none" aria-hidden="true">
                    {meta.emoji}
                  </span>
                )}
                <h3 className="truncate text-[16px] font-semibold leading-snug tracking-[-0.015em] text-ink">
                  {displayTitle}
                </h3>
                {meal.isAuto && (
                  <span className="shrink-0 rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
                    {t('mealcard.auto')}
                  </span>
                )}
              </div>

              <Badge tone={STATUS_TONE[meal.status]} size="xs">
                {statusLabel}
              </Badge>
            </div>

            {/* Time & Deadline Row */}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted">
              <span className="font-mono font-medium tabular-nums">
                {showDate ? `${dateLabel} ${timeLabel}` : timeLabel}
              </span>
              {deadlineText && (
                <span className="truncate font-medium text-role-order">
                  · {deadlineText}
                </span>
              )}
            </div>
          </div>

          {/* Mode-Specific Middle Row */}
          {isOut ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="out" size="xs" icon={<StoreIcon size={11} />}>
                {outCatMeta ? t(outCatMeta.labelKey) : t('outing.label')}
              </Badge>
              {meal.venueName && (
                <span className="max-w-[140px] truncate text-xs font-medium text-ink-body">
                  {meal.venueName}
                </span>
              )}
              {spendText && (
                <span className="font-mono text-xs font-semibold tabular-nums text-role-out">
                  {spendText}
                </span>
              )}
            </div>
          ) : previewDishes.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1">
              {previewDishes.map((name) => (
                <span
                  key={name}
                  className="max-w-[104px] truncate rounded-md border border-hairline-soft bg-surface-muted/80 px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary"
                >
                  {name}
                </span>
              ))}
              {extraDishes > 0 && (
                <span className="font-mono text-[11px] font-semibold tabular-nums text-ink-muted">
                  +{extraDishes}
                </span>
              )}
            </div>
          ) : null}

          {/* Footer Row: Cooks / Companions / Orders / Rating / Photo count */}
          {hasFooter && (
            <div className="mt-auto flex items-center justify-between gap-2 pt-0.5">
              <div className="flex min-w-0 items-center gap-2">
                {!isOut && meal.cooks.length > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <AvatarStack users={meal.cooks} max={3} size="xs" />
                    <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-role-cook">
                      <ChefHatIcon size={12} />
                      <span className="max-w-[72px] truncate">
                        {meal.cooks.map((c) => c.name).join(t('common.listSep'))}
                      </span>
                    </span>
                  </span>
                )}

                {isOut && meal.companions.length > 0 && (
                  <AvatarStack users={meal.companions} max={4} size="xs" />
                )}

                {!isOut && meal.orderCount > 0 && (
                  <span className="font-mono text-[11px] font-medium tabular-nums text-ink-muted">
                    {t('mealcard.people', { n: meal.orderCount })}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {meal.photoCount > 0 && !coverSrc && (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] font-medium tabular-nums text-ink-muted">
                    <CameraIcon size={12} />
                    {meal.photoCount}
                  </span>
                )}
                {meal.avgScoreX10 != null && (
                  <span className="inline-flex items-center gap-1">
                    <HalfStarsDisplay scoreX10={meal.avgScoreX10} size={13} />
                    {meal.reviewCount > 1 && (
                      <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                        ({meal.reviewCount})
                      </span>
                    )}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      </article>
    </Link>
  );
}
