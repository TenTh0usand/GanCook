import React, { forwardRef } from 'react';
import { cn } from '@/lib/format';

/**
 * IME-safe Enter detection helper (critical for Chinese Pinyin keyboards!).
 */
export function isEnterSubmit(e: React.KeyboardEvent): boolean {
  return e.key === 'Enter' && !e.nativeEvent.isComposing;
}

export interface FieldLabelProps extends React.LabelHTMLAttributes<HTMLLabelElement> {
  hint?: React.ReactNode;
}

export function FieldLabel({ hint, className, children, ...rest }: FieldLabelProps) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-2">
      <label
        className={cn('block text-sm font-semibold text-ink', className)}
        {...rest}
      >
        {children}
      </label>
      {hint && <span className="text-xs text-ink-muted">{hint}</span>}
    </div>
  );
}

export type InputProps = React.InputHTMLAttributes<HTMLInputElement>;

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { className, ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      className={cn(
        'gc-input min-h-[var(--ctl-h-md)] w-full rounded-lg border border-input-border bg-surface px-3.5',
        'text-base sm:text-sm text-ink placeholder:text-ink-subtle shadow-[var(--shadow-inset)]',
        'transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)]',
        'focus-visible:border-[var(--border-focus)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
        'user-invalid:border-danger disabled:opacity-50 disabled:cursor-not-allowed',
        className,
      )}
      {...rest}
    />
  );
});

export type TextareaProps = React.TextareaHTMLAttributes<HTMLTextAreaElement>;

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { className, rows = 3, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      className={cn(
        'gc-input w-full rounded-lg border border-input-border bg-surface px-3.5 py-2.5',
        'text-base sm:text-sm leading-relaxed text-ink placeholder:text-ink-subtle shadow-[var(--shadow-inset)]',
        'transition-[border-color,box-shadow] duration-150 ease-[var(--ease-out)]',
        'focus-visible:border-[var(--border-focus)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
        'user-invalid:border-danger disabled:opacity-50 disabled:cursor-not-allowed resize-y',
        className,
      )}
      {...rest}
    />
  );
});
