import React from 'react';
import { m } from 'motion/react';
import {
  CheckIcon,
  ChefHatIcon,
  StoreIcon,
  UtensilsIcon,
  XIcon,
} from '@/components/icons';
import { useT } from '@/i18n';
import { cn } from '@/lib/format';
import { SPRINGS, useLiveReducedMotion } from '@/lib/motion';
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
  renderIcon: (active: boolean) => React.ReactNode;
  activeNodeClass: string;
  activeLabelClass: string;
}

const HOME_STEPS: readonly RailStep[] = [
  {
    key: 'ordering',
    labelKey: 'meal.rail.ordering',
    renderIcon: (active) => <UtensilsIcon size={12} active={active} />,
    activeNodeClass:
      'border-transparent bg-brand-wash text-brand-text ring-4 ring-[color-mix(in_srgb,var(--brand-indicator)_18%,transparent)]',
    activeLabelClass: 'font-semibold text-brand-text',
  },
  {
    key: 'cooking',
    labelKey: 'meal.rail.cooking',
    renderIcon: (active) => <ChefHatIcon size={12} active={active} />,
    activeNodeClass:
      'border-transparent bg-role-prep-bg text-role-prep ring-4 ring-[color-mix(in_srgb,var(--role-prep-solid)_18%,transparent)]',
    activeLabelClass: 'font-semibold text-role-prep',
  },
  {
    key: 'done',
    labelKey: 'meal.rail.done',
    renderIcon: (active) => <CheckIcon size={12} strokeWidth={2.5} active={active} />,
    activeNodeClass:
      'border-transparent bg-role-cook-bg text-role-cook ring-4 ring-[color-mix(in_srgb,var(--role-cook-solid)_18%,transparent)]',
    activeLabelClass: 'font-semibold text-role-cook',
  },
];

const OUT_STEPS: readonly RailStep[] = [
  {
    key: 'planning',
    labelKey: 'meal.rail.planning',
    renderIcon: (active) => <StoreIcon size={12} active={active} />,
    activeNodeClass:
      'border-transparent bg-role-out-bg text-role-out ring-4 ring-[color-mix(in_srgb,var(--role-out-solid)_18%,transparent)]',
    activeLabelClass: 'font-semibold text-role-out',
  },
  {
    key: 'outDone',
    labelKey: 'meal.rail.outDone',
    renderIcon: (active) => <CheckIcon size={12} strokeWidth={2.5} active={active} />,
    activeNodeClass:
      'border-transparent bg-role-cook-bg text-role-cook ring-4 ring-[color-mix(in_srgb,var(--role-cook-solid)_18%,transparent)]',
    activeLabelClass: 'font-semibold text-role-cook',
  },
];

export function MealLifecycleRail({
  kind,
  status,
  caption,
  className,
}: MealLifecycleRailProps) {
  const t = useT();
  const reduce = useLiveReducedMotion();

  if (status === 'cancelled') {
    return (
      <div className={cn('flex items-center gap-2.5 py-2', className)}>
        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-muted text-ink-muted">
          <XIcon size={12} />
        </span>
        <span
          aria-hidden="true"
          className="h-px flex-1 border-t border-dashed border-hairline-strong"
        />
        <span className="text-[12px] font-medium text-ink-muted">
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
    <div className={cn('py-1.5', className)}>
      <div className="relative">
        {/* Crisp 2px Hairline Track */}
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
              isOut ? 'bg-role-out-solid' : 'bg-ink',
            )}
          />
        </div>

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
                        ? 'border-transparent bg-ink text-canvas'
                        : 'border-hairline bg-canvas text-ink-subtle',
                  )}
                >
                  {isDone ? (
                    <CheckIcon size={12} strokeWidth={2.5} active={isDone} />
                  ) : (
                    step.renderIcon(isActive)
                  )}
                </span>
                <span
                  className={cn(
                    'text-[12px] leading-tight',
                    isActive
                      ? step.activeLabelClass
                      : isDone
                        ? 'font-medium text-ink-secondary'
                        : 'text-ink-muted',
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
        <div className="mt-2.5 text-center text-[12px] text-ink-muted">
          {caption}
        </div>
      )}
    </div>
  );
}
