import React from 'react';
import { cn } from '@/lib/format';

export type CardVariant = 'default' | 'tonal' | 'inset' | 'dark';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  interactive?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const VARIANT_CLASSES: Record<CardVariant, string> = {
  default:
    'gc-card rounded-[20px] border border-transparent bg-surface shadow-[var(--shadow-elev-1)]',
  tonal:
    'gc-card rounded-[20px] border border-brand-wash-border bg-brand-wash/75 shadow-[var(--sheen-top)]',
  inset:
    'gc-card overflow-hidden rounded-[18px] border border-transparent bg-surface shadow-[var(--shadow-elev-1)] divide-y divide-hairline',
  dark:
    'gc-hero rounded-[22px] border border-white/10 bg-hero-dark text-[var(--ink-on-dark)] shadow-[var(--shadow-elev-1)]',
};

const PAD_CLASSES: Record<NonNullable<CardProps['padding']>, string> = {
  none: '',
  sm: 'p-3',
  md: 'p-4',
  lg: 'p-5',
};

export function Card({
  variant = 'default',
  interactive = false,
  padding = variant === 'inset' ? 'none' : 'md',
  className,
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={cn(
        'relative',
        VARIANT_CLASSES[variant],
        PAD_CLASSES[padding],
        interactive &&
          'gc-lift transition-[box-shadow,transform,border-color] duration-150 ease-[var(--ease-out)] hover:shadow-[var(--shadow-elev-hover)] active:scale-[0.985]',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardRow({
  className,
  children,
  ...rest
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'flex min-h-[52px] items-center justify-between gap-3 px-4 py-3',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

export function CardRowButton({
  className,
  children,
  type = 'button',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type={type}
      className={cn(
        'flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left',
        'transition-[background-color] duration-100 ease-[var(--ease-out)] hover:bg-surface-hover active:bg-surface-muted',
        'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--border-focus)]',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
