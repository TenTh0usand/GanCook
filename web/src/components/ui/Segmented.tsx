import React from 'react';
import { LayoutGroup, m } from 'motion/react';
import { cn } from '@/lib/format';
import { SPRINGS, useLiveReducedMotion } from '@/lib/motion';

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface SegmentedProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: ReadonlyArray<SegmentedOption<T>>;
  layoutId: string;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  pills?: boolean;
  className?: string;
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  layoutId,
  ariaLabel,
  size = 'md',
  fullWidth = true,
  pills = false,
  className,
}: SegmentedProps<T>) {
  const reduce = useLiveReducedMotion();

  return (
    <LayoutGroup id={layoutId}>
      <div
        role="tablist"
        aria-label={ariaLabel}
        className={cn(
          'inline-flex items-center',
          pills ? 'h-11 gap-2' : 'min-h-[44px] rounded-[15px] bg-surface-muted',
          fullWidth && 'w-full',
          className,
        )}
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="tab"
              disabled={opt.disabled}
              aria-selected={active}
              onClick={() => onChange(opt.value)}
              className={cn(
                'relative flex min-h-[44px] cursor-pointer select-none items-center justify-center gap-1.5 px-3',
                pills ? 'h-11 shrink-0 rounded-full' : 'flex-1 rounded-[15px]',
                size === 'sm' ? 'text-[13px]' : 'text-[14px]',
                'font-medium text-ink-muted transition-colors duration-150 ease-[var(--ease-out)]',
                'aria-selected:font-semibold',
                pills ? 'bg-surface-muted bg-clip-padding text-ink aria-selected:text-action-fg border-y-[5px] border-transparent' : 'aria-selected:text-ink',
                'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                'disabled:opacity-45 disabled:cursor-not-allowed',
              )}
            >
              {active && (
                <m.span
                  data-segmented-pill={layoutId}
                  layoutId={layoutId}
                  transition={reduce ? { duration: 0 } : SPRINGS.snappy}
                  className={cn(
                    'absolute',
                    pills
                      ? 'inset-0 rounded-full bg-action'
                      : 'inset-1 rounded-[11px] bg-surface shadow-[var(--shadow-segment)]',
                  )}
                />
              )}
              <span className="relative z-10 inline-flex items-center gap-1.5 truncate">
                {opt.icon}
                {opt.label}
              </span>
            </button>
          );
        })}
      </div>
    </LayoutGroup>
  );
}
