import React, { forwardRef } from 'react';
import { cn } from '@/lib/format';
import { useLiveReducedMotion } from '@/lib/motion';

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
    'rounded-full bg-action text-action-fg font-semibold hover:bg-action-hover',
  brand:
    'rounded-full bg-brand text-brand-fg font-semibold hover:bg-brand-strong',
  secondary:
    'rounded-full bg-surface-muted text-ink font-medium hover:bg-surface-hover',
  outing:
    'rounded-full bg-role-out-solid text-white font-semibold hover:opacity-92',
  ghost:
    'rounded-full text-ink-muted font-medium hover:bg-surface-muted hover:text-ink',
  danger:
    'rounded-full bg-danger-bg text-danger font-semibold hover:bg-danger-solid hover:text-white',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'relative min-h-[36px] px-3.5 text-[13px] gap-1.5 after:absolute after:-inset-y-[4px] after:inset-x-0 after:rounded-full',
  md: 'min-h-[44px] px-5 text-[15px] gap-1.5',
  lg: 'min-h-[48px] px-6 text-[16px] gap-2',
  icon: 'relative size-10 min-w-10 min-h-10 p-0 after:absolute after:-inset-[3px] after:rounded-full',
};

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
          hasLeadingIcon && !hasTrailingIcon && 'ps-4',
          hasTrailingIcon && !hasLeadingIcon && 'pe-4',
        )
      : '';

  return cn(
    'group/btn inline-flex select-none items-center justify-center whitespace-nowrap cursor-pointer',
    'transition-[background-color,color,opacity] duration-150 ease-[var(--ease-out)] motion-reduce:transition-none',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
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
  const reduce = useLiveReducedMotion();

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
      <span
        data-press-inner="true"
        className={cn(
          'inline-flex items-center justify-center gap-[inherit]',
          'transition-[transform,scale] duration-100 ease-[var(--ease-out)] motion-reduce:transition-none',
          !staticPress &&
            !isDisabled &&
            !reduce &&
            'group-active/btn:scale-[0.96] motion-reduce:group-active/btn:scale-100',
        )}
      >
        {loading ? (
          <span
            aria-hidden="true"
            className="inline-block size-4 rounded-full border-2 border-current border-t-transparent animate-spin motion-reduce:animate-none"
          />
        ) : (
          leadingIcon
        )}
        {children}
        {!loading && trailingIcon && (
          <span className="inline-flex shrink-0">{trailingIcon}</span>
        )}
      </span>
    </button>
  );
});
