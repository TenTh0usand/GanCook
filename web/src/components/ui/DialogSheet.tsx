import React, { useEffect, useId, useRef } from 'react';
import { XIcon } from '@/components/icons';
import { cn } from '@/lib/format';
import { useT } from '@/i18n';

export interface DialogSheetProps {
  open: boolean;
  onClose: () => void;
  title?: React.ReactNode;
  description?: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'md' | 'lg';
  dismissible?: boolean;
  showCloseButton?: boolean;
  className?: string;
  children: React.ReactNode;
}

/**
 * Native <dialog> responsive Bottom Sheet (mobile) / Centered Modal (desktop >=640px).
 * Follows Modern Web Guidance:
 * - Opened via showModal() (top-layer, inert backdrop, Esc & Android back, focus restoration)
 * - No redundant role="dialog" or aria-modal="true"
 * - overscroll-behavior: contain on dialog:modal and dialog::backdrop (no body overflow lock!)
 * - Light-dismiss backdrop click with pointer-rect fallback for browsers without closedby="any"
 */
export function DialogSheet({
  open,
  onClose,
  title,
  description,
  footer,
  size = 'md',
  dismissible = true,
  showCloseButton = true,
  className,
  children,
}: DialogSheetProps) {
  const t = useT();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pointerDownOutsideRef = useRef(false);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open) {
      dialog.removeAttribute('data-closing');
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.setAttribute('data-closing', 'true');
      const anims = typeof dialog.getAnimations === 'function' ? dialog.getAnimations() : [];
      if (anims.length > 0) {
        Promise.allSettled(anims.map((a) => a.finished)).finally(() => {
          if (dialog.open) dialog.close();
          dialog.removeAttribute('data-closing');
        });
      } else {
        dialog.close();
        dialog.removeAttribute('data-closing');
      }
    }
  }, [open]);

  const handleCancel = (e: React.SyntheticEvent<HTMLDialogElement>) => {
    e.preventDefault();
    if (dismissible) {
      onClose();
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDialogElement>) => {
    if (!dismissible) {
      pointerDownOutsideRef.current = false;
      return;
    }
    const dialog = dialogRef.current;
    if (!dialog || e.target !== dialog) {
      pointerDownOutsideRef.current = false;
      return;
    }
    const rect = dialog.getBoundingClientRect();
    const inside =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;
    pointerDownOutsideRef.current = !inside;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDialogElement>) => {
    if (!dismissible || !pointerDownOutsideRef.current) return;
    pointerDownOutsideRef.current = false;
    const dialog = dialogRef.current;
    if (!dialog || e.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;
    if (!inside) {
      onClose();
    }
  };

  // Set HTML closedby attribute safely without TS version complaints
  const closedByProps = {
    closedby: dismissible ? 'any' : 'none',
  } as Record<string, string>;

  return (
    <dialog
      ref={dialogRef}
      data-size={size}
      aria-labelledby={title ? titleId : undefined}
      aria-describedby={description ? descId : undefined}
      onCancel={handleCancel}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      className="gc-dialog"
      {...closedByProps}
    >
      <div
        className={cn(
          'gc-sheet flex max-h-[90dvh] sm:max-h-[84dvh] w-full flex-col overflow-hidden',
          'rounded-t-[24px] sm:rounded-[20px] border border-transparent bg-surface-elevated shadow-[var(--shadow-sheet)]',
          className,
        )}
      >
        {/* Mobile grab handle */}
        <div className="flex justify-center pt-2.5 pb-1 sm:hidden" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-hairline-strong" />
        </div>

        {(title || showCloseButton) && (
          <div className="flex items-start justify-between gap-3 border-b border-hairline-soft px-5 pt-3 pb-3.5 sm:pt-4">
            <div className="min-w-0 flex-1">
              {title && (
                <h2
                  id={titleId}
                  className="text-[17px] font-semibold leading-6 tracking-[-0.015em] text-ink"
                >
                  {title}
                </h2>
              )}
              {description && (
                <p id={descId} className="mt-0.5 text-xs leading-4 text-ink-muted">
                  {description}
                </p>
              )}
            </div>
            {showCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close')}
                className="relative -me-1 -mt-0.5 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-secondary transition-colors duration-150 hover:bg-surface-muted hover:text-ink after:absolute after:left-1/2 after:top-1/2 after:size-11 after:-translate-x-1/2 after:-translate-y-1/2"
              >
                <XIcon size={18} />
              </button>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4">
          {children}
        </div>

        {footer ? (
          <div className="border-t border-hairline-soft bg-surface-elevated px-5 pt-3 pb-[calc(var(--safe-b)+14px)] sm:pb-4">
            {footer}
          </div>
        ) : (
          <div className="h-[calc(var(--safe-b)+4px)] shrink-0 sm:hidden" aria-hidden="true" />
        )}
      </div>
    </dialog>
  );
}
