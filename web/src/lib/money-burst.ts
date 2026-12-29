import { prefersReducedMotion, subscribeReducedMotion } from './motion';

const SPEND_GLYPHS = ['💸', '💵', '💰', '🪙'] as const;

/**
 * Signature GanCook celebratory Web Animations API particle physics engine.
 * - 'spend' ("出去吃 · 撒钱"): 30 ballistic money particles erupting from the button's exact center
 *   with gravity arc and spin.
 * - 'save' ("在家做 · 省钱了"): 10 golden coins + 4 warm sparkles radially converging into the icon
 *   plus a floating "省钱了 👛" badge and golden halo pulse.
 * Gracefully degrades under prefers-reduced-motion.
 */
export function fireMoneyBurst(
  anchor: HTMLElement | null,
  mode: 'spend' | 'save',
  savedLabel = '省钱了 👛',
): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = anchor?.getBoundingClientRect();
  const cx = rect ? rect.left + rect.width / 2 : vw / 2;
  const cy = rect ? rect.top + rect.height / 2 : vh * 0.35;

  const reduced = prefersReducedMotion();

  const overlay = document.createElement('div');
  overlay.setAttribute('aria-hidden', 'true');
  overlay.style.cssText =
    'position:fixed;inset:0;z-index:70;pointer-events:none;overflow:hidden;contain:strict;';
  document.body.appendChild(overlay);

  const anims: Animation[] = [];

  if (reduced) {
    if (mode === 'save') {
      const pill = createSavedPill(cx, cy, savedLabel);
      overlay.appendChild(pill);
      const a = pill.animate(
        [
          { opacity: 0, transform: 'translate(-50%, -50%)' },
          { opacity: 1, transform: 'translate(-50%, -50%)', offset: 0.15 },
          { opacity: 1, transform: 'translate(-50%, -50%)', offset: 0.8 },
          { opacity: 0, transform: 'translate(-50%, -50%)' },
        ],
        { duration: 1000, easing: 'ease-out', fill: 'forwards' },
      );
      anims.push(a);
    }
    cleanupAfter(overlay, anims, 1300);
    return;
  }

  if (mode === 'spend') {
    const count = 30;
    const reach = Math.max(vw, vh) * 0.56;
    const fall = vh * 0.55;

    for (let i = 0; i < count; i++) {
      const node = document.createElement('span');
      node.textContent = SPEND_GLYPHS[i % SPEND_GLYPHS.length];
      const fontSize = 18 + Math.floor(Math.random() * 14);
      node.style.cssText = `position:fixed;left:${cx}px;top:${cy}px;font-size:${fontSize}px;line-height:1;user-select:none;will-change:transform,opacity;`;
      overlay.appendChild(node);

      // 65% upward fan (-pi .. 0), 35% lower fan
      const upward = i < Math.floor(count * 0.65);
      const angle = upward
        ? -Math.PI * (0.08 + Math.random() * 0.84)
        : Math.PI * (0.05 + Math.random() * 0.9);
      const dist = reach * (0.32 + Math.random() * 0.68);
      const dx = Math.cos(angle) * dist;
      const apexY = Math.sin(angle) * dist * (upward ? 0.92 : 0.45);
      const endX = dx * 1.18;
      const endY = apexY + fall * (0.75 + Math.random() * 0.45);
      const spin = (Math.random() > 0.5 ? 1 : -1) * (240 + Math.random() * 300);
      const duration = 1250 + Math.random() * 350;
      const delay = Math.random() * 120;

      const anim = node.animate(
        [
          {
            transform: 'translate(-50%, -50%) translate3d(0, 0, 0) scale(0.45) rotate(0deg)',
            opacity: 0,
          },
          {
            transform: `translate(-50%, -50%) translate3d(${(dx * 0.35).toFixed(1)}px, ${(apexY * 0.55).toFixed(1)}px, 0) scale(1.12) rotate(${(spin * 0.25).toFixed(0)}deg)`,
            opacity: 1,
            offset: 0.14,
          },
          {
            transform: `translate(-50%, -50%) translate3d(${dx.toFixed(1)}px, ${apexY.toFixed(1)}px, 0) scale(1) rotate(${(spin * 0.52).toFixed(0)}deg)`,
            opacity: 1,
            offset: 0.42,
          },
          {
            transform: `translate(-50%, -50%) translate3d(${endX.toFixed(1)}px, ${endY.toFixed(1)}px, 0) scale(0.75) rotate(${spin.toFixed(0)}deg)`,
            opacity: 0,
          },
        ],
        {
          duration,
          delay,
          easing: 'cubic-bezier(0.22, 0.68, 0.32, 1)',
          fill: 'forwards',
        },
      );
      anims.push(anim);
    }

    cleanupAfter(overlay, anims, 2500);
    return;
  }

  // mode === 'save': 10 golden coins + 4 sparkles converging radially + halo + floating pill
  const coinCount = 10;
  const sparkleCount = 4;
  const totalRing = coinCount + sparkleCount;

  for (let i = 0; i < totalRing; i++) {
    const isSparkle = i >= coinCount;
    const node = document.createElement('span');
    node.textContent = isSparkle ? '✦' : '🪙';
    const fontSize = isSparkle ? 16 + (i % 2) * 4 : 18 + (i % 3) * 3;
    node.style.cssText = `position:fixed;left:${cx}px;top:${cy}px;font-size:${fontSize}px;line-height:1;user-select:none;will-change:transform,opacity;${isSparkle ? 'color:#f5b700;text-shadow:0 0 8px rgba(255,210,48,0.65);' : ''}`;
    overlay.appendChild(node);

    const theta = (Math.PI * 2 * i) / totalRing + (Math.random() - 0.5) * 0.28;
    const radius = 110 + Math.random() * 55;
    const startX = Math.cos(theta) * radius;
    const startY = Math.sin(theta) * radius;
    const duration = 520 + Math.random() * 160;
    const delay = i * 22;

    const anim = node.animate(
      [
        {
          transform: `translate(-50%, -50%) translate3d(${startX.toFixed(1)}px, ${startY.toFixed(1)}px, 0) scale(0.6) rotate(0deg)`,
          opacity: 0,
        },
        {
          transform: `translate(-50%, -50%) translate3d(${(startX * 0.86).toFixed(1)}px, ${(startY * 0.86).toFixed(1)}px, 0) scale(1.08) rotate(25deg)`,
          opacity: 1,
          offset: 0.22,
        },
        {
          transform: 'translate(-50%, -50%) translate3d(0, 0, 0) scale(0.35) rotate(180deg)',
          opacity: 0,
        },
      ],
      {
        duration,
        delay,
        easing: 'cubic-bezier(0.55, 0, 0.75, 0.4)',
        fill: 'forwards',
      },
    );
    anims.push(anim);
  }

  // Magpie Golden Halo ring pulse on convergence
  const halo = document.createElement('span');
  halo.style.cssText = `position:fixed;left:${cx}px;top:${cy}px;width:48px;height:48px;border-radius:9999px;border:2px solid #ffd230;box-shadow:0 0 0 4px rgba(255,210,48,0.28);will-change:transform,opacity;`;
  overlay.appendChild(halo);
  anims.push(
    halo.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.65)', opacity: 0 },
        { transform: 'translate(-50%, -50%) scale(1.15)', opacity: 0.9, offset: 0.35 },
        { transform: 'translate(-50%, -50%) scale(1.65)', opacity: 0 },
      ],
      { duration: 540, delay: 340, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' },
    ),
  );

  // Floating "省钱了 👛" badge
  const pill = createSavedPill(cx, cy - 28, savedLabel);
  overlay.appendChild(pill);
  anims.push(
    pill.animate(
      [
        { transform: 'translate(-50%, 6px) scale(0.9)', opacity: 0 },
        { transform: 'translate(-50%, -6px) scale(1)', opacity: 1, offset: 0.2 },
        { transform: 'translate(-50%, -14px) scale(1)', opacity: 1, offset: 0.75 },
        { transform: 'translate(-50%, -24px) scale(0.97)', opacity: 0 },
      ],
      { duration: 1120, delay: 360, easing: 'cubic-bezier(0.2, 0, 0, 1)', fill: 'forwards' },
    ),
  );

  cleanupAfter(overlay, anims, 2200);
}

function createSavedPill(x: number, y: number, label: string): HTMLSpanElement {
  const pill = document.createElement('span');
  pill.textContent = label;
  pill.style.cssText = [
    `position:fixed;left:${x}px;top:${y}px;`,
    'padding:5px 12px;border-radius:9999px;font-size:12px;font-weight:600;white-space:nowrap;',
    'background:var(--brand-wash, #fff8e6);color:var(--brand-wash-fg, #9a4706);',
    'border:1px solid var(--brand-wash-border, #fde293);',
    'box-shadow:0 4px 12px rgba(0,0,0,0.10);will-change:transform,opacity;',
  ].join('');
  return pill;
}

function cleanupAfter(overlay: HTMLDivElement, anims: Animation[], maxWaitMs: number): void {
  let removed = false;
  let unsubscribe: (() => void) | null = null;
  const done = () => {
    if (removed) return;
    removed = true;
    unsubscribe?.();
    unsubscribe = null;
    for (const a of anims) {
      try {
        a.cancel();
      } catch {
        // ignore already-finished animations
      }
    }
    overlay.remove();
  };
  const timer = window.setTimeout(done, maxWaitMs);
  unsubscribe = subscribeReducedMotion((isReduced) => {
    if (isReduced) {
      window.clearTimeout(timer);
      done();
    }
  });
  Promise.allSettled(anims.map((a) => a.finished)).finally(() => {
    window.clearTimeout(timer);
    done();
  });
}
