import React from 'react';
import { m, useReducedMotion } from 'motion/react';
import {
  CheckIcon,
  ChefHatIcon,
  StoreIcon,
  UtensilsIcon,
  XIcon,
} from '@/components/icons';
import { useT } from '@/i18n';
import { cn } from '@/lib/format';
import { SPRINGS } from '@/lib/motion';
import type { MealKind, MealStatus } from '@/lib/types';

export interface MealLifecycleRailProps {
  kind: MealKind;
  status: MealStatus;
  caption?: React.ReactNode;
  className?: string;
}

interface RailStep {
  key: string;
  labelKey: string;
  icon: React.ReactNode;
  activeNodeClass: string;
  doneNodeClass: string;
  activeLabelClass: string;
}

const HOME_STEPS: readonly RailStep[] = [
  {
    key: 'ordering',
    labelKey: 'meal.rail.ordering',
    icon: <UtensilsIcon size={12} />,
    activeNodeClass:
      'bg-role-order-bg border-[var(--role-order-border)] text-role-order ring-4 ring-[color-mix(in_srgb,var(--role-order-fg)_18%,transparent)]',
    doneNodeClass:
      'bg-role-order-bg border-[var(--role-order-border)] text-role-order',
    activeLabelClass: 'text-role-order font-semibold',
  },
  {
    key: 'cooking',
    labelKey: 'meal.rail.cooking',
    icon: <ChefHatIcon size={12} />,
    activeNodeClass:
      'bg-role-prep-bg border-[var(--role-prep-border)] text-role-prep ring-4 ring-[color-mix(in_srgb,var(--role-prep-fg)_18%,transparent)]',
    doneNodeClass:
      'bg-role-prep-bg border-[var(--role-prep-border)] text-role-prep',
    activeLabelClass: 'text-role-prep font-semibold',
  },
  {
    key: 'done',
    labelKey: 'meal.rail.done',
    icon: <CheckIcon size={12} strokeWidth={2.4} />,
    activeNodeClass:
      'bg-role-cook-bg border-[var(--role-cook-border)] text-role-cook ring-4 ring-[color-mix(in_srgb,var(--role-cook-fg)_18%,transparent)]',
    doneNodeClass:
      'bg-role-cook-bg border-[var(--role-cook-border)] text-role-cook',
    activeLabelClass: 'text-role-cook font-semibold',
  },
];

const OUT_STEPS: readonly RailStep[] = [
  {
    key: 'planning',
    labelKey: 'meal.rail.planning',
    icon: <StoreIcon size={12} />,
    activeNodeClass:
      'bg-role-out-bg border-[var(--role-out-border)] text-role-out ring-4 ring-[color-mix(in_srgb,var(--role-out-fg)_18%,transparent)]',
    doneNodeClass:
      'bg-role-out-bg border-[var(--role-out-border)] text-role-out',
    activeLabelClass: 'text-role-out font-semibold',
  },
  {
    key: 'outDone',
    labelKey: 'meal.rail.outDone',
    icon: <CheckIcon size={12} strokeWidth={2.4} />,
    activeNodeClass:
      'bg-role-cook-bg border-[var(--role-cook-border)] text-role-cook ring-4 ring-[color-mix(in_srgb,var(--role-cook-fg)_18%,transparent)]',
    doneNodeClass:
      'bg-role-cook-bg border-[var(--role-cook-border)] text-role-cook',
    activeLabelClass: 'text-role-cook font-semibold',
  },
];

export function MealLifecycleRail({
  kind,
  status,
  caption,
  className,
}: MealLifecycleRailProps) {
  const t = useT();
  const reduce = useReducedMotion();

  if (status === 'cancelled') {
    return (
      <div
        className={cn(
          'flex items-center gap-2.5 rounded-xl border border-hairline-soft bg-surface-muted/45 px-3 py-2',
          className,
        )}
      >
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-hairline bg-surface text-ink-muted">
          <XIcon size={12} />
        </span>
        <span
          aria-hidden="true"
          className="h-px flex-1 border-t border-dashed border-hairline-strong"
        />
        <span className="text-xs font-semibold text-ink-muted">
          {t('meal.rail.cancelled')}
        </span>
      </div>
    );
  }

  const isOut = kind === 'out';
  const steps = isOut ? OUT_STEPS : HOME_STEPS;
  const activeIdx = isOut
    ? status === 'done'
      ? 1
      : 0
    : status === 'ordering'
      ? 0
      : status === 'cooking'
        ? 1
        : 2;
  const progress = steps.length > 1 ? activeIdx / (steps.length - 1) : 1;

  return (
    <div
      className={cn(
        'rounded-xl border border-hairline-soft bg-surface-muted/35 px-3.5 py-3',
        className,
      )}
    >
      <div className="relative">
        {/* Track behind nodes */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-3 top-3 h-[2px] -translate-y-1/2 overflow-hidden rounded-full bg-hairline"
        >
          <m.div
            initial={false}
            animate={{ scaleX: progress }}
            transition={reduce ? { duration: 0 } : SPRINGS.gentle}
            style={{ originX: 0 }}
            className={cn(
              'h-full w-full',
              isOut
                ? 'bg-gradient-to-r from-[var(--role-out-solid)] to-[var(--role-cook-fg)]'
                : 'bg-gradient-to-r from-[var(--role-order-fg)] via-[var(--role-prep-fg)] to-[var(--role-cook-fg)]',
            )}
          />
        </div>

        {/* Step nodes */}
        <ol className="relative z-10 flex items-start justify-between gap-2">
          {steps.map((step, idx) => {
            const isDone = idx < activeIdx;
            const isActive = idx === activeIdx;
            const alignClass =
              idx === 0
                ? 'items-start text-left'
                : idx === steps.length - 1
                  ? 'items-end text-right'
                  : 'items-center text-center';

            return (
              <li
                key={step.key}
                aria-current={isActive ? 'step' : undefined}
                className={cn('flex flex-1 flex-col gap-1.5', alignClass)}
              >
                <span
                  className={cn(
                    'inline-flex size-6 items-center justify-center rounded-full border transition-[background-color,border-color,color,box-shadow] duration-200 ease-[var(--ease-out)]',
                    isActive
                      ? step.activeNodeClass
                      : isDone
                        ? step.doneNodeClass
                        : 'border-hairline bg-surface text-ink-subtle',
                  )}
                >
                  {isDone ? <CheckIcon size={12} strokeWidth={2.5} /> : step.icon}
                </span>
                <span
                  className={cn(
                    'text-[11px] leading-tight',
                    isActive
                      ? step.activeLabelClass
                      : isDone
                        ? 'font-medium text-ink-secondary'
                        : 'font-medium text-ink-muted',
                  )}
                >
                  {t(step.labelKey)}
                </span>
              </li>
            );
          })}
        </ol>
      </div>

      {caption && (
        <div className="mt-2 border-t border-hairline-soft/80 pt-2 text-center text-[11px] font-medium text-ink-muted">
          {caption}
        </div>
      )}
    </div>
  );
}
