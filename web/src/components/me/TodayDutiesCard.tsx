import React, { useMemo, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  CheckIcon,
  ChefHatIcon,
  DropletsIcon,
  ShoppingBasketIcon,
} from '@/components/icons';
import { Segmented, Skeleton } from '@/components/ui';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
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
  const reduce = useLiveReducedMotion();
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
    <section className="space-y-4">
      {/* Header + Today/Yesterday Segmented */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
            {t('duties.title')}
          </h2>
          {activeDate && (
            <p className="text-[13px] text-ink-muted">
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
        <m.div
          key={`duties-list-${dayTab}`}
          initial={reduce ? false : { opacity: 0.85, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduce ? { duration: 0 } : { duration: 0.15, ease: EASINGS.out }}
          className="divide-y divide-hairline-soft"
        >
          {MEAL_TYPES.map((mt) => {
            const state = slotsMap?.[mt.key] ?? {
              prep: false,
              cook: false,
              clean: false,
            };
            return (
              <div
                key={mt.key}
                className="flex min-h-[52px] items-center justify-between gap-2 py-1 first:pt-0 last:pb-0"
              >
                <span className="min-w-0 truncate text-[15px] font-semibold text-ink">
                  {t(mt.labelKey)}
                </span>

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
                        className="group/duty inline-flex min-h-[44px] min-w-[54px] sm:min-w-[66px] cursor-pointer select-none items-center justify-center py-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)] disabled:opacity-50"
                      >
                        <span
                          data-press-inner="true"
                          className={cn(
                            'inline-flex h-[34px] w-full items-center justify-center gap-1 rounded-full border px-2 sm:px-2.5 text-[12px] font-semibold',
                            'transition-[transform,scale,background-color,border-color,color] duration-150 ease-[var(--ease-out)]',
                            'group-active/duty:scale-[0.94] motion-reduce:group-active/duty:scale-100',
                            active
                              ? cn(meta.bgClass, meta.borderClass, meta.fgClass)
                              : 'border-hairline bg-surface text-ink-muted group-hover/duty:border-hairline-strong group-hover/duty:text-ink-secondary',
                          )}
                        >
                          <span className="inline-flex size-3.5 items-center justify-center">
                            <AnimatePresence mode="popLayout" initial={false}>
                              {active ? (
                                <m.span
                                  key="chk"
                                  initial={reduce ? false : { opacity: 0, scale: 0.65 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
                                  transition={reduce ? { duration: 0.08 } : { duration: 0.16, ease: EASINGS.out }}
                                  className="inline-flex items-center justify-center"
                                >
                                  <CheckIcon size={12} strokeWidth={2.5} active={active} />
                                </m.span>
                              ) : (
                                <m.span
                                  key="ico"
                                  initial={reduce ? false : { opacity: 0, scale: 0.7 }}
                                  animate={{ opacity: 1, scale: 1 }}
                                  exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
                                  transition={reduce ? { duration: 0.08 } : { duration: 0.14, ease: EASINGS.out }}
                                  className="inline-flex items-center justify-center"
                                >
                                  {DUTY_ICONS[kind]}
                                </m.span>
                              )}
                            </AnimatePresence>
                          </span>
                          <span>{pillLabel}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </m.div>
      )}

      {/* Quiet Neutral 4-Role Count Summary Row */}
      <div className="space-y-2.5 border-t border-hairline pt-4">
        <div className="flex items-center justify-between gap-2 text-[13px]">
          <span className="font-medium text-ink-muted">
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
              <div
                key={role}
                className="flex flex-col items-center rounded-[14px] bg-surface-muted py-2.5 text-center"
              >
                <span className="text-[12px] text-ink-muted">
                  {t(ROLE_META[role].labelKey)}
                </span>
                <span className="mt-0.5 text-[18px] font-bold tabular-nums text-ink">
                  {count}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
