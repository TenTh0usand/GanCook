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
 * Native <dialog> Bottom Sheet (mobile 32px top radius) / Centered Modal (desktop >=640px).
 * Matches AGENT-DESIGN.md & shots/04.png + shots/06.png: solid surface, grab handle, dimmed veil.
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
          'flex max-h-[90dvh] sm:max-h-[84dvh] w-full flex-col overflow-hidden',
          'rounded-t-[32px] sm:rounded-[24px] bg-surface-elevated shadow-[var(--shadow-sheet)]',
          className,
        )}
      >
        {/* Mobile grab handle (38px x 5px per design/style.css) */}
        <div className="flex justify-center pt-2 pb-1 sm:hidden" aria-hidden="true">
          <span className="h-[5px] w-[38px] rounded-full bg-hairline-strong" />
        </div>

        {(title || showCloseButton) && (
          <div className="flex items-center justify-between gap-3 px-6 pt-3 pb-2 sm:pt-5">
            <div className="min-w-0 flex-1">
              {title && (
                <h2
                  id={titleId}
                  tabIndex={-1}
                  autoFocus
                  className="text-[21px] font-bold leading-[28px] tracking-[-0.02em] text-ink outline-none"
                >
                  {title}
                </h2>
              )}
              {description && (
                <p id={descId} className="mt-0.5 text-[13px] leading-[19px] text-ink-muted">
                  {description}
                </p>
              )}
            </div>
            {showCloseButton && (
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close')}
                className="relative inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full bg-surface-muted text-ink transition-transform duration-150 active:scale-[0.95] after:absolute after:-inset-[3px] after:rounded-full focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
              >
                <XIcon size={18} strokeWidth={2} />
              </button>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto overscroll-contain px-6 py-3">
          {children}
        </div>

        {footer ? (
          <div className="bg-surface-elevated px-6 pt-3 pb-[calc(var(--safe-b)+22px)] sm:pb-5">
            {footer}
          </div>
        ) : (
          <div className="h-[calc(var(--safe-b)+14px)] shrink-0 sm:hidden" aria-hidden="true" />
        )}
      </div>
    </dialog>
  );
}
