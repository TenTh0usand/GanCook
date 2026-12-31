import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { CheckIcon, XIcon } from '@/components/icons';
import { cn, uid } from '@/lib/format';
import { SPRINGS, useLiveReducedMotion } from '@/lib/motion';

export type ToastTone = 'info' | 'success' | 'error' | 'loading';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: string;
  tone: ToastTone;
  message: string;
  action?: ToastAction;
  durationMs: number;
}

interface ToastContextValue {
  push: (input: {
    id?: string;
    tone?: ToastTone;
    message: string;
    action?: ToastAction;
    durationMs?: number;
  }) => string;
  dismiss: (id: string) => void;
  success: (message: string, action?: ToastAction) => string;
  error: (message: string, action?: ToastAction) => string;
  info: (message: string, action?: ToastAction) => string;
  /**
   * Calends anti-flicker pending helper:
   * Waits 350ms before displaying a loading toast; once shown, holds >= 500ms
   * before morphing in-place (same id) into the final success or error state.
   */
  withPending: <T>(
    task: () => Promise<T>,
    opts: {
      pending: string;
      success?: string | ((result: T) => string);
      error?: string | ((err: unknown) => string);
    },
  ) => Promise<T>;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const pausedRef = useRef(false);
  const reduce = useLiveReducedMotion();

  const clearTimer = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t !== undefined) {
      window.clearTimeout(t);
      timersRef.current.delete(id);
    }
  }, []);

  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearTimer],
  );

  const scheduleDismiss = useCallback(
    (id: string, durationMs: number) => {
      clearTimer(id);
      if (durationMs <= 0) return;
      const timer = window.setTimeout(() => {
        if (pausedRef.current) {
          scheduleDismiss(id, 1200);
          return;
        }
        dismiss(id);
      }, durationMs);
      timersRef.current.set(id, timer);
    },
    [clearTimer, dismiss],
  );

  const push = useCallback<ToastContextValue['push']>(
    ({ id: givenId, tone = 'info', message, action, durationMs }) => {
      const id = givenId ?? uid('toast');
      const dur =
        durationMs ??
        (tone === 'loading' ? 0 : tone === 'error' || action ? 5000 : 3200);

      setToasts((prev) => {
        const exists = prev.some((t) => t.id === id);
        const nextItem: ToastItem = { id, tone, message, action, durationMs: dur };
        if (exists) {
          return prev.map((t) => (t.id === id ? nextItem : t));
        }
        return [...prev.slice(-3), nextItem];
      });
      scheduleDismiss(id, dur);
      return id;
    },
    [scheduleDismiss],
  );

  const success = useCallback(
    (message: string, action?: ToastAction) => push({ tone: 'success', message, action }),
    [push],
  );

  const error = useCallback(
    (message: string, action?: ToastAction) => push({ tone: 'error', message, action }),
    [push],
  );

  const info = useCallback(
    (message: string, action?: ToastAction) => push({ tone: 'info', message, action }),
    [push],
  );

  const withPending = useCallback<ToastContextValue['withPending']>(
    async (task, opts) => {
      const id = uid('pending');
      let shownAt = 0;
      const showTimer = window.setTimeout(() => {
        shownAt = performance.now();
        push({ id, tone: 'loading', message: opts.pending, durationMs: 0 });
      }, 350);

      const waitMinHold = async () => {
        if (shownAt > 0) {
          const elapsed = performance.now() - shownAt;
          if (elapsed < 500) {
            await new Promise((r) => window.setTimeout(r, 500 - elapsed));
          }
        }
      };

      try {
        const result = await task();
        window.clearTimeout(showTimer);
        await waitMinHold();
        const msg =
          typeof opts.success === 'function' ? opts.success(result) : opts.success;
        if (msg) {
          push({ id, tone: 'success', message: msg });
        } else if (shownAt > 0) {
          dismiss(id);
        }
        return result;
      } catch (err) {
        window.clearTimeout(showTimer);
        await waitMinHold();
        const fallback = err instanceof Error ? err.message : 'Error';
        const msg =
          typeof opts.error === 'function' ? opts.error(err) : opts.error ?? fallback;
        push({ id, tone: 'error', message: msg });
        throw err;
      }
    },
    [push, dismiss],
  );

  const value = useMemo(
    () => ({ push, dismiss, success, error, info, withPending }),
    [push, dismiss, success, error, info, withPending],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        role="region"
        aria-label="Notifications"
        aria-live="polite"
        onMouseEnter={() => {
          pausedRef.current = true;
        }}
        onMouseLeave={() => {
          pausedRef.current = false;
        }}
        className="pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4"
        style={{ bottom: 'calc(var(--dock-h) + var(--safe-b) + var(--toast-extra-b, 0px) + 20px)' }}
      >
        <AnimatePresence initial={false}>
          {toasts.map((item) => (
            <m.div
              key={item.id}
              layout
              initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.96 }}
              animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.97 }}
              transition={reduce ? { duration: 0.08 } : SPRINGS.snappy}
              className={cn(
                'pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-full border px-4 py-2.5 text-sm font-medium shadow-[var(--shadow-sheet)] backdrop-blur-md',
                item.tone === 'error'
                  ? 'border-[var(--tone-danger-border)] bg-danger-bg text-danger'
                  : item.tone === 'success'
                    ? 'border-[var(--tone-success-border)] bg-surface-elevated text-ink'
                    : 'border-hairline bg-surface-elevated text-ink',
              )}
            >
              {item.tone === 'loading' && (
                <span
                  aria-hidden="true"
                  className="inline-block size-4 shrink-0 rounded-full border-2 border-brand-text border-t-transparent animate-spin motion-reduce:animate-none"
                />
              )}
              {item.tone === 'success' && (
                <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-success-bg text-success">
                  <CheckIcon size={13} strokeWidth={2.2} triggerKey={item.id} />
                </span>
              )}
              <span className="min-w-0 flex-1 leading-snug">{item.message}</span>
              {item.action && (
                <button
                  type="button"
                  onClick={() => {
                    item.action?.onClick();
                    dismiss(item.id);
                  }}
                  className="shrink-0 cursor-pointer rounded-full bg-action px-2.5 py-1 text-xs font-semibold text-action-fg transition-transform duration-150 active:scale-[0.96]"
                >
                  {item.action.label}
                </button>
              )}
              {item.tone !== 'loading' && (
                <button
                  type="button"
                  onClick={() => dismiss(item.id)}
                  aria-label="Close"
                  className="-me-1 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-surface-muted hover:text-ink"
                >
                  <XIcon size={14} />
                </button>
              )}
            </m.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
}
