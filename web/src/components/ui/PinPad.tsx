import React, { useEffect, useRef } from 'react';
import { m } from 'motion/react';
import { ChevronLeftIcon } from '@/components/icons';
import { cn } from '@/lib/format';
import { SPRINGS, useLiveReducedMotion } from '@/lib/motion';

export interface PinPadProps {
  value: string;
  onChange: (value: string) => void;
  onComplete?: (pin: string) => void;
  length?: number;
  disabled?: boolean;
  error?: string | null;
  /** Increment to trigger horizontal shake on wrong PIN */
  shakeKey?: number;
  label?: React.ReactNode;
  className?: string;
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;

/**
 * Tactile 6-digit PIN keypad with spring dot fill, wrong-PIN shake,
 * and seamless desktop keyboard digit/Backspace support.
 */
export function PinPad({
  value,
  onChange,
  onComplete,
  length = 6,
  disabled = false,
  error,
  shakeKey = 0,
  label,
  className,
}: PinPadProps) {
  const reduce = useLiveReducedMotion();
  const completedRef = useRef(false);

  useEffect(() => {
    if (value.length < length) {
      completedRef.current = false;
    } else if (value.length === length && !completedRef.current) {
      completedRef.current = true;
      onComplete?.(value);
    }
  }, [value, length, onComplete]);

  const pushDigit = (d: string) => {
    if (disabled || value.length >= length) return;
    onChange(value + d);
  };

  const popDigit = () => {
    if (disabled || value.length === 0) return;
    onChange(value.slice(0, -1));
  };

  const clearAll = () => {
    if (disabled || value.length === 0) return;
    onChange('');
  };

  // Support physical keyboard input when PIN pad is mounted & active
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (disabled) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        if (value.length < length) onChange(value + e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        if (value.length > 0) onChange(value.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [disabled, value, length, onChange]);

  return (
    <div className={cn('mx-auto flex w-full max-w-[276px] flex-col items-center', className)}>
      {label && (
        <div className="mb-3 text-center text-sm font-medium text-ink-secondary">
          {label}
        </div>
      )}

      {/* 6 Spring Dots */}
      <m.div
        key={shakeKey}
        animate={
          shakeKey > 0 && !reduce
            ? { x: [0, -10, 10, -7, 7, -3, 3, 0] }
            : { x: 0 }
        }
        transition={{ duration: 0.36, ease: [0.2, 0, 0, 1] }}
        aria-label={`${value.length} / ${length}`}
        className="mb-3 flex items-center justify-center gap-3.5"
      >
        {Array.from({ length }).map((_, idx) => {
          const filled = idx < value.length;
          return (
            <span
              key={idx}
              className={cn(
                'flex size-3.5 items-center justify-center rounded-full border transition-colors duration-150',
                error
                  ? 'border-danger bg-danger-bg'
                  : filled
                    ? 'border-ink bg-transparent'
                    : 'border-hairline-strong bg-surface',
              )}
            >
              <m.span
                initial={false}
                animate={
                  filled
                    ? { scale: 1, opacity: 1 }
                    : { scale: 0.2, opacity: 0 }
                }
                transition={SPRINGS.snappy}
                className={cn(
                  'block size-2.5 rounded-full',
                  error ? 'bg-danger' : 'bg-ink',
                )}
              />
            </span>
          );
        })}
      </m.div>

      {/* Error feedback slot */}
      <div className="mb-3 min-h-[20px] text-center text-xs font-medium text-danger">
        {error ?? ''}
      </div>

      {/* 3x4 Tactile Keypad */}
      <div className="grid w-full grid-cols-3 gap-3">
        {DIGITS.map((digit) => (
          <button
            key={digit}
            type="button"
            disabled={disabled}
            onClick={() => pushDigit(digit)}
            className="flex h-14 cursor-pointer select-none items-center justify-center rounded-2xl border border-hairline bg-surface font-mono text-xl font-semibold text-ink shadow-[var(--shadow-elev-1)] transition-[transform,background-color,border-color] duration-150 ease-[var(--ease-out)] hover:border-hairline-strong hover:bg-surface-hover not-disabled:active:scale-[0.94] disabled:opacity-45"
          >
            {digit}
          </button>
        ))}

        <button
          type="button"
          disabled={disabled || value.length === 0}
          onClick={clearAll}
          className="flex h-14 cursor-pointer select-none items-center justify-center rounded-2xl text-xs font-semibold text-ink-muted transition-[transform,background-color,color] duration-150 hover:bg-surface-muted hover:text-ink not-disabled:active:scale-[0.94] disabled:opacity-30"
        >
          C
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={() => pushDigit('0')}
          className="flex h-14 cursor-pointer select-none items-center justify-center rounded-2xl border border-hairline bg-surface font-mono text-xl font-semibold text-ink shadow-[var(--shadow-elev-1)] transition-[transform,background-color,border-color] duration-150 ease-[var(--ease-out)] hover:border-hairline-strong hover:bg-surface-hover not-disabled:active:scale-[0.94] disabled:opacity-45"
        >
          0
        </button>

        <button
          type="button"
          disabled={disabled || value.length === 0}
          onClick={popDigit}
          aria-label="Backspace"
          className="flex h-14 cursor-pointer select-none items-center justify-center rounded-2xl text-ink-secondary transition-[transform,background-color,color] duration-150 hover:bg-surface-muted hover:text-ink not-disabled:active:scale-[0.94] disabled:opacity-30"
        >
          <ChevronLeftIcon size={22} />
        </button>
      </div>
    </div>
  );
}
