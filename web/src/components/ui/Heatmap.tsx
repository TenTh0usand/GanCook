import React, { useMemo, useState } from 'react';
import { cn, shiftDateYMD } from '@/lib/format';
import { ROLE_META } from '@/lib/roles';
import type { RoleKind, StatsDayEntry } from '@/lib/types';
import { useT } from '@/i18n';

export interface HeatmapProps {
  role: RoleKind;
  today: string;
  weeks?: number;
  days: Record<string, StatsDayEntry>;
  className?: string;
}

const OPACITY_STOPS = [0, 0.35, 0.56, 0.78, 1] as const;

function levelFor(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count === 1) return 1;
  if (count === 2) return 2;
  if (count === 3) return 3;
  return 4;
}

/**
 * 18-week 4-role colored contribution heatmap (Panelo + GanCook v1 parity)
 * with hover/tap day tooltip showing actual count (including raw daily counts for prep/clean).
 */
export function Heatmap({
  role,
  today,
  weeks = 18,
  days,
  className,
}: HeatmapProps) {
  const t = useT();
  const meta = ROLE_META[role];
  const [activeCell, setActiveCell] = useState<{
    date: string;
    count: number;
    raw: number;
  } | null>(null);

  const grid = useMemo(() => {
    const [y, m, d] = today.split('-').map(Number);
    const todayDate = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
    const dow = todayDate.getUTCDay(); // 0=Sun..6=Sat
    const totalDays = (weeks - 1) * 7 + dow + 1;
    const startYMD = shiftDateYMD(today, -(totalDays - 1));

    const cols: Array<Array<{ date: string; count: number; raw: number; future: boolean }>> = [];
    for (let w = 0; w < weeks; w++) {
      const col: Array<{ date: string; count: number; raw: number; future: boolean }> = [];
      for (let r = 0; r < 7; r++) {
        const idx = w * 7 + r;
        const date = shiftDateYMD(startYMD, idx);
        const future = idx >= totalDays;
        const entry = days[date];
        let count = 0;
        let raw = 0;
        if (entry && !future) {
          count = entry[role] ?? 0;
          if (role === 'prep') raw = entry.prepRaw ?? count;
          else if (role === 'clean') raw = entry.cleanRaw ?? count;
          else raw = count;
        }
        col.push({ date, count, raw, future });
      }
      cols.push(col);
    }
    return cols;
  }, [today, weeks, days, role]);

  const roleLabel = t(meta.labelKey);

  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className={cn('inline-flex items-center gap-1.5 font-semibold', meta.fgClass)}>
          <span
            className="inline-block size-2 rounded-full"
            style={{ backgroundColor: meta.dotColor }}
            aria-hidden="true"
          />
          {roleLabel}
        </span>
        <span className="h-4 font-mono text-[11px] tabular-nums text-ink-muted">
          {activeCell
            ? `${activeCell.date} · ${activeCell.raw} ${t('stats.unitTimes')}`
            : ''}
        </span>
      </div>

      <div className="gc-scroll-x pb-0.5">
        <div
          className="inline-grid grid-flow-col gap-[3px]"
          style={{ gridTemplateRows: 'repeat(7, 11px)' }}
          onMouseLeave={() => setActiveCell(null)}
        >
          {grid.map((col, ci) =>
            col.map((cell, ri) => {
              if (cell.future) {
                return <span key={`${ci}-${ri}`} className="size-[11px]" aria-hidden="true" />;
              }
              const lvl = levelFor(cell.raw);
              const bg =
                lvl === 0
                  ? 'var(--bg-surface-muted)'
                  : `rgb(var(${meta.rgbVar}) / ${OPACITY_STOPS[lvl]})`;
              const title = `${cell.date} · ${roleLabel}: ${cell.raw}`;

              return (
                <button
                  key={cell.date}
                  type="button"
                  title={title}
                  aria-label={title}
                  onMouseEnter={() => setActiveCell(cell)}
                  onFocus={() => setActiveCell(cell)}
                  onClick={() => setActiveCell(cell)}
                  style={{ backgroundColor: bg }}
                  className={cn(
                    'size-[11px] cursor-pointer rounded-[3px] p-0 transition-transform duration-100',
                    activeCell?.date === cell.date && 'ring-1 ring-ink/50 scale-110',
                  )}
                />
              );
            }),
          )}
        </div>
      </div>
    </div>
  );
}
