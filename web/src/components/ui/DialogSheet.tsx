import React, { useCallback, useEffect, useId, useRef } from 'react';
import { XIcon } from '@/components/icons';
import { cn } from '@/lib/format';
import { CSS_EASINGS, prefersReducedMotion, subscribeReducedMotion } from '@/lib/motion';
import { useT } from '@/i18n';

export interface DialogSheetProps {
  open: boolean;
  onClose: () => void;
  /** Optional guard called before backdrop/Escape/drag close; return false to block close */
  onBeforeClose?: () => boolean;
  title?: React.ReactNode;
  description?: React.ReactNode;
  footer?: React.ReactNode;
  size?: 'md' | 'lg';
  dismissible?: boolean;
  showCloseButton?: boolean;
  className?: string;
  children: React.ReactNode;
}

// Ref-counted body scroll lock so stacked sheets never prematurely unlock background scrolling
let activeSheetLocks = 0;
let savedHtmlOverflow = '';
let savedBodyOverflow = '';

function lockBackgroundScroll(): void {
  if (typeof document === 'undefined') return;
  if (activeSheetLocks === 0) {
    savedHtmlOverflow = document.documentElement.style.overflow;
    savedBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }
  activeSheetLocks += 1;
}

function unlockBackgroundScroll(): void {
  if (typeof document === 'undefined' || activeSheetLocks <= 0) return;
  activeSheetLocks -= 1;
  if (activeSheetLocks === 0) {
    document.documentElement.style.overflow = savedHtmlOverflow;
    document.body.style.overflow = savedBodyOverflow;
  }
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'input, textarea, select, button, a, label, [contenteditable="true"], [role="slider"]',
    ),
  );
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  fromHandle: boolean;
  mode: 'pending' | 'dragging' | 'ignored';
  dy: number;
}

const DRAG_SLOP_PX = 8;
const DISMISS_DISTANCE_PX = 96;
const DISMISS_FLICK_MIN_PX = 48;
const DISMISS_FLICK_VELOCITY = 0.55; // px/ms

/**
 * Native <dialog> Bottom Sheet (mobile 32px top radius) / Centered Modal (desktop >=640px).
 * Features:
 * - Mobile drag-to-dismiss from grab handle or top-of-scroll body (ignores mid-scroll, horizontal swipe, text selection)
 * - Short-drag spring-back, single-fire dismiss guard, rapid close->reopen race guard
 * - Ref-counted background scroll lock and trigger focus restoration
 * - visualViewport / soft-keyboard safe-area compliance
 */
export function DialogSheet({
  open,
  onClose,
  onBeforeClose,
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
  const surfaceRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const pointerDownOutsideRef = useRef(false);
  const closingShieldPointersRef = useRef<Set<number>>(new Set());
  const pendingCloseAfterPointerRef = useRef<(() => void) | null>(null);
  const shieldSafetyTimerRef = useRef<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const openRef = useRef(open);
  const openGenRef = useRef(0);
  const hasScrollLockRef = useRef(false);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  const closedOnceRef = useRef(false);
  const reboundTimerRef = useRef<number | null>(null);
  const dismissDragDyRef = useRef(0);
  const dragCloseAnimRef = useRef<Animation | null>(null);

  const titleId = useId();
  const descId = useId();

  const clearDragStyles = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    surface.style.transform = '';
    surface.style.transition = '';
    surface.removeAttribute('data-dragging');
  }, []);

  const requestClose = useCallback(() => {
    if (!dismissible || closedOnceRef.current) return false;
    if (onBeforeClose && onBeforeClose() === false) return false;
    closedOnceRef.current = true;
    onClose();
    return true;
  }, [dismissible, onBeforeClose, onClose]);

  const springBack = useCallback(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    surface.removeAttribute('data-dragging');
    if (prefersReducedMotion()) {
      surface.style.transition = '';
      surface.style.transform = '';
      return;
    }
    surface.style.transition = 'transform 260ms var(--ease-sheet)';
    surface.style.transform = 'translate3d(0, 0, 0)';
    if (reboundTimerRef.current !== null) {
      window.clearTimeout(reboundTimerRef.current);
    }
    reboundTimerRef.current = window.setTimeout(() => {
      reboundTimerRef.current = null;
      if (surfaceRef.current && !dragRef.current) {
        surfaceRef.current.style.transition = '';
        surfaceRef.current.style.transform = '';
      }
    }, 280);
  }, []);

  useEffect(() => {
    openRef.current = open;
    const gen = ++openGenRef.current;
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (reboundTimerRef.current !== null) {
      window.clearTimeout(reboundTimerRef.current);
      reboundTimerRef.current = null;
    }
    if (shieldSafetyTimerRef.current !== null) {
      window.clearTimeout(shieldSafetyTimerRef.current);
      shieldSafetyTimerRef.current = null;
    }

    if (open) {
      closedOnceRef.current = false;
      dragRef.current = null;
      dismissDragDyRef.current = 0;
      dragCloseAnimRef.current?.cancel();
      dragCloseAnimRef.current = null;
      closingShieldPointersRef.current.clear();
      pendingCloseAfterPointerRef.current = null;
      clearDragStyles();
      dialog.removeAttribute('data-closing');
      dialog.removeAttribute('data-drag-closing');

      // Cancel any in-flight close animation so rapid close -> reopen never clips or closes
      if (typeof dialog.getAnimations === 'function') {
        for (const anim of dialog.getAnimations()) {
          anim.cancel();
        }
      }

      if (!hasScrollLockRef.current) {
        if (document.activeElement instanceof HTMLElement && !dialog.contains(document.activeElement)) {
          prevFocusRef.current = document.activeElement;
        }
        lockBackgroundScroll();
        hasScrollLockRef.current = true;
      }

      if (!dialog.open) {
        dialog.showModal();
      }
    } else {
      const finishClose = () => {
        // Race guard: if reopened while closing animation ran, do NOT close or unlock
        if (gen !== openGenRef.current || openRef.current) return;
        pendingCloseAfterPointerRef.current = null;
        closingShieldPointersRef.current.clear();
        dismissDragDyRef.current = 0;
        dragCloseAnimRef.current?.cancel();
        dragCloseAnimRef.current = null;
        if (shieldSafetyTimerRef.current !== null) {
          window.clearTimeout(shieldSafetyTimerRef.current);
          shieldSafetyTimerRef.current = null;
        }
        if (dialog.open) dialog.close();
        dialog.removeAttribute('data-closing');
        dialog.removeAttribute('data-drag-closing');
        clearDragStyles();
        if (hasScrollLockRef.current) {
          unlockBackgroundScroll();
          hasScrollLockRef.current = false;
        }
        const prev = prevFocusRef.current;
        prevFocusRef.current = null;
        if (prev && prev.isConnected) {
          prev.focus({ preventScroll: true });
        }
      };

      const settleCloseWhenPointerClear = () => {
        if (gen !== openGenRef.current || openRef.current) return;
        if (closingShieldPointersRef.current.size > 0) {
          // Keep the top-layer modal shield active until the in-flight pointer sequence finishes
          pendingCloseAfterPointerRef.current = finishClose;
          if (shieldSafetyTimerRef.current !== null) {
            window.clearTimeout(shieldSafetyTimerRef.current);
          }
          shieldSafetyTimerRef.current = window.setTimeout(finishClose, 450);
          return;
        }
        finishClose();
      };

      if (dialog.open) {
        const startDragDy = dismissDragDyRef.current;
        dismissDragDyRef.current = 0;
        const surface = surfaceRef.current;

        if (
          startDragDy > 0 &&
          surface &&
          !prefersReducedMotion() &&
          typeof surface.animate === 'function'
        ) {
          // Continue sliding smoothly from the finger's release position without snapping back to y=0.
          // Single-owner rule: surface owns the slide transform; dialog only fades ::backdrop.
          surface.removeAttribute('data-dragging');
          surface.style.transition = 'none';
          dialog.setAttribute('data-drag-closing', 'true');
          dialog.setAttribute('data-closing', 'true');

          const targetY = Math.max(surface.offsetHeight + 24, window.innerHeight * 0.65);
          const remainRatio = Math.max(0.35, Math.min(1, (targetY - startDragDy) / Math.max(1, targetY)));
          const durMs = Math.round(320 * remainRatio);

          const slideAnim = surface.animate(
            [
              { transform: `translate3d(0, ${startDragDy}px, 0)`, opacity: 1 },
              { transform: `translate3d(0, ${targetY}px, 0)`, opacity: 0.96 },
            ],
            { duration: Math.max(140, durMs), easing: CSS_EASINGS.exit, fill: 'forwards' },
          );
          dragCloseAnimRef.current = slideAnim;

          const dialogAnims =
            typeof dialog.getAnimations === 'function' ? dialog.getAnimations() : [];
          Promise.allSettled([slideAnim.finished, ...dialogAnims.map((a) => a.finished)]).finally(
            settleCloseWhenPointerClear,
          );
        } else {
          clearDragStyles();
          dialog.removeAttribute('data-drag-closing');
          dialog.setAttribute('data-closing', 'true');
          const anims =
            !prefersReducedMotion() && typeof dialog.getAnimations === 'function'
              ? dialog.getAnimations()
              : [];
          if (anims.length > 0) {
            Promise.allSettled(anims.map((a) => a.finished)).finally(settleCloseWhenPointerClear);
          } else {
            settleCloseWhenPointerClear();
          }
        }
      } else {
        finishClose();
      }
    }
  }, [open, clearDragStyles]);

  // Safety cleanup on unmount & live reduced-motion change
  useEffect(() => {
    const unsub = subscribeReducedMotion((reduced) => {
      if (reduced && dragCloseAnimRef.current) {
        dragCloseAnimRef.current.cancel();
        dragCloseAnimRef.current = null;
      }
    });
    return () => {
      unsub();
      dragCloseAnimRef.current?.cancel();
      dragCloseAnimRef.current = null;
      if (reboundTimerRef.current !== null) {
        window.clearTimeout(reboundTimerRef.current);
      }
      if (shieldSafetyTimerRef.current !== null) {
        window.clearTimeout(shieldSafetyTimerRef.current);
      }
      if (hasScrollLockRef.current) {
        unlockBackgroundScroll();
        hasScrollLockRef.current = false;
      }
    };
  }, []);

  const releaseClosingShieldPointer = (pointerId: number) => {
    closingShieldPointersRef.current.delete(pointerId);
    if (
      closingShieldPointersRef.current.size === 0 &&
      pendingCloseAfterPointerRef.current
    ) {
      const flush = pendingCloseAfterPointerRef.current;
      pendingCloseAfterPointerRef.current = null;
      // Defer one tick so any trailing click synthesized from this pointerup is also absorbed
      window.setTimeout(flush, 0);
    }
  };

  const handleCancel = (e: React.SyntheticEvent<HTMLDialogElement>) => {
    e.preventDefault();
    requestClose();
  };

  const handleDialogPointerDownCapture = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    // Absorb the ENTIRE pointer sequence in capture phase during exit animation —
    // blocks both child controls inside the sliding sheet AND bleed-through to underlying page
    if (dialog && dialog.hasAttribute('data-closing')) {
      e.preventDefault();
      e.stopPropagation();
      closingShieldPointersRef.current.add(e.pointerId);
      pointerDownOutsideRef.current = false;
    }
  };

  const handleDialogPointerMoveCapture = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (dialog && dialog.hasAttribute('data-closing')) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const handleDialogPointerUpCapture = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (dialog && dialog.hasAttribute('data-closing')) {
      e.preventDefault();
      e.stopPropagation();
      releaseClosingShieldPointer(e.pointerId);
      pointerDownOutsideRef.current = false;
    }
  };

  const handleDialogPointerCancelCapture = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (dialog && dialog.hasAttribute('data-closing')) {
      e.preventDefault();
      e.stopPropagation();
      releaseClosingShieldPointer(e.pointerId);
      pointerDownOutsideRef.current = false;
    }
  };

  const handleDialogClickCapture = (e: React.MouseEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (dialog && dialog.hasAttribute('data-closing')) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const handleDialogPointerDown = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dismissible || (dialog && dialog.hasAttribute('data-closing'))) {
      pointerDownOutsideRef.current = false;
      return;
    }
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

  const handleDialogPointerUp = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (dialog && dialog.hasAttribute('data-closing')) {
      pointerDownOutsideRef.current = false;
      return;
    }
    if (!dismissible || !pointerDownOutsideRef.current) return;
    pointerDownOutsideRef.current = false;
    if (!dialog || e.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside =
      e.clientX >= rect.left &&
      e.clientX <= rect.right &&
      e.clientY >= rect.top &&
      e.clientY <= rect.bottom;
    if (!inside) {
      requestClose();
    }
  };

  // Mobile sheet drag-to-dismiss handlers on surface
  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dialogRef.current?.hasAttribute('data-closing')) return;
    if (typeof window === 'undefined' || window.innerWidth >= 640) return;
    if (!e.isPrimary) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const sel = window.getSelection();
    if (sel && sel.toString().length > 0) return;

    const targetEl = e.target instanceof Element ? e.target : null;
    const fromHandle = Boolean(targetEl?.closest('[data-sheet-handle="true"]'));

    if (!fromHandle && isInteractiveTarget(e.target)) return;

    const body = bodyRef.current;
    const inBody = Boolean(body && targetEl && body.contains(targetEl));
    if (inBody && body && body.scrollTop > 0) return;

    if (reboundTimerRef.current !== null) {
      window.clearTimeout(reboundTimerRef.current);
      reboundTimerRef.current = null;
    }

    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
      fromHandle,
      mode: 'pending',
      dy: 0,
    };
  };

  const handleSurfacePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || drag.mode === 'ignored') return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;

    if (drag.mode === 'pending') {
      if (Math.hypot(dx, dy) < DRAG_SLOP_PX) return;

      // Reject horizontal swipes, upward scroll, active text selection, or scrolled body
      const sel = window.getSelection();
      if (
        (sel && sel.toString().length > 0) ||
        Math.abs(dx) >= Math.abs(dy) ||
        dy <= 0 ||
        (!drag.fromHandle && bodyRef.current && bodyRef.current.scrollTop > 0)
      ) {
        drag.mode = 'ignored';
        return;
      }

      drag.mode = 'dragging';
      try {
        surfaceRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic pointer events without active capture
      }
      surfaceRef.current?.setAttribute('data-dragging', 'true');
    }

    if (drag.mode === 'dragging') {
      const clampedDy = Math.max(0, dy);
      // Apply gentle rubber-band resistance if sheet is non-dismissible
      const visualDy = dismissible ? clampedDy : Math.min(48, clampedDy * 0.3);
      drag.dy = clampedDy;
      if (surfaceRef.current) {
        surfaceRef.current.style.transition = 'none';
        surfaceRef.current.style.transform = `translate3d(0, ${visualDy}px, 0)`;
      }
    }
  };

  const finishSurfaceDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;

    try {
      if (surfaceRef.current?.hasPointerCapture(e.pointerId)) {
        surfaceRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }

    if (drag.mode !== 'dragging') return;

    if (cancelled) {
      springBack();
      return;
    }

    const elapsed = Math.max(16, Date.now() - drag.startTime);
    const vy = drag.dy / elapsed;
    const shouldDismiss =
      dismissible &&
      (drag.dy >= DISMISS_DISTANCE_PX ||
        (drag.dy >= DISMISS_FLICK_MIN_PX && vy >= DISMISS_FLICK_VELOCITY));

    if (shouldDismiss) {
      dismissDragDyRef.current = drag.dy;
      if (requestClose()) {
        return;
      }
      dismissDragDyRef.current = 0;
    }
    springBack();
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
      onPointerDownCapture={handleDialogPointerDownCapture}
      onPointerMoveCapture={handleDialogPointerMoveCapture}
      onPointerUpCapture={handleDialogPointerUpCapture}
      onPointerCancelCapture={handleDialogPointerCancelCapture}
      onClickCapture={handleDialogClickCapture}
      onPointerDown={handleDialogPointerDown}
      onPointerUp={handleDialogPointerUp}
      className="gc-dialog"
      {...closedByProps}
    >
      <div
        ref={surfaceRef}
        data-sheet-surface="true"
        onPointerDown={handleSurfacePointerDown}
        onPointerMove={handleSurfacePointerMove}
        onPointerUp={(e) => finishSurfaceDrag(e, false)}
        onPointerCancel={(e) => finishSurfaceDrag(e, true)}
        className={cn(
          'flex max-h-[min(90dvh,calc(var(--vvh,100dvh)-16px))] sm:max-h-[84dvh] w-full flex-col overflow-hidden',
          'rounded-t-[32px] border-t border-hairline sm:rounded-[24px] sm:border bg-surface-elevated shadow-[var(--shadow-sheet)]',
          className,
        )}
      >
        {/* Mobile grab handle (touch-friendly 28px bar around 38x5px visual pill) */}
        <div
          data-sheet-handle="true"
          className="flex min-h-[28px] touch-none select-none items-center justify-center pt-2 pb-1 sm:hidden"
          aria-hidden="true"
        >
          <span className="h-[5px] w-[38px] rounded-full bg-ink-subtle/45" />
        </div>

        {(title || showCloseButton) && (
          <div className="flex items-center justify-between gap-3 px-6 pt-2 pb-2 sm:pt-5">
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
                data-sheet-close="true"
                onClick={() => requestClose()}
                aria-label={t('common.close')}
                className="group/close -mr-0.5 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
              >
                <span
                  data-press-inner="true"
                  className="inline-flex size-10 items-center justify-center rounded-full bg-surface-muted transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/close:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/close:scale-100"
                >
                  <XIcon size={18} strokeWidth={2} />
                </span>
              </button>
            )}
          </div>
        )}

        <div
          ref={bodyRef}
          data-sheet-body="true"
          className="flex-1 overflow-y-auto overscroll-contain px-6 py-3"
        >
          {children}
        </div>

        {footer ? (
          <div className="border-t border-hairline-soft bg-surface-elevated px-6 pt-3.5 pb-[calc(var(--safe-b)+22px)] sm:pb-5">
            {footer}
          </div>
        ) : (
          <div className="h-[calc(var(--safe-b)+14px)] shrink-0 sm:hidden" aria-hidden="true" />
        )}
      </div>
    </dialog>
  );
}
