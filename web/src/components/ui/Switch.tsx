import React from 'react';
import { m } from 'motion/react';
import { cn } from '@/lib/format';
import { SPRINGS } from '@/lib/motion';

export interface SwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label?: React.ReactNode;
  description?: React.ReactNode;
  tone?: 'brand' | 'cook' | 'prep' | 'clean' | 'action';
  ariaLabel?: string;
  className?: string;
}

const CHECKED_BG: Record<NonNullable<SwitchProps['tone']>, string> = {
  brand: 'bg-brand-strong',
  cook: 'bg-[var(--tone-success-solid)]',
  prep: 'bg-[var(--role-prep-solid)]',
  clean: 'bg-[var(--tone-info-solid)]',
  action: 'bg-action',
};

export function Switch({
  checked,
  onChange,
  disabled = false,
  label,
  description,
  tone = 'brand',
  ariaLabel,
  className,
}: SwitchProps) {
  const control = (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={cn(
        'relative inline-flex min-h-[44px] min-w-[48px] shrink-0 cursor-pointer items-center justify-center rounded-full',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
        'disabled:opacity-45 disabled:cursor-not-allowed',
      )}
    >
      <span
        className={cn(
          'relative inline-flex h-7 w-12 items-center rounded-full p-1 transition-[background-color] duration-150 ease-[var(--ease-out)]',
          checked ? CHECKED_BG[tone] : 'bg-hairline-strong',
        )}
      >
        <m.span
          animate={{ x: checked ? 20 : 0 }}
          transition={SPRINGS.snappy}
          className="pointer-events-none block size-5 rounded-full bg-white shadow-sm"
        />
      </span>
    </button>
  );

  if (!label && !description) {
    return (
      <span className={cn('inline-flex items-center', className)}>
        {control}
      </span>
    );
  }

  return (
    <div
      className={cn(
        'flex min-h-[44px] items-center justify-between gap-3',
        disabled && 'opacity-55',
        className,
      )}
    >
      <div
        onClick={() => !disabled && onChange(!checked)}
        className="min-w-0 flex-1 cursor-pointer select-none"
      >
        {label && <div className="text-sm font-semibold text-ink">{label}</div>}
        {description && (
          <div className="mt-0.5 text-xs leading-4 text-ink-muted">{description}</div>
        )}
      </div>
      {control}
    </div>
  );
}
