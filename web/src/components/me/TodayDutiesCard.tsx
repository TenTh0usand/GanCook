import React, { useMemo, useState } from 'react';
import {
  CheckIcon,
  ChefHatIcon,
  DropletsIcon,
  ShoppingBasketIcon,
} from '@/components/icons';
import { Badge, Card, Segmented, Skeleton } from '@/components/ui';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/format';
import { DUTY_KINDS, MEAL_TYPES, ROLE_KINDS, ROLE_META } from '@/lib/roles';
import type { DutiesData, DutyKind, MealType } from '@/lib/types';

export interface TodayDutiesCardProps {
  data: DutiesData | null;
  loading: boolean;
  pendingKey: string | null;
  onToggle: (date: string, slot: MealType, kind: DutyKind) => void;
}

const DUTY_ICONS: Record<DutyKind, React.ReactNode> = {
  prep: <ShoppingBasketIcon size={13} />,
  cook: <ChefHatIcon size={13} />,
  clean: <DropletsIcon size={13} />,
};

export function TodayDutiesCard({
  data,
  loading,
  pendingKey,
  onToggle,
}: TodayDutiesCardProps) {
  const { locale, t } = useI18n();
  const [dayTab, setDayTab] = useState<'today' | 'yesterday'>('today');

  const activeDate =
    dayTab === 'today' ? data?.today ?? '' : data?.yesterday ?? '';
  const slotsMap =
    dayTab === 'today' ? data?.todaySlots : data?.yesterdaySlots;

  const daySelectedSummary = useMemo(() => {
    if (!slotsMap) return { prep: 0, cook: 0, clean: 0 };
    let prep = 0;
    let cook = 0;
    let clean = 0;
    for (const mt of MEAL_TYPES) {
      const s = slotsMap[mt.key];
      if (!s) continue;
      if (s.prep) prep += 1;
      if (s.cook) cook += 1;
      if (s.clean) clean += 1;
    }
    return { prep, cook, clean };
  }, [slotsMap]);

  const anyDayChecked =
    daySelectedSummary.prep +
      daySelectedSummary.cook +
      daySelectedSummary.clean >
    0;

  return (
    <Card className="space-y-4">
      {/* Header + Today/Yesterday Segmented */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold leading-6 tracking-[-0.015em] text-ink">
            {t('duties.title')}
          </h2>
          {activeDate && (
            <p className="font-mono text-xs tabular-nums text-ink-muted">
              {activeDate}
            </p>
          )}
        </div>

        <div className="w-[156px] shrink-0">
          <Segmented<'today' | 'yesterday'>
            value={dayTab}
            onChange={setDayTab}
            layoutId="duties-day-pill"
            size="sm"
            ariaLabel={t('duties.title')}
            options={[
              { value: 'today', label: t('date.today') },
              { value: 'yesterday', label: t('date.yesterday') },
            ]}
          />
        </div>
      </div>

      {/* 5 Meal Slots x 3 Role Switches */}
      {loading && !data ? (
        <div className="space-y-2.5">
          {MEAL_TYPES.map((mt) => (
            <Skeleton key={mt.key} className="h-11 w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <div className="divide-y divide-hairline-soft">
          {MEAL_TYPES.map((mt) => {
            const state = slotsMap?.[mt.key] ?? {
              prep: false,
              cook: false,
              clean: false,
            };
            return (
              <div
                key={mt.key}
                className="flex min-h-[50px] items-center justify-between gap-2 py-2 first:pt-0.5 last:pb-0.5"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="text-base leading-none" aria-hidden="true">
                    {mt.emoji}
                  </span>
                  <span className="truncate text-sm font-semibold text-ink">
                    {t(mt.labelKey)}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
                  {DUTY_KINDS.map((kind) => {
                    const meta = ROLE_META[kind];
                    const active = state[kind];
                    const key = `${activeDate}:${mt.key}:${kind}`;
                    const busy = pendingKey === key;
                    const pillLabel =
                      locale === 'en' ? t(meta.shortKey) : t(meta.labelKey);

                    return (
                      <button
                        key={kind}
                        type="button"
                        role="switch"
                        aria-checked={active}
                        aria-label={`${t(mt.labelKey)} ${t(meta.labelKey)}`}
                        disabled={!activeDate || busy}
                        onClick={() =>
                          activeDate && onToggle(activeDate, mt.key, kind)
                        }
                        className={cn(
                          'inline-flex min-h-[38px] min-w-[54px] sm:min-w-[64px] cursor-pointer select-none items-center justify-center gap-1 rounded-full border px-2 sm:px-2.5 text-xs font-semibold',
                          'transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)]',
                          'not-disabled:active:scale-[0.94] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                          'disabled:opacity-50',
                          active
                            ? cn(meta.bgClass, meta.borderClass, meta.fgClass)
                            : 'border-hairline bg-surface text-ink-muted hover:border-hairline-strong hover:text-ink-secondary',
                        )}
                      >
                        {active ? (
                          <CheckIcon size={12} strokeWidth={2.5} />
                        ) : (
                          DUTY_ICONS[kind]
                        )}
                        <span>{pillLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Day Status Hint + 4-Color Count Summary Badges */}
      <div className="space-y-2.5 border-t border-hairline-soft pt-3">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="font-semibold text-ink-secondary">
            {dayTab === 'today' ? t('duties.myToday') : t('duties.myYesterday')}
          </span>
          {!anyDayChecked && (
            <span className="truncate text-ink-subtle">{t('duties.none')}</span>
          )}
        </div>

        <div className="grid grid-cols-4 gap-2">
          {ROLE_KINDS.map((role) => {
            const count = data?.counts[role] ?? 0;
            return (
              <Badge
                key={role}
                tone={role}
                size="md"
                shape="tag"
                className="h-auto w-full flex-col gap-0.5 py-2"
              >
                <span className="text-[11px] font-medium opacity-90">
                  {t(ROLE_META[role].labelKey)}
                </span>
                <span className="font-mono text-sm font-bold tabular-nums">
                  {count}
                </span>
              </Badge>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
