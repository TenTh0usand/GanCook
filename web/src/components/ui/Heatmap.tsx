import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m, useAnimationControls } from 'motion/react';
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/icons';
import { cn, shiftDateYMD } from '@/lib/format';
import { EASINGS, SPRINGS, useLiveReducedMotion } from '@/lib/motion';
import { ROLE_META } from '@/lib/roles';
import type { RoleKind, StatsDayEntry } from '@/lib/types';
import { useI18n } from '@/i18n';

export interface HeatmapProps {
  role: RoleKind;
  today: string;
  weeks?: number;
  days: Record<string, StatsDayEntry>;
  totalCount?: number;
  className?: string;
}

interface DayCell {
  date: string;
  raw: number;
  future: boolean;
  isToday: boolean;
  weekIndex: number;
  dayOfWeek: number;
  key: string;
}

function levelFor(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count === 3) return 3;
  return 4;
}

const ROLE_SOLID_VAR: Record<RoleKind, string> = {
  prep: 'var(--role-prep-solid)',
  cook: 'var(--role-cook-solid)',
  order: 'var(--role-order-solid)',
  clean: 'var(--role-clean-solid)',
};

const ROLE_LEVEL_VARS: Record<RoleKind, readonly [string, string, string, string, string]> = {
  prep: ['var(--hm-empty)', 'var(--hm-prep-1)', 'var(--hm-prep-2)', 'var(--hm-prep-3)', 'var(--hm-prep-4)'],
  cook: ['var(--hm-empty)', 'var(--hm-cook-1)', 'var(--hm-cook-2)', 'var(--hm-cook-3)', 'var(--hm-cook-4)'],
  order: ['var(--hm-empty)', 'var(--hm-order-1)', 'var(--hm-order-2)', 'var(--hm-order-3)', 'var(--hm-order-4)'],
  clean: ['var(--hm-empty)', 'var(--hm-clean-1)', 'var(--hm-clean-2)', 'var(--hm-clean-3)', 'var(--hm-clean-4)'],
};

const WEEK_SHORT_ZH = ['日', '一', '二', '三', '四', '五', '六'] as const;
const WEEK_SHORT_EN = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

function formatShortMD(ymd: string): string {
  const parts = ymd.split('-').map(Number);
  if (parts.length !== 3 || !parts[1] || !parts[2]) return ymd;
  return `${parts[1]}/${parts[2]}`;
}

/**
 * Full-width 18-week contribution heatmap with:
 * - Hand-tuned light/dark perceptual luminance scale (grayscale-safe)
 * - Today fine outline + Low→High legend
 * - Expandable 7-day large touch picker (every day button >= 44x44 CSS px)
 * - Full keyboard navigation across adjacent days & weeks
 */
export function Heatmap({
  role,
  today,
  weeks = 18,
  days,
  totalCount,
  className,
}: HeatmapProps) {
  const { locale, t } = useI18n();
  const meta = ROLE_META[role];
  const solidVar = ROLE_SOLID_VAR[role];
  const levelVars = ROLE_LEVEL_VARS[role];

  const [expanded, setExpanded] = useState(false);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const dayBtnRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const { grid, weeksList, cellByDate, selectableDates } = useMemo(() => {
    const [y, m, d] = today.split('-').map(Number);
    const todayDate = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
    const dow = todayDate.getUTCDay();
    const totalDays = (weeks - 1) * 7 + dow + 1;
    const startYMD = shiftDateYMD(today, -(totalDays - 1));

    const cells: DayCell[] = [];
    const byWeek: DayCell[][] = [];
    const byDate = new Map<string, DayCell>();
    const validDates: string[] = [];

    for (let w = 0; w < weeks; w++) {
      const col: DayCell[] = [];
      for (let r = 0; r < 7; r++) {
        const idx = w * 7 + r;
        const date = shiftDateYMD(startYMD, idx);
        const future = idx >= totalDays;
        const entry = days[date];
        let raw = 0;
        if (entry && !future) {
          const base = entry[role] ?? 0;
          if (role === 'prep') raw = entry.prepRaw ?? base;
          else if (role === 'clean') raw = entry.cleanRaw ?? base;
          else raw = base;
        }
        const cell: DayCell = {
          date,
          raw,
          future,
          isToday: date === today,
          weekIndex: w,
          dayOfWeek: r,
          key: `${w}-${r}`,
        };
        cells.push(cell);
        col.push(cell);
        byDate.set(date, cell);
        if (!future) validDates.push(date);
      }
      byWeek.push(col);
    }

    return {
      grid: cells,
      weeksList: byWeek,
      cellByDate: byDate,
      selectableDates: validDates,
    };
  }, [today, weeks, days, role]);

  const activeDate = selectedDate && cellByDate.has(selectedDate) ? selectedDate : today;
  const activeCell = cellByDate.get(activeDate) ?? null;
  const activeWeekIdx = activeCell ? activeCell.weekIndex : weeks - 1;
  const activeWeekCells = weeksList[activeWeekIdx] ?? [];

  const roleLabel = t(meta.labelKey);

  const selectAndFocusDate = (nextDate: string, shouldFocus = false) => {
    const target = cellByDate.get(nextDate);
    if (!target || target.future) return;
    setSelectedDate(nextDate);
    setExpanded(true);
    if (shouldFocus) {
      requestAnimationFrame(() => {
        dayBtnRefs.current.get(nextDate)?.focus();
      });
    }
  };

  const stepSelectedDay = (deltaDays: number, shouldFocus = false) => {
    const curIdx = selectableDates.indexOf(activeDate);
    if (curIdx < 0) return;
    const nextIdx = Math.max(0, Math.min(selectableDates.length - 1, curIdx + deltaDays));
    const nextDate = selectableDates[nextIdx];
    if (nextDate) {
      selectAndFocusDate(nextDate, shouldFocus);
    }
  };

  const stepWeek = (deltaWeeks: number) => {
    const nextW = Math.max(0, Math.min(weeks - 1, activeWeekIdx + deltaWeeks));
    const col = weeksList[nextW];
    if (!col) return;
    const preferred = col[activeCell?.dayOfWeek ?? 0];
    const valid = preferred && !preferred.future
      ? preferred
      : [...col].reverse().find((c) => !c.future);
    if (valid) {
      setSelectedDate(valid.date);
    }
  };

  const toggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev;
      if (next) {
        setSelectedDate((cur) => cur ?? today);
      } else {
        setSelectedDate(null);
      }
      return next;
    });
  };

  const handleKeyboardNav = (e: React.KeyboardEvent, focusDayBtn: boolean) => {
    switch (e.key) {
      case 'ArrowLeft':
        e.preventDefault();
        stepSelectedDay(-1, focusDayBtn);
        break;
      case 'ArrowRight':
        e.preventDefault();
        stepSelectedDay(1, focusDayBtn);
        break;
      case 'ArrowUp':
        e.preventDefault();
        stepSelectedDay(-7, focusDayBtn);
        break;
      case 'ArrowDown':
        e.preventDefault();
        stepSelectedDay(7, focusDayBtn);
        break;
      case 'Home':
        e.preventDefault();
        if (selectableDates[0]) selectAndFocusDate(selectableDates[0], focusDayBtn);
        break;
      case 'End':
        e.preventDefault();
        if (selectableDates.length > 0) {
          selectAndFocusDate(selectableDates[selectableDates.length - 1], focusDayBtn);
        }
        break;
      case 'Enter':
      case ' ':
        if (!focusDayBtn) {
          e.preventDefault();
          toggleExpanded();
        }
        break;
      default:
        break;
    }
  };

  const weekStart = activeWeekCells[0]?.date ?? today;
  const weekEnd = activeWeekCells[6]?.date ?? today;
  const reduce = useLiveReducedMotion();
  const [prevNavSeq, setPrevNavSeq] = useState(0);
  const [nextNavSeq, setNextNavSeq] = useState(0);
  const prevWeekIdxRef = useRef(activeWeekIdx);
  const weekStripControls = useAnimationControls();

  useLayoutEffect(() => {
    const prev = prevWeekIdxRef.current;
    prevWeekIdxRef.current = activeWeekIdx;
    if (reduce || !expanded || prev === activeWeekIdx) return;
    const dir = activeWeekIdx > prev ? 1 : -1;
    weekStripControls.stop();
    weekStripControls.set({ x: dir * 6, opacity: 0.72 });
    void weekStripControls.start({
      x: 0,
      opacity: 1,
      transition: { duration: 0.15, ease: EASINGS.out },
    });
  }, [activeWeekIdx, expanded, reduce, weekStripControls]);

  useEffect(() => {
    if (reduce) {
      weekStripControls.stop();
      weekStripControls.set({ x: 0, opacity: 1 });
    }
  }, [reduce, weekStripControls]);

  return (
    <div className={cn('mt-[20px]', className)} data-heatmap-role={role}>
      {/* Role Header + Live Selected Date/Count Readout */}
      <div className="flex flex-wrap items-center gap-[6px] text-[14px] font-semibold text-ink">
        <i
          aria-hidden="true"
          className="inline-block size-[7px] rounded-full"
          style={{ backgroundColor: solidVar }}
        />
        <span>{roleLabel}</span>
        <span
          data-heatmap-readout={role}
          aria-live="polite"
          aria-atomic="true"
          className="ml-auto text-[13px] font-normal tabular-nums text-ink-muted"
        >
          {selectedDate && activeCell
            ? `${activeCell.date} · ${activeCell.raw} ${t('stats.unitTimes')}${totalCount !== undefined ? ` / ${totalCount}` : ''}`
            : totalCount !== undefined
              ? `${totalCount} ${t('stats.unitTimes')}`
              : ''}
        </span>
      </div>

      {/* 18-Week Overview Grid (focusable composite widget; clicking any cell expands that week's >=44px day picker) */}
      <div
        role="group"
        tabIndex={0}
        aria-label={
          locale === 'en'
            ? `${roleLabel} ${weeks}-week overview, press Enter or arrow keys to inspect daily counts`
            : `${roleLabel}近 ${weeks} 周总览，按方向键或回车按日查看次数`
        }
        onKeyDown={(e) => handleKeyboardNav(e, false)}
        className="mt-[10px] grid cursor-pointer grid-flow-col gap-[3.6px] rounded-[8px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
        style={{
          gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))`,
          gridTemplateRows: 'repeat(7, minmax(0, 1fr))',
        }}
      >
        {grid.map((cell) => {
          const isSelectedCell = expanded && cell.date === activeDate;

          if (cell.future) {
            return (
              <span
                key={cell.key}
                data-heatmap-cell={cell.date}
                data-state="future"
                style={{
                  backgroundColor: 'var(--hm-future)',
                  gridColumn: cell.weekIndex + 1,
                  gridRow: cell.dayOfWeek + 1,
                }}
                className="aspect-square rounded-[3.5px] ring-1 ring-inset ring-hairline-soft"
                aria-hidden="true"
              />
            );
          }

          const lvl = levelFor(cell.raw);
          const bg = levelVars[lvl];

          return (
            <span
              key={cell.key}
              data-heatmap-cell={cell.date}
              data-level={lvl}
              data-today={cell.isToday ? 'true' : undefined}
              title={`${cell.date} · ${roleLabel}: ${cell.raw}`}
              onClick={() => selectAndFocusDate(cell.date, true)}
              style={{
                backgroundColor: bg,
                gridColumn: cell.weekIndex + 1,
                gridRow: cell.dayOfWeek + 1,
              }}
              className={cn(
                'aspect-square w-full rounded-[3.5px] transition-transform duration-100',
                cell.isToday && 'ring-[1.5px] ring-inset ring-ink/80',
                isSelectedCell && 'scale-110 ring-[2px] ring-ink',
              )}
            />
          );
        })}
        {expanded && (
          <m.span
            layout={!reduce}
            transition={reduce ? { duration: 0 } : SPRINGS.snappy}
            aria-hidden="true"
            data-heatmap-active-week={activeWeekIdx}
            style={{
              gridColumn: activeWeekIdx + 1,
              gridRow: '1 / 8',
            }}
            className="pointer-events-none z-10 -m-[2.5px] rounded-[6px] ring-[1.5px] ring-ink/70"
          />
        )}
      </div>

      {/* Footer: >=44px Day-Picker Toggle + Today Marker + Low→High Legend */}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          data-heatmap-expand={role}
          aria-expanded={expanded}
          onClick={toggleExpanded}
          className="-ml-2 inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center gap-1 rounded-full px-2 text-[12px] font-medium text-ink-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
        >
          <span>
            {expanded
              ? locale === 'en'
                ? 'Hide daily'
                : '收起选日'
              : locale === 'en'
                ? 'Inspect days'
                : '按日查看'}
          </span>
        </button>

        <div
          aria-label={locale === 'en' ? 'Intensity legend' : '强度图例'}
          className="flex items-center gap-2 text-[11px] text-ink-muted"
        >
          <span className="inline-flex items-center gap-1">
            <span
              aria-hidden="true"
              className="inline-block size-[10px] rounded-[2.5px] ring-[1.5px] ring-inset ring-ink/80"
              style={{ backgroundColor: 'var(--hm-empty)' }}
            />
            <span>{t('date.today')}</span>
          </span>

          <span className="inline-flex items-center gap-1">
            <span>{locale === 'en' ? 'Low' : '低'}</span>
            {([0, 1, 2, 3, 4] as const).map((lvl) => (
              <span
                key={lvl}
                aria-hidden="true"
                className="inline-block size-[10px] rounded-[2.5px]"
                style={{ backgroundColor: levelVars[lvl] }}
              />
            ))}
            <span>{locale === 'en' ? 'High' : '高'}</span>
          </span>
        </div>
      </div>

      {/* Expanded 7-Day Large Touch Picker (Every Day Button >= 44x44 CSS px) */}
      <AnimatePresence initial={false}>
        {expanded && (
          <m.div
            key="heatmap-picker"
            data-heatmap-week-picker={role}
            initial={reduce ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { height: 0, opacity: 0, transition: { duration: 0.15, ease: EASINGS.exit } }}
            transition={reduce ? { duration: 0 } : { duration: 0.2, ease: EASINGS.out }}
            className="-mx-1.5 mt-1 overflow-hidden rounded-[18px] bg-surface-muted/70"
          >
            <div className="px-1.5 pt-1.5 pb-3">
              <div className="mb-1 flex items-center justify-between gap-1">
                <button
                  type="button"
                  data-heatmap-prev-week={role}
                  disabled={activeWeekIdx <= 0}
                  aria-label={locale === 'en' ? 'Previous week' : '上一周'}
                  onClick={() => {
                    setPrevNavSeq((n) => n + 1);
                    stepWeek(-1);
                  }}
                  className="group/wkprev inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <span
                    data-press-inner="true"
                    className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/wkprev:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/wkprev:scale-100"
                  >
                    <ChevronLeftIcon size={17} strokeWidth={2} triggerKey={prevNavSeq} disabled={activeWeekIdx <= 0} />
                  </span>
                </button>

                <span className="text-[12px] font-semibold tabular-nums text-ink-secondary">
                  {formatShortMD(weekStart)} – {formatShortMD(weekEnd)}
                </span>

                <button
                  type="button"
                  data-heatmap-next-week={role}
                  disabled={activeWeekIdx >= weeks - 1}
                  aria-label={locale === 'en' ? 'Next week' : '下一周'}
                  onClick={() => {
                    setNextNavSeq((n) => n + 1);
                    stepWeek(1);
                  }}
                  className="group/wknext inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <span
                    data-press-inner="true"
                    className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/wknext:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/wknext:scale-100"
                  >
                    <ChevronRightIcon size={17} strokeWidth={2} triggerKey={nextNavSeq} disabled={activeWeekIdx >= weeks - 1} />
                  </span>
                </button>
              </div>

              <m.div
                data-heatmap-week-strip={role}
                animate={weekStripControls}
                role="listbox"
                aria-label={
                  locale === 'en'
                    ? `${roleLabel} daily counts`
                    : `${roleLabel}每日次数`
                }
                className="grid grid-cols-7 gap-1"
              >
                {activeWeekCells.map((cell) => {
                  const selected = cell.date === activeDate;
                  const lvl = levelFor(cell.raw);
                  const dayNum = Number(cell.date.split('-')[2]);
                  const wkLabel = locale === 'en'
                    ? WEEK_SHORT_EN[cell.dayOfWeek]
                    : WEEK_SHORT_ZH[cell.dayOfWeek];
                  const ariaLabel = `${cell.date} · ${roleLabel}: ${cell.raw} ${t('stats.unitTimes')}`;

                  return (
                    <button
                      key={cell.date}
                      ref={(node) => {
                        if (node) dayBtnRefs.current.set(cell.date, node);
                        else dayBtnRefs.current.delete(cell.date);
                      }}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      aria-label={ariaLabel}
                      data-heatmap-day={cell.date}
                      disabled={cell.future}
                      onClick={() => selectAndFocusDate(cell.date, false)}
                      onKeyDown={(e) => handleKeyboardNav(e, true)}
                      className={cn(
                        'group/hmday flex min-h-[48px] min-w-[44px] w-full cursor-pointer flex-col items-center justify-center rounded-[12px] text-[12px] tabular-nums transition-[background-color,box-shadow] duration-150',
                        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                        'disabled:cursor-not-allowed disabled:opacity-35',
                        selected
                          ? 'bg-canvas font-bold text-ink ring-2 ring-ink'
                          : 'bg-canvas/70 text-ink-secondary hover:bg-canvas',
                        cell.isToday && !selected && 'ring-[1.5px] ring-inset ring-ink/70',
                      )}
                    >
                      <span
                        data-press-inner="true"
                        className="flex flex-col items-center justify-center gap-0.5 transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/hmday:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/hmday:scale-100"
                      >
                        <span className="text-[10px] leading-none text-ink-muted">{wkLabel}</span>
                        <span className="text-[13px] leading-tight font-semibold text-ink">{dayNum}</span>
                        <span
                          aria-hidden="true"
                          className="h-[5px] w-[14px] rounded-full"
                          style={{
                            backgroundColor: cell.future
                              ? 'var(--hm-future)'
                              : levelVars[lvl],
                          }}
                        />
                      </span>
                    </button>
                  );
                })}
              </m.div>
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}
