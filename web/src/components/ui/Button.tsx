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

export interface ButtonStyleOptions {
  variant?: ButtonVariant;
  size?: ButtonSize;
  fullWidth?: boolean;
  staticPress?: boolean;
  hasLeadingIcon?: boolean;
  hasTrailingIcon?: boolean;
  className?: string;
}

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
    'rounded-full bg-action text-action-fg font-semibold shadow-[var(--sheen-top),0_1px_2px_oklch(0_0_0/0.12)] hover:bg-action-hover hover:shadow-[var(--sheen-top),0_4px_12px_-2px_oklch(0_0_0/0.18)]',
  brand:
    'rounded-full bg-brand text-brand-fg font-semibold shadow-[var(--sheen-top),0_1px_2px_oklch(0_0_0/0.10)] hover:bg-brand-strong hover:shadow-[var(--sheen-top),0_6px_16px_-4px_color-mix(in_srgb,var(--brand-solid)_45%,transparent)]',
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

/**
 * Shared className helper so <Link> and <a> elements can render with exact
 * Button styling without invalid nested <Link><Button> interactive markup.
 */
export function buttonClassName({
  variant = 'secondary',
  size = 'md',
  fullWidth = false,
  staticPress = false,
  hasLeadingIcon = false,
  hasTrailingIcon = false,
  className,
}: ButtonStyleOptions = {}): string {
  const opticalPad =
    size !== 'icon'
      ? cn(
          hasLeadingIcon && !hasTrailingIcon && 'ps-3.5',
          hasTrailingIcon && !hasLeadingIcon && 'pe-3.5',
        )
      : '';

  return cn(
    'group/btn inline-flex select-none items-center justify-center whitespace-nowrap cursor-pointer',
    'transition-[transform,background-color,border-color,color,box-shadow,opacity] duration-150 ease-[var(--ease-out)]',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
    !staticPress && 'not-disabled:active:scale-[0.96]',
    'disabled:opacity-45 disabled:cursor-not-allowed',
    VARIANT_CLASSES[variant],
    SIZE_CLASSES[size],
    opticalPad,
    fullWidth && 'w-full',
    className,
  );
}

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

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      className={buttonClassName({
        variant,
        size,
        fullWidth,
        staticPress,
        hasLeadingIcon: Boolean(leadingIcon),
        hasTrailingIcon: Boolean(trailingIcon),
        className,
      })}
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
      {!loading && trailingIcon && (
        <span className="inline-flex shrink-0 transition-transform duration-150 ease-[var(--ease-out)] group-hover/btn:translate-x-0.5 motion-reduce:transform-none">
          {trailingIcon}
        </span>
      )}
    </button>
  );
});
