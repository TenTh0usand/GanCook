import React, { useMemo, useState } from 'react';
import {
  TodayDutiesPanel,
  type DutyDay,
  type DutySnapshot,
} from '@/kit/duties';
import { useI18n } from '@/i18n';
import { MEAL_TYPES, ROLE_KINDS, ROLE_META } from '@/lib/roles';
import type {
  DutiesData,
  DutyKind,
  DutySlotState,
  MealType,
  RoleKind,
} from '@/lib/types';

export interface TodayDutiesCardProps {
  data: DutiesData | null;
  loading: boolean;
  pendingKey: string | null;
  loadError?: string;
  dayFeedback?: Partial<Record<DutyDay, string>>;
  dayError?: Partial<Record<DutyDay, string>>;
  onRetry?: () => void;
  onToggle: (date: string, slot: MealType, kind: DutyKind, next: boolean) => void;
}

function normalizeSlots(
  raw?: Record<MealType, DutySlotState>,
): Record<MealType, Record<DutyKind, boolean>> {
  const out = {} as Record<MealType, Record<DutyKind, boolean>>;
  for (const mt of MEAL_TYPES) {
    const s = raw?.[mt.key];
    out[mt.key] = {
      prep: Boolean(s?.prep),
      cook: Boolean(s?.cook),
      clean: Boolean(s?.clean),
    };
  }
  return out;
}

/**
 * Compute authentic per-day 4-role counts strictly from that day's 5 meal slots
 * (including `DutySlotState.order` returned by `/api/v1/duties`), fixing the
 * previous mismatch where lifetime `data.counts` collided with daily empty state.
 */
function computeDailyCounts(
  raw?: Record<MealType, DutySlotState>,
): Record<RoleKind, number> {
  const counts: Record<RoleKind, number> = {
    prep: 0,
    cook: 0,
    order: 0,
    clean: 0,
  };
  if (!raw) return counts;
  for (const mt of MEAL_TYPES) {
    const s = raw[mt.key];
    if (!s) continue;
    if (s.prep) counts.prep += 1;
    if (s.cook) counts.cook += 1;
    if (s.order) counts.order += 1;
    if (s.clean) counts.clean += 1;
  }
  return counts;
}

export function TodayDutiesCard({
  data,
  loading,
  pendingKey,
  loadError,
  dayFeedback,
  dayError,
  onRetry,
  onToggle,
}: TodayDutiesCardProps) {
  const { locale, t } = useI18n();
  const [day, setDay] = useState<DutyDay>('today');

  const days = useMemo<Record<DutyDay, DutySnapshot | null>>(() => {
    if (!data) return { today: null, yesterday: null };
    return {
      today: {
        date: data.today,
        slots: normalizeSlots(data.todaySlots),
        counts: computeDailyCounts(data.todaySlots),
        feedback: dayFeedback?.today,
        error: dayError?.today,
      },
      yesterday: {
        date: data.yesterday,
        slots: normalizeSlots(data.yesterdaySlots),
        counts: computeDailyCounts(data.yesterdaySlots),
        feedback: dayFeedback?.yesterday,
        error: dayError?.yesterday,
      },
    };
  }, [data, dayFeedback, dayError]);

  const lifetimeTotal = data
    ? data.counts.prep + data.counts.cook + data.counts.order + data.counts.clean
    : 0;

  return (
    <div className="space-y-2.5" data-today-duties-card="true">
      <TodayDutiesPanel
        day={day}
        days={days}
        onDayChange={setDay}
        onToggle={(date, slot, kind, next) => onToggle(date, slot, kind, next)}
        pendingKey={pendingKey}
        loading={loading && !data}
        loadError={loadError}
        onRetry={onRetry ? () => onRetry() : undefined}
      />

      {data && (
        <p
          data-duties-lifetime="true"
          className="text-[12px] leading-relaxed text-ink-muted tabular-nums"
        >
          <span>
            {locale === 'en'
              ? 'Daily counts in meal slots'
              : '当日按餐次统计'}
          </span>
          {lifetimeTotal > 0 && (
            <>
              <span>
                {locale === 'en'
                  ? ' · All-time (days / times): '
                  : ' · 历史累计（天/次）：'}
              </span>
              {ROLE_KINDS.map((role, idx) => {
                const unit =
                  role === 'prep' || role === 'clean'
                    ? locale === 'en'
                      ? 'd'
                      : '天'
                    : locale === 'en'
                      ? '×'
                      : '次';
                return (
                  <React.Fragment key={role}>
                    {idx > 0 && ' · '}
                    {t(ROLE_META[role].labelKey)} {data.counts[role] ?? 0}
                    {unit}
                  </React.Fragment>
                );
              })}
            </>
          )}
        </p>
      )}
    </div>
  );
}
