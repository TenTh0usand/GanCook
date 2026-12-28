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
  cook: 'bg-role-cook-bg text-role-cook',
  prep: 'bg-role-prep-bg text-role-prep',
  order: 'bg-role-order-bg text-role-order',
  clean: 'bg-role-clean-bg text-role-clean',
  out: 'bg-role-out-bg text-role-out',
  brand: 'bg-brand-wash text-brand-text',
  neutral: 'bg-surface-muted text-ink-muted',
  danger: 'bg-danger-bg text-danger',
  success: 'bg-success-bg text-success',
  info: 'bg-info-bg text-info',
};

const SIZE_CLASSES = {
  xs: 'h-5 px-2 text-[11px] gap-1',
  sm: 'h-6 px-2.5 text-[12px] gap-1',
  md: 'h-7 px-3 text-[13px] gap-1.5',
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
        'inline-flex shrink-0 items-center justify-center font-medium leading-none whitespace-nowrap',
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
