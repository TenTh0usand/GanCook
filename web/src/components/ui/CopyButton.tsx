import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { CheckIcon, CopyIcon } from '@/components/icons';
import { cn } from '@/lib/format';
import { SPRINGS, useLiveReducedMotion } from '@/lib/motion';
import { useT } from '@/i18n';

export interface CopyButtonProps {
  text: string;
  label?: string;
  copiedLabel?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through to execCommand fallback for plain HTTP LAN
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Copy-to-checkmark spring morph (grid-area 1/1 stack,
 * scale 0.25->1, blur 4px->0 gated by useLiveReducedMotion()).
 */
export function CopyButton({
  text,
  label,
  copiedLabel,
  size = 'sm',
  className,
}: CopyButtonProps) {
  const t = useT();
  const reduce = useLiveReducedMotion();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextSafe(text);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  const hidden = reduce ? { opacity: 0 } : { opacity: 0, scale: 0.25, filter: 'blur(4px)' };
  const shown = reduce ? { opacity: 1 } : { opacity: 1, scale: 1, filter: 'blur(0px)' };

  const textLabel = copied ? copiedLabel ?? t('common.copied') : label;

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={copied ? t('common.copied') : label ?? t('common.copy')}
      className={cn(
        'group/copy inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer select-none items-center justify-center rounded-full',
        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
        className,
      )}
    >
      <span
        data-press-inner="true"
        className={cn(
          'inline-flex items-center justify-center gap-1.5 rounded-full border font-medium transition-[transform,scale,background-color,border-color,color] duration-100 ease-[var(--ease-out)] group-active/copy:scale-[0.96] motion-reduce:transition-none motion-reduce:group-active/copy:scale-100',
          size === 'sm' ? 'h-[34px] px-3 text-[12px]' : 'h-[40px] px-3.5 text-[13px]',
          copied
            ? 'border-[var(--tone-success-border)] bg-success-bg/70 text-success'
            : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
        )}
      >
        <span className="grid size-4 place-items-center">
          <AnimatePresence initial={false} mode="popLayout">
            {copied ? (
              <m.span
                key="check"
                initial={hidden}
                animate={shown}
                exit={hidden}
                transition={reduce ? { duration: 0.08 } : SPRINGS.snappy}
                className="[grid-area:1/1] flex items-center justify-center"
              >
                <CheckIcon size={14} strokeWidth={2.3} triggerKey="copied" />
              </m.span>
            ) : (
              <m.span
                key="copy"
                initial={hidden}
                animate={shown}
                exit={hidden}
                transition={reduce ? { duration: 0.08 } : SPRINGS.snappy}
                className="[grid-area:1/1] flex items-center justify-center"
              >
                <CopyIcon size={14} />
              </m.span>
            )}
          </AnimatePresence>
        </span>
        {textLabel && <span className="whitespace-nowrap">{textLabel}</span>}
      </span>
    </button>
  );
}
