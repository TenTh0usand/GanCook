import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import { CheckIcon, CopyIcon } from '@/components/icons';
import { cn } from '@/lib/format';
import { SPRINGS } from '@/lib/motion';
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
 * Claude Docs copy-to-checkmark spring morph (grid-area 1/1 stack,
 * scale 0.25->1, blur 4px->0 gated by useReducedMotion())
 * plus one-shot .gc-glint shimmer confirmation on copy.
 */
export function CopyButton({
  text,
  label,
  copiedLabel,
  size = 'sm',
  className,
}: CopyButtonProps) {
  const t = useT();
  const reduce = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const [glintActive, setGlintActive] = useState(false);
  const timerRef = useRef<number | null>(null);
  const glintTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (glintTimerRef.current !== null) window.clearTimeout(glintTimerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextSafe(text);
    if (!ok) return;
    setCopied(true);
    setGlintActive(true);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    if (glintTimerRef.current !== null) window.clearTimeout(glintTimerRef.current);
    timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    glintTimerRef.current = window.setTimeout(() => setGlintActive(false), 720);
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
        'inline-flex cursor-pointer select-none items-center justify-center gap-1.5 rounded-lg border border-hairline bg-surface font-medium',
        'transition-[transform,border-color,color,background-color] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
        'hover:border-hairline-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
        size === 'sm' ? 'min-h-[34px] px-2.5 text-xs' : 'min-h-[var(--ctl-h-md)] px-3 text-sm',
        copied ? 'border-[var(--tone-success-border)] text-success' : 'text-ink-secondary hover:text-ink',
        glintActive && 'gc-glint',
        className,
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
              transition={SPRINGS.snappy}
              className="[grid-area:1/1] flex items-center justify-center"
            >
              <CheckIcon size={15} strokeWidth={2.2} />
            </m.span>
          ) : (
            <m.span
              key="copy"
              initial={hidden}
              animate={shown}
              exit={hidden}
              transition={SPRINGS.snappy}
              className="[grid-area:1/1] flex items-center justify-center"
            >
              <CopyIcon size={15} />
            </m.span>
          )}
        </AnimatePresence>
      </span>
      {textLabel && <span>{textLabel}</span>}
    </button>
  );
}
