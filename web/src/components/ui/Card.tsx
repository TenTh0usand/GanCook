import React from 'react';
import { cn } from '@/lib/format';

export type CardVariant = 'default' | 'tonal' | 'inset' | 'dark';

export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  variant?: CardVariant;
  interactive?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

const VARIANT_CLASSES: Record<CardVariant, string> = {
  default: 'rounded-[20px] bg-surface-muted/65',
  tonal: 'rounded-[22px] bg-surface-muted',
  inset: 'overflow-hidden border-y border-hairline bg-transparent divide-y divide-hairline',
  dark: 'rounded-[24px] bg-hero-dark text-[var(--ink-on-dark)]',
};

const PAD_CLASSES: Record<NonNullable<CardProps['padding']>, string> = {
  none: '',
  sm: 'p-3.5',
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
          'transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-surface-hover/70 active:scale-[0.985]',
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
        'flex min-h-[54px] items-center justify-between gap-3 py-3',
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
        'flex min-h-[54px] w-full cursor-pointer items-center justify-between gap-3 py-3 text-left',
        'transition-colors duration-100 ease-[var(--ease-out)] active:opacity-70',
        'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--border-focus)]',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
