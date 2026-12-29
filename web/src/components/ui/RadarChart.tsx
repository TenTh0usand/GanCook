import React, { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '@/lib/format';
import {
  morphPoints,
  subscribeReducedMotion,
  useLiveReducedMotion,
} from '@/lib/motion';
import { FLAVOR_DIMS } from '@/lib/roles';
import type { FlavorDimKey } from '@/lib/types';
import { useT } from '@/i18n';

export interface RadarChartProps {
  /** Active dimension scores in x10 units (10..50) */
  values: Partial<Record<FlavorDimKey, number>> | null;
  /** Optional family average dashed overlay in x10 units (10..50) */
  compareValues?: Partial<Record<FlavorDimKey, number>> | null;
  size?: number;
  className?: string;
}

const CX = 110;
const CY = 104;
const MAX_R = 68;
const GRID_LEVELS = [1, 3, 5] as const;

function dimPoint(index: number, scoreX10: number): [number, number] {
  const angle = -Math.PI / 2 + (index * Math.PI * 2) / 6;
  const ratio = Math.max(0.08, Math.min(1, scoreX10 / 50));
  const r = MAX_R * ratio;
  return [CX + Math.cos(angle) * r, CY + Math.sin(angle) * r];
}

function ringPoints(level: number): string {
  const ratio = level / 5;
  const r = MAX_R * ratio;
  return FLAVOR_DIMS.map((_, i) => {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / 6;
    return `${(CX + Math.cos(angle) * r).toFixed(1)},${(CY + Math.sin(angle) * r).toFixed(1)}`;
  }).join(' ');
}

function buildVertices(
  map: Partial<Record<FlavorDimKey, number>> | null | undefined,
): Array<[number, number]> {
  return FLAVOR_DIMS.map((d, i) => {
    const raw = map?.[d.key];
    return dimPoint(i, typeof raw === 'number' && raw > 0 ? raw : 0);
  });
}

function hasAnyValue(map: Partial<Record<FlavorDimKey, number>> | null | undefined): boolean {
  if (!map) return false;
  return FLAVOR_DIMS.some((d) => typeof map[d.key] === 'number' && (map[d.key] ?? 0) > 0);
}

/**
 * Pure SVG 6-axis flavor radar with family-average dashed overlay
 * and Calends-style morphPoints smooth polygon transitions (240ms ease-out).
 */
export function RadarChart({
  values,
  compareValues,
  size = 210,
  className,
}: RadarChartProps) {
  const t = useT();
  const reduce = useLiveReducedMotion();
  const targetPts = useMemo(() => buildVertices(values), [values]);
  const comparePts = useMemo(
    () => (hasAnyValue(compareValues) ? buildVertices(compareValues) : null),
    [compareValues],
  );
  const showActive = hasAnyValue(values);

  // Live rendered vertex coordinates (updated every rAF tick so rapid consecutive edits
  // continue seamlessly from the current in-flight polygon rather than jumping back)
  const currentPtsRef = useRef<Array<[number, number]>>(targetPts);
  const [renderedPoints, setRenderedPoints] = useState<string>(() =>
    morphPoints(targetPts, targetPts, 1),
  );

  useEffect(() => {
    const from = currentPtsRef.current.map(
      ([x, y]) => [x, y] as [number, number],
    );
    const to = targetPts;

    if (reduce) {
      currentPtsRef.current = to;
      setRenderedPoints(morphPoints(to, to, 1));
      return;
    }

    let rafId = 0;
    let cancelled = false;
    const start = performance.now();
    const duration = 240;

    const snapToTarget = () => {
      if (cancelled) return;
      cancelled = true;
      cancelAnimationFrame(rafId);
      currentPtsRef.current = to;
      setRenderedPoints(morphPoints(to, to, 1));
    };

    const unsubscribe = subscribeReducedMotion((isReduced) => {
      if (isReduced) snapToTarget();
    });

    const tick = (now: number) => {
      if (cancelled) return;
      const linear = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - linear, 3);
      const nextPts: Array<[number, number]> = from.map(([fx, fy], idx) => {
        const [tx, ty] = to[idx] ?? [fx, fy];
        return [fx + (tx - fx) * eased, fy + (ty - fy) * eased];
      });
      currentPtsRef.current = nextPts;
      setRenderedPoints(
        nextPts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' '),
      );
      if (linear < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        currentPtsRef.current = to;
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      unsubscribe();
    };
  }, [targetPts, reduce]);

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 220 208"
      role="img"
      aria-label={t('score.sci')}
      className={cn('mx-auto block select-none overflow-visible', className)}
    >
      {/* Concentric hex rings */}
      {GRID_LEVELS.map((lvl) => (
        <polygon
          key={lvl}
          points={ringPoints(lvl)}
          fill="none"
          stroke="var(--border-hairline)"
          strokeWidth={lvl === 5 ? 1.2 : 1}
        />
      ))}

      {/* Axis spokes */}
      {FLAVOR_DIMS.map((d, i) => {
        const [x, y] = dimPoint(i, 50);
        return (
          <line
            key={d.key}
            x1={CX}
            y1={CY}
            x2={x}
            y2={y}
            stroke="var(--border-hairline-soft)"
            strokeWidth="1"
          />
        );
      })}

      {/* Family average dashed overlay */}
      {comparePts && (
        <polygon
          points={morphPoints(comparePts, comparePts, 1)}
          fill="color-mix(in srgb, var(--ink-muted) 10%, transparent)"
          stroke="var(--ink-muted)"
          strokeWidth="1.5"
          strokeDasharray="4 3"
          strokeLinejoin="round"
        />
      )}

      {/* Active rating polygon */}
      {showActive && (
        <>
          <polygon
            points={renderedPoints}
            fill="color-mix(in srgb, var(--brand-solid) 24%, transparent)"
            stroke="var(--brand-text)"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          {targetPts.map(([x, y], i) => {
            const val = values?.[FLAVOR_DIMS[i].key];
            if (!val) return null;
            return (
              <circle
                key={FLAVOR_DIMS[i].key}
                cx={x}
                cy={y}
                r="3"
                fill="var(--brand-solid)"
                stroke="var(--bg-surface)"
                strokeWidth="1.5"
              />
            );
          })}
        </>
      )}

      {/* Axis labels */}
      {FLAVOR_DIMS.map((d, i) => {
        const angle = -Math.PI / 2 + (i * Math.PI * 2) / 6;
        const lr = MAX_R + 18;
        const lx = CX + Math.cos(angle) * lr;
        const ly = CY + Math.sin(angle) * lr;
        const anchor =
          Math.abs(Math.cos(angle)) < 0.2
            ? 'middle'
            : Math.cos(angle) > 0
              ? 'start'
              : 'end';
        const val = values?.[d.key];
        return (
          <text
            key={d.key}
            x={lx}
            y={ly}
            textAnchor={anchor}
            dominantBaseline="central"
            className="fill-ink-secondary text-[11px] font-medium"
          >
            {t(d.labelKey)}
            {typeof val === 'number' && val > 0 ? ` ${(val / 10).toFixed(1)}` : ''}
          </text>
        );
      })}
    </svg>
  );
}
