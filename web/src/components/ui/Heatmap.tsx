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
  totalCount?: number;
  className?: string;
}

const MIX_STOPS = [0, 30, 55, 78, 100] as const;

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

/**
 * Full-width 18-week contribution heatmap (shots/02.png right):
 * 18 equal columns x 7 rows, aspect-square cells, role color encodes ONLY role & intensity.
 */
export function Heatmap({
  role,
  today,
  weeks = 18,
  days,
  totalCount,
  className,
}: HeatmapProps) {
  const t = useT();
  const meta = ROLE_META[role];
  const solidVar = ROLE_SOLID_VAR[role];
  const [activeCell, setActiveCell] = useState<{
    date: string;
    raw: number;
  } | null>(null);

  const grid = useMemo(() => {
    const [y, m, d] = today.split('-').map(Number);
    const todayDate = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
    const dow = todayDate.getUTCDay();
    const totalDays = (weeks - 1) * 7 + dow + 1;
    const startYMD = shiftDateYMD(today, -(totalDays - 1));

    const cells: Array<{ date: string; raw: number; future: boolean; key: string }> = [];
    for (let w = 0; w < weeks; w++) {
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
        cells.push({ date, raw, future, key: `${w}-${r}` });
      }
    }
    return cells;
  }, [today, weeks, days, role]);

  const roleLabel = t(meta.labelKey);

  return (
    <div className={cn('mt-[19px]', className)}>
      <div className="flex items-center gap-[6px] text-[14px] font-semibold text-ink">
        <i
          aria-hidden="true"
          className="inline-block size-[7px] rounded-full"
          style={{ backgroundColor: solidVar }}
        />
        <span>{roleLabel}</span>
        <span className="ml-auto text-[13px] font-normal text-ink-muted">
          {activeCell
            ? `${activeCell.date} · ${activeCell.raw} ${t('stats.unitTimes')}`
            : totalCount !== undefined
              ? `${totalCount} ${t('stats.unitTimes')}`
              : ''}
        </span>
      </div>

      <div
        className="mt-[10px] grid grid-flow-col gap-[3.6px]"
        style={{
          gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))`,
          gridTemplateRows: 'repeat(7, minmax(0, 1fr))',
        }}
        onMouseLeave={() => setActiveCell(null)}
      >
        {grid.map((cell) => {
          if (cell.future) {
            return (
              <span
                key={cell.key}
                className="aspect-square rounded-[3.5px] bg-surface-muted opacity-45"
                aria-hidden="true"
              />
            );
          }
          const lvl = levelFor(cell.raw);
          const pct = MIX_STOPS[lvl];
          const bg =
            lvl === 0
              ? 'var(--bg-surface-muted)'
              : `color-mix(in srgb, ${solidVar} ${pct}%, var(--bg-surface-muted))`;
          const title = `${cell.date} · ${roleLabel}: ${cell.raw}`;

          return (
            <button
              key={cell.key}
              type="button"
              title={title}
              aria-label={title}
              onMouseEnter={() => setActiveCell(cell)}
              onFocus={() => setActiveCell(cell)}
              onClick={() => setActiveCell(cell)}
              style={{ backgroundColor: bg }}
              className={cn(
                'aspect-square w-full cursor-pointer rounded-[3.5px] p-0 transition-transform duration-100',
                activeCell?.date === cell.date && 'ring-1 ring-ink/50 scale-110',
              )}
            />
          );
        })}
      </div>
    </div>
  );
}
