import React from 'react';
import { m, useReducedMotion } from 'motion/react';
import { cn } from '@/lib/format';
import { SPRINGS } from '@/lib/motion';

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
  className,
}: SegmentedProps<T>) {
  const reduce = useReducedMotion();

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center rounded-full bg-surface-muted p-1',
        size === 'sm' ? 'h-[var(--ctl-h-sm)]' : 'h-[var(--ctl-h-md)]',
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
              'relative flex h-full flex-1 cursor-pointer select-none items-center justify-center gap-1.5 rounded-full px-3',
              size === 'sm' ? 'text-xs' : 'text-sm',
              'font-medium text-ink-secondary transition-colors duration-150 ease-[var(--ease-out)]',
              'aria-selected:font-semibold aria-selected:text-ink',
              'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
              'disabled:opacity-45 disabled:cursor-not-allowed',
            )}
          >
            {active && (
              <m.span
                layoutId={layoutId}
                transition={reduce ? { duration: 0 } : SPRINGS.gentle}
                className="absolute inset-0 rounded-full bg-surface shadow-[var(--shadow-elev-1)]"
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
  );
}
