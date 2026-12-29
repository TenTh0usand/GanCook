import { useSyncExternalStore } from 'react';
import type { AccentTheme, ColorSchemePref } from './types';

/**
 * GanCook V2 Motion Ownership & Timing Contract:
 * - Shared layout indicators (tabs, dock pill, sidebar pill): Motion (`layoutId` / `LayoutGroup`)
 * - Bottom sheets & centered modals: Native `<dialog>` + CSS (`tokens.css`)
 * - Dish-to-cart photo flight: Web Animations API (detached `aria-hidden` clone)
 * - Touch drag-follow: Existing pointer/rAF handler in `DialogSheet`
 * Rule: Any element's `transform` has at most ONE active writer at any time.
 */
export const SPRINGS = {
  /** Tactile micro-swaps: copy->check icon morph, chip selection, switch thumb (280ms, no overshoot) */
  snappy: { type: 'spring', duration: 0.28, bounce: 0 } as const,
  /** Shared layout indicators: bottom dock pill, sidebar pill, segmented tabs (380ms, no overshoot) */
  gentle: { type: 'spring', duration: 0.38, bounce: 0 } as const,
  /** Heavyweight physical surfaces: mobile bottom sheet, side drawer settle (420ms, no overshoot) */
  drawer: { type: 'spring', duration: 0.42, bounce: 0 } as const,
  /** Celebratory ONLY (infrequent one-shot success!): Home<->Outing flip, crown pop */
  bouncy: { type: 'spring', duration: 0.46, bounce: 0.24 } as const,
  /** Optional physics spring for interruptible gesture rebound (never mix with duration/bounce) */
  gesture: { type: 'spring', stiffness: 520, damping: 40, mass: 1 } as const,
} as const;

export const DURATIONS = {
  press: 0.1,
  instant: 0.1,
  fast: 0.15,
  tabEnter: 0.18,
  swap: 0.19,
  backEnter: 0.2,
  sheetThumb: 0.22,
  base: 0.25,
  slow: 0.36,
  sheetClose: 0.32,
  sheetOpen: 0.42,
  fly: 0.54,
} as const;

export const DURATION_MS = {
  press: 100,
  fast: 150,
  tabEnter: 180,
  swap: 190,
  backEnter: 200,
  sheetThumb: 220,
  base: 250,
  dialogOpen: 280,
  dialogClose: 180,
  sheetClose: 320,
  slow: 360,
  sheetOpen: 420,
  fly: 540,
} as const;

export const EASINGS = {
  out: [0.2, 0, 0, 1] as const,
  sheet: [0.22, 1, 0.36, 1] as const,
  exit: [0.4, 0, 1, 1] as const,
} as const;

export const CSS_EASINGS = {
  out: 'cubic-bezier(0.2, 0, 0, 1)',
  sheet: 'cubic-bezier(0.22, 1, 0.36, 1)',
  exit: 'cubic-bezier(0.4, 0, 1, 1)',
  fly: 'cubic-bezier(0.24, 0.04, 0.18, 1)',
} as const;

const COLOR_SCHEME_KEY = 'gancook-color-scheme';
const ACCENT_KEY = 'gancook-accent';

export function getStoredColorScheme(): ColorSchemePref {
  try {
    const v = localStorage.getItem(COLOR_SCHEME_KEY);
    if (v === 'light' || v === 'dark') return v;
  } catch {
    // ignore storage errors
  }
  return 'system';
}

export function getResolvedDark(pref: ColorSchemePref): boolean {
  if (pref === 'dark') return true;
  if (pref === 'light') return false;
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function syncThemeColorMeta(pref: ColorSchemePref): void {
  if (typeof document === 'undefined') return;
  const dark = getResolvedDark(pref);
  const color = dark ? '#141311' : '#fffefa';
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]');
  if (metas.length > 0) {
    metas.forEach((m, idx) => {
      if (pref === 'system') {
        if (idx === 0) {
          m.setAttribute('media', '(prefers-color-scheme: light)');
          m.setAttribute('content', '#fffefa');
        } else {
          m.setAttribute('media', '(prefers-color-scheme: dark)');
          m.setAttribute('content', '#141311');
        }
      } else {
        m.removeAttribute('media');
        m.setAttribute('content', color);
      }
    });
  }
  const sb = document.querySelector<HTMLMetaElement>(
    'meta[name="apple-mobile-web-app-status-bar-style"]',
  );
  if (sb) {
    sb.setAttribute('content', dark ? 'black-translucent' : 'default');
  }
}

/**
 * Anti-smear theme toggle: disables CSS transitions synchronously for 2 animation
 * frames while swapping <meta name="color-scheme"> & dynamic theme-color so all surfaces snap cleanly.
 */
export function applyColorSchemeNoFlash(next: ColorSchemePref): void {
  if (typeof document === 'undefined') return;
  const style = document.createElement('style');
  style.textContent = '*,*::before,*::after{transition:none !important}';
  document.head.appendChild(style);

  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  try {
    if (next === 'system') {
      localStorage.removeItem(COLOR_SCHEME_KEY);
      if (meta) meta.content = 'light dark';
    } else {
      localStorage.setItem(COLOR_SCHEME_KEY, next);
      if (meta) meta.content = next;
    }
  } catch {
    if (meta) meta.content = next === 'system' ? 'light dark' : next;
  }

  syncThemeColorMeta(next);

  void document.body.offsetHeight;
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      style.remove();
    });
  });
}

export function getStoredAccent(): AccentTheme {
  try {
    const raw = localStorage.getItem(ACCENT_KEY);
    if (raw === 'green' || raw === 'sky' || raw === 'amber') return raw;
    if (raw === 'milk') return 'sky';
  } catch {
    // ignore
  }
  return 'amber';
}

export function applyAccentTheme(next: AccentTheme): void {
  if (typeof document === 'undefined') return;
  if (next === 'amber') {
    delete document.documentElement.dataset.accent;
  } else {
    document.documentElement.dataset.accent = next;
  }
  try {
    localStorage.setItem(ACCENT_KEY, next);
  } catch {
    // ignore
  }
}

export function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Live subscription to `prefers-reduced-motion: reduce` changes so React, Motion,
 * WAAPI, rAF, and imperative icon controllers share ONE single real-time preference source.
 */
export function subscribeReducedMotion(
  listener: (reduced: boolean) => void,
): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  const onChange = (e: MediaQueryListEvent) => listener(e.matches);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
}

function subscribeReducedStore(onStoreChange: () => void): () => void {
  return subscribeReducedMotion(() => onStoreChange());
}

/**
 * Live React hook backed by `useSyncExternalStore` + `subscribeReducedMotion()`.
 * Unlike `motion/react`'s mount-snapshot `useReducedMotion()`, this updates immediately
 * on bidirectional runtime media preference flips (`normal <-> reduce`) without reloading.
 */
export function useLiveReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedStore,
    prefersReducedMotion,
    () => false,
  );
}

/**
 * Smooth SVG polygon vertex interpolation (Calends morphPath pattern)
 * for 6-axis flavor radar transitions.
 */
export function morphPoints(
  from: ReadonlyArray<readonly [number, number]>,
  to: ReadonlyArray<readonly [number, number]>,
  progress: number,
): string {
  const t = Math.max(0, Math.min(1, progress));
  const len = Math.min(from.length, to.length);
  const parts: string[] = [];
  for (let i = 0; i < len; i++) {
    const x = from[i][0] + (to[i][0] - from[i][0]) * t;
    const y = from[i][1] + (to[i][1] - from[i][1]) * t;
    parts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return parts.join(' ');
}

export function startViewTransitionSafe(fn: () => void): void {
  if (
    typeof document !== 'undefined' &&
    'startViewTransition' in document &&
    !prefersReducedMotion()
  ) {
    (document as Document & { startViewTransition: (cb: () => void) => unknown }).startViewTransition(fn);
  } else {
    fn();
  }
}
