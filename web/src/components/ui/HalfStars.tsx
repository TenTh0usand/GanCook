import React, { useId, useState } from 'react';
import { cn, formatScoreX10 } from '@/lib/format';

const STAR_PATH =
  'M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z';

function StarGlyph({
  fillRatio,
  size,
  clipId,
}: {
  fillRatio: number;
  size: number;
  clipId: string;
}) {
  const clamped = Math.max(0, Math.min(1, fillRatio));
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <clipPath id={clipId}>
          <rect x="0" y="0" width={24 * clamped} height="24" />
        </clipPath>
      </defs>
      <path
        d={STAR_PATH}
        fill="none"
        stroke="var(--border-hairline-strong)"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      {clamped > 0 && (
        <path
          d={STAR_PATH}
          fill="var(--brand-solid)"
          stroke="var(--brand-text)"
          strokeWidth="1.1"
          strokeLinejoin="round"
          clipPath={`url(#${clipId})`}
        />
      )}
    </svg>
  );
}

export interface HalfStarsDisplayProps {
  /** Score in x10 integer units (10..50) */
  scoreX10: number;
  size?: number;
  showNumber?: boolean;
  className?: string;
}

/**
 * Read-only half-star meter backed by native <meter> for accessibility.
 */
export function HalfStarsDisplay({
  scoreX10,
  size = 15,
  showNumber = true,
  className,
}: HalfStarsDisplayProps) {
  const baseId = useId();
  const score = Math.max(0, Math.min(5, scoreX10 / 10));

  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <meter
        min={0}
        max={5}
        value={score}
        aria-valuetext={`${score.toFixed(1)} / 5`}
        className="sr-only"
      />
      <span className="inline-flex items-center gap-0.5" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((idx) => (
          <StarGlyph
            key={idx}
            fillRatio={score - idx}
            size={size}
            clipId={`${baseId}-${idx}`}
          />
        ))}
      </span>
      {showNumber && (
        <span className="font-mono text-xs font-semibold tabular-nums text-ink">
          {formatScoreX10(scoreX10)}
        </span>
      )}
    </span>
  );
}

export interface HalfStarsPickerProps {
  /** Current score in x10 integer units (10..50), or null if unset */
  value: number | null;
  onChange: (scoreX10: number) => void;
  showNumericInput?: boolean;
  disabled?: boolean;
  size?: number;
  ariaLabel?: string;
  className?: string;
}

/**
 * Interactive half-star picker:
 * - Click left or right half of any star for 0.5 increments (1.0 - 5.0)
 * - Companion decimal inputMode box for 0.1 precision
 * - Meets 44px minimum touch height on coarse pointers
 */
export function HalfStarsPicker({
  value,
  onChange,
  showNumericInput = true,
  disabled = false,
  size = 26,
  ariaLabel = 'Rating',
  className,
}: HalfStarsPickerProps) {
  const baseId = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const score = value != null ? Math.max(0, Math.min(5, value / 10)) : 0;

  const commitText = (raw: string) => {
    setDraft(null);
    const cleaned = raw.trim().replace(',', '.');
    if (!cleaned) return;
    const num = Number(cleaned);
    if (!Number.isFinite(num)) return;
    const clampedX10 = Math.max(10, Math.min(50, Math.round(num * 10)));
    onChange(clampedX10);
  };

  const handleStarClick = (starIdx: number, e: React.MouseEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const isLeftHalf = e.clientX - rect.left < rect.width / 2;
    const nextX10 = Math.max(10, (starIdx + (isLeftHalf ? 0.5 : 1)) * 10);
    onChange(Math.round(nextX10));
  };

  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <div
        role="group"
        aria-label={ariaLabel}
        className="inline-flex min-h-[44px] items-center gap-0.5"
      >
        {[0, 1, 2, 3, 4].map((idx) => (
          <button
            key={idx}
            type="button"
            disabled={disabled}
            onClick={(e) => handleStarClick(idx, e)}
            aria-label={`${idx + 1} / 5`}
            className="inline-flex min-h-[44px] min-w-[36px] cursor-pointer items-center justify-center rounded-md transition-transform duration-150 ease-[var(--ease-out)] not-disabled:active:scale-[0.9] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] disabled:opacity-45"
          >
            <StarGlyph
              fillRatio={score - idx}
              size={size}
              clipId={`${baseId}-p-${idx}`}
            />
          </button>
        ))}
      </div>

      {showNumericInput && (
        <input
          type="text"
          inputMode="decimal"
          disabled={disabled}
          aria-label={ariaLabel}
          placeholder="5.0"
          value={draft !== null ? draft : value != null ? formatScoreX10(value) : ''}
          onFocus={(e) => {
            setDraft(value != null ? formatScoreX10(value) : '');
            e.currentTarget.select();
          }}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => commitText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.currentTarget.blur();
            }
          }}
          className="h-9 w-16 rounded-lg border border-input-border bg-surface px-2 text-center font-mono text-base sm:text-sm font-semibold tabular-nums text-ink shadow-[var(--shadow-inset)] focus-visible:border-[var(--border-focus)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]"
        />
      )}
    </div>
  );
}
