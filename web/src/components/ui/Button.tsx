import React, { forwardRef } from 'react';
import { cn } from '@/lib/format';

export type ButtonVariant =
  | 'primary'
  | 'brand'
  | 'secondary'
  | 'outing'
  | 'ghost'
  | 'danger';

export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
  staticPress?: boolean;
  leadingIcon?: React.ReactNode;
  trailingIcon?: React.ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'rounded-full bg-action text-action-fg font-semibold shadow-[var(--sheen-top)] hover:bg-action-hover',
  brand:
    'rounded-full bg-brand text-brand-fg font-semibold shadow-[var(--sheen-top)] hover:bg-brand-strong',
  secondary:
    'gc-btn-rect rounded-lg border border-hairline bg-gradient-to-b from-[var(--btn-sec-top)] to-[var(--btn-sec-bottom)] text-[var(--btn-sec-fg)] font-medium shadow-[var(--sheen-top)] hover:border-hairline-strong',
  outing:
    'rounded-full bg-role-out-solid text-white font-semibold shadow-[var(--sheen-top)] hover:opacity-92',
  ghost:
    'rounded-full text-ink-secondary font-medium hover:bg-surface-muted hover:text-ink',
  danger:
    'gc-btn-rect rounded-lg border border-[var(--tone-danger-border)] bg-danger-bg text-danger font-semibold hover:bg-danger-solid hover:text-white hover:border-transparent',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[var(--ctl-h-sm)] px-3 text-xs gap-1.5',
  md: 'min-h-[var(--ctl-h-md)] px-4 text-sm gap-2',
  lg: 'min-h-[var(--ctl-h-lg)] px-5 text-[15px] gap-2',
  icon: 'size-10 min-w-10 min-h-10 p-0',
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading = false,
    fullWidth = false,
    staticPress = false,
    leadingIcon,
    trailingIcon,
    disabled,
    type = 'button',
    className,
    children,
    ...rest
  },
  ref,
) {
  const isDisabled = Boolean(disabled || loading);
  // Optical alignment: tighten padding by 2px on the icon side
  const opticalPad =
    size !== 'icon'
      ? cn(
          Boolean(leadingIcon) && !trailingIcon && 'ps-3.5',
          Boolean(trailingIcon) && !leadingIcon && 'pe-3.5',
        )
      : '';

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      className={cn(
        'inline-flex select-none items-center justify-center whitespace-nowrap cursor-pointer',
        'transition-[transform,background-color,border-color,color,box-shadow,opacity] duration-150 ease-[var(--ease-out)]',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
        !staticPress && 'not-disabled:active:scale-[0.96]',
        'disabled:opacity-45 disabled:cursor-not-allowed',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        opticalPad,
        fullWidth && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading ? (
        <span
          aria-hidden="true"
          className="inline-block size-4 rounded-full border-2 border-current border-t-transparent animate-spin"
        />
      ) : (
        leadingIcon
      )}
      {children}
      {!loading && trailingIcon}
    </button>
  );
});
