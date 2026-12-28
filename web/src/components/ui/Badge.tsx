import React from 'react';
import { cn } from '@/lib/format';

export type BadgeTone =
  | 'cook'
  | 'prep'
  | 'order'
  | 'clean'
  | 'out'
  | 'brand'
  | 'neutral'
  | 'danger'
  | 'success'
  | 'info';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  size?: 'xs' | 'sm' | 'md';
  shape?: 'pill' | 'tag';
  icon?: React.ReactNode;
}

const TONE_CLASSES: Record<BadgeTone, string> = {
  cook: 'bg-role-cook-bg border-[var(--role-cook-border)] text-role-cook',
  prep: 'bg-role-prep-bg border-[var(--role-prep-border)] text-role-prep',
  order: 'bg-role-order-bg border-[var(--role-order-border)] text-role-order',
  clean: 'bg-role-clean-bg border-[var(--role-clean-border)] text-role-clean',
  out: 'bg-role-out-bg border-[var(--role-out-border)] text-role-out',
  brand: 'bg-brand-wash border-brand-wash-border text-brand-wash-fg',
  neutral: 'bg-surface-muted border-hairline text-ink-secondary',
  danger: 'bg-danger-bg border-[var(--tone-danger-border)] text-danger',
  success: 'bg-success-bg border-[var(--tone-success-border)] text-success',
  info: 'bg-info-bg border-[var(--tone-info-border)] text-info',
};

const SIZE_CLASSES = {
  xs: 'h-5 px-1.5 text-[11px] gap-1',
  sm: 'h-6 px-2.5 text-xs gap-1',
  md: 'h-7 px-3 text-xs gap-1.5',
} as const;

export function Badge({
  tone = 'neutral',
  size = 'sm',
  shape = 'pill',
  icon,
  className,
  children,
  ...rest
}: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center border font-semibold leading-none whitespace-nowrap',
        shape === 'pill' ? 'rounded-full' : 'rounded-md',
        TONE_CLASSES[tone],
        SIZE_CLASSES[size],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </span>
  );
}
