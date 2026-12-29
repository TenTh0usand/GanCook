import React, { useEffect, useRef, useState } from 'react';
import { m } from 'motion/react';
import { cn } from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';

/**
 * Shared entrance + single restrained idle flourish for hand-drawn KitchenArt:
 * - Entrance: 280ms opacity 0->1 + y 4->0 (out curve)
 * - Idle: ONE gentle 1.8s sway (±2deg) or breathe (1->1.012->1) when in viewport,
 *   auto-paused when scrolled offscreen via IntersectionObserver.
 * - Reduced motion: completely static, immediate opacity 1.
 */
function useArtMotion(idleKind: 'sway' | 'breathe' | 'none') {
  const reduce = useLiveReducedMotion();
  const ref = useRef<SVGSVGElement>(null);
  const [inView, setInView] = useState(true);
  const [idlePlayed, setIdlePlayed] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setInView(entry.isIntersecting);
      },
      { threshold: 0.15 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (reduce || idleKind === 'none' || !inView || idlePlayed) return;
    const timer = window.setTimeout(() => setIdlePlayed(true), 320);
    return () => window.clearTimeout(timer);
  }, [idleKind, idlePlayed, inView, reduce]);

  if (reduce) {
    return {
      ref,
      initial: false as const,
      animate: { opacity: 1, y: 0, rotate: 0, scale: 1 },
      transition: { duration: 0 },
    };
  }

  const idleActive = idleKind !== 'none' && inView && idlePlayed;
  return {
    ref,
    initial: { opacity: 0, y: 4 },
    animate: idleActive
      ? idleKind === 'sway'
        ? { opacity: 1, y: 0, rotate: [0, -2, 2, 0] }
        : { opacity: 1, y: 0, scale: [1, 1.012, 1] }
      : { opacity: 1, y: 0, rotate: 0, scale: 1 },
    transition: idleActive
      ? {
          opacity: { duration: 0.28, ease: EASINGS.out },
          y: { duration: 0.28, ease: EASINGS.out },
          rotate: { duration: 1.8, ease: 'easeInOut' as const },
          scale: { duration: 1.8, ease: 'easeInOut' as const },
        }
      : { duration: 0.28, ease: EASINGS.out },
  };
}

/** Minimal GanCook bowl brand mark (transparent rim gap works over photos, gradients & sidebars) */
export function BowlMark({ className, size = 30 }: { className?: string; size?: number }) {
  const art = useArtMotion('none');
  return (
    <m.svg
      ref={art.ref}
      initial={art.initial}
      animate={art.animate}
      transition={art.transition}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <path d="M8.54 15A11.5 11.5 0 0 1 31.46 15Z" fill="#ffa520" />
      <path
        d="M2 17.2H38C37 26.2 30 33 20 33S3 26.2 2 17.2M13 33H27V36H13"
        fill="currentColor"
      />
    </m.svg>
  );
}

/** Editorial large tomato illustration for Desktop featured card (shots/05.png) */
export function HeroTomatoArt({ className }: { className?: string }) {
  const art = useArtMotion('sway');
  return (
    <m.svg
      ref={art.ref}
      initial={art.initial}
      animate={art.animate}
      transition={art.transition}
      aria-hidden="true"
      className={cn('shrink-0 select-none pointer-events-none', className)}
      viewBox="0 0 240 240"
      fill="none"
    >
      <g strokeLinejoin="round" strokeLinecap="round">
        <path
          d="M42 126C44 91 78 69 109 79C123 64 160 57 181 78C219 73 240 102 239 139C238 189 202 232 155 236C129 242 101 228 88 205C55 208 22 168 42 126Z"
          fill="#f66634"
        />
        <path
          d="M118 94Q83 128 92 163T140 233M157 96C192 98 215 161 179 211M165 86Q207 72 222 118"
          stroke="#d74917"
          strokeWidth="2.3"
        />
        <path
          d="M111 175C103 145 113 121 129 111M56 129C56 110 70 96 88 92"
          stroke="#ffc391"
          strokeWidth="6"
        />
        <path
          d="M116 80Q98 61 72 69Q84 54 105 58C99 37 103 24 111 18Q115 41 136 60Q160 37 187 55Q159 57 149 76Q183 71 192 94Q155 82 142 94Q153 108 140 133Q133 106 120 100Q99 119 81 118Q94 93 116 80"
          fill="#465f3a"
        />
        <path d="M137 83Q126 55 148 19" stroke="#465f3a" strokeWidth="8" />
        <path
          d="M136 83L98 109M137 83Q112 57 108 42M137 83L174 87"
          stroke="#a0b284"
          strokeWidth="2.5"
        />
        <g fill="#ffc391">
          <ellipse cx="113" cy="185" rx="1.6" ry="2.5" />
          <ellipse cx="119" cy="178" rx="1.6" ry="2.5" />
          <ellipse cx="119" cy="192" rx="1.6" ry="2.5" />
          <ellipse cx="128" cy="183" rx="1.6" ry="2.5" />
          <ellipse cx="69" cy="135" rx="1.6" ry="2.5" />
          <ellipse cx="56" cy="140" rx="1.6" ry="2.5" />
          <ellipse cx="63" cy="151" rx="1.6" ry="2.5" />
          <ellipse cx="151" cy="139" rx="1.6" ry="2.5" />
          <ellipse cx="153" cy="151" rx="1.6" ry="2.5" />
          <ellipse cx="164" cy="143" rx="1.6" ry="2.5" />
          <ellipse cx="168" cy="154" rx="1.6" ry="2.5" />
        </g>
      </g>
    </m.svg>
  );
}

export function TomatoArt({ className }: { className?: string }) {
  const art = useArtMotion('sway');
  return (
    <m.svg
      ref={art.ref}
      initial={art.initial}
      animate={art.animate}
      transition={art.transition}
      aria-hidden="true"
      className={className}
      viewBox="0 0 90 76"
      stroke="#863b21"
      strokeWidth="2"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path fill="#ff713b" d="M46 19c-21-16-45 14-28 35 19 24 53 17 59-4 5-19-10-34-31-31Z"/>
      <path d="M52 23c15 9 15 32-1 42M41 22c-17 6-18 23-11 31" fill="none" stroke="#be4720"/>
      <path fill="#4f723a" stroke="#2f542d" d="m45 20-10-9 12 5 8-11 2 3-6 9 16-1-13 6 3 9-11-8-12 5Z"/>
      <path d="m23 26-4 6m14-1-3 4" stroke="#ffdeb7" strokeWidth="3"/>
    </m.svg>
  );
}

export function PepperArt({ className }: { className?: string }) {
  const art = useArtMotion('sway');
  return (
    <m.svg
      ref={art.ref}
      initial={art.initial}
      animate={art.animate}
      transition={art.transition}
      aria-hidden="true"
      className={className}
      viewBox="0 0 160 130"
      fill="none"
      stroke="#282d1f"
      strokeWidth="2.4"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <ellipse cx="81" cy="109" rx="51" ry="5" fill="#d6d8a9" stroke="none"/>
      <g transform="rotate(11 80 65)">
      <path d="M36 56C58 16 94 19 103 48c15 47-40 66-75 63-8-1-12-6-3-9 23-6 38-26 11-46Z" fill="#74a147"/>
      <path d="M70 33c17 1 26 16 10 36-4 8-11 12-17 18m11-48c-14 2-16 20-16 24M72 34l-20 3 22-11C77 8 94 8 104 14l-3 5q-20-7-20 11l15 16-16-10-6 14Z" fill="#346440"/>
      <path d="M34 104c18-8 23-12 26-17" stroke="#f6f1c7" strokeWidth="3"/>
      </g>
      <path d="M78 101c13-3 24-21 22-34-4-23 32-21 33-4 6 35-27 47-55 42Z" fill="#e2b02d"/>
      <path d="M112 51c4-9 17-10 20-7l-2 5c-9-3-13 3-14 7l9 5-10-2-5 7-1-8-7 0Z" fill="#487142"/>
      <path d="M121 77q-5 12-14 16" stroke="#fff8cc" strokeWidth="3"/>
      <path d="M32 21v12m-6-6h12m95 66v15m-7-8h13" stroke="#9f7430"/>
    </m.svg>
  );
}

/** Monochrome steaming bowl glyph for dishes without photos (shots/03.png) */
export function SteamBowlIcon({
  size = 24,
  strokeWidth = 1.8,
  className,
}: {
  size?: number;
  strokeWidth?: number;
  className?: string;
}) {
  const reduce = useLiveReducedMotion();
  return (
    <m.svg
      initial={reduce ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={reduce ? { duration: 0 } : { duration: 0.15, ease: EASINGS.out }}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <path d="M2 10h20c-.4 5.4-4.2 9-10 9S2.4 15.4 2 10ZM9 21h6M9 3c-2 2 1.5 2.2 0 4m6-4c-2 2 1.5 2.2 0 4" />
    </m.svg>
  );
}

/** Hand-drawn warm rice bowl illustration for Home no-cover Hero (shots/03.png) */
export function RiceBowlArt({ className }: { className?: string }) {
  const art = useArtMotion('breathe');
  return (
    <m.svg
      ref={art.ref}
      initial={art.initial}
      animate={art.animate}
      transition={art.transition}
      viewBox="0 0 240 210"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      className={cn('shrink-0 select-none pointer-events-none', className)}
    >
      <ellipse cx="123" cy="188" rx="103" ry="9" fill="#dd9b42" opacity="0.22" />
      <circle cx="119" cy="110" r="82" fill="#ffd26b" />
      <g fill="none" stroke="#bb6121" strokeWidth="3.2">
        <path d="M89 62c-16-14 14-18-1-33M106 55c-18-16 20-24 1-43M124 59c-12-11 11-16 2-27" />
      </g>
      <g stroke="#342619" strokeWidth="3.1">
        <path d="M81 175v10q36 9 67 0v-11" fill="#fffdf5" />
        <path
          d="M44 119q-5-20 11-23-1-14 16-15 5-15 21-12 13-10 24 0 10-8 23 0 16-3 20 14 15-1 17 13 16 1 13 23Z"
          fill="#fffef7"
        />
        <path
          d="M70 116c-9-12 1-28 17-26 7-16 33-17 38-3 23-3 31 22 18 29"
          fill="#fff"
        />
        <ellipse cx="108" cy="103" rx="17" ry="15" fill="#ff9713" />
        <path d="M100 100q2-5 8-5" fill="none" stroke="white" />
        <path
          d="m140 98 74-70q5-2 6 3l-78 70m7 4 80-55q6-1 4 5l-82 53"
          fill="#bc5a29"
        />
        <path
          d="M30 114h169c-4 46-39 66-84 66s-81-21-85-66Z"
          fill="#fffdf5"
        />
        <path d="M31 121h167M35 133h159" fill="none" stroke="#225344" />
        <path
          d="M48 139q4 9 11 13m4-12q3 12 10 18m7-17q3 15 8 21m10-21 3 23m14-23v24m17-24-3 22m20-22-6 19m21-20-8 15m24-16-9 11"
          strokeWidth="5"
          stroke="#225344"
        />
        <path
          d="M59 108l4-4m-2-9 3-2m12-12 4-2m49-2 4 1m37 29 4 1"
          strokeWidth="2.1"
        />
      </g>
      <path
        d="M18 76v20M8 86h20m163-72v12m-6-6h12m16 116v18m-9-9h18"
        stroke="#d36525"
        strokeWidth="3.2"
      />
      <g fill="#27644c">
        <path d="M59 180Q20 180 21 153q21 2 38 27M58 180q-27 8-43-2 14-12 43 2M179 182q10-25 30-22-4 15-30 22m6 0q23-12 35 0-13 8-35 0" />
      </g>
    </m.svg>
  );
}

/** Hand-drawn grocery paper bag illustration for Prep empty state (shots/03.png) */
export function GroceryBagArt({ className }: { className?: string }) {
  const art = useArtMotion('breathe');
  return (
    <m.svg
      ref={art.ref}
      initial={art.initial}
      animate={art.animate}
      transition={art.transition}
      viewBox="0 0 240 200"
      strokeWidth="3"
      stroke="#30281b"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
      className={cn('shrink-0 select-none pointer-events-none', className)}
    >
      <ellipse cx="121" cy="181" rx="98" ry="7" fill="#302819" stroke="none" opacity="0.08" />
      <circle cx="120" cy="104" r="84" fill="#fff1d3" stroke="none" />
      <path fill="#fad28a" d="M55 107 75 59l71 22 28-18 14 63Z" />
      <path fill="#fbac43" d="M83 114Q22 20 59 16q13-4 26 28l26 67" />
      <path stroke="#fff5db" strokeWidth="5" d="m51 36 19-9m-13 28 22-11M66 72l20-10" />
      <path
        fill="#58904a"
        d="M142 112q-25-50 2-64-2-25 18-15 22-23 24 6 22 0 7 18 11 19-28 37Z"
      />
      <path
        fill="#b0cf70"
        d="M132 114q-35-22-27-45-15-22 9-22 14-18 24 8 16 9 9 48Z"
      />
      <path d="m126 67 10 35m15-8 26-44m-14 24 15-7" fill="none" />
      <circle fill="#f06332" cx="95" cy="91" r="26" />
      <path
        fill="#34764d"
        d="m87 71-5-9 13 6 10-7-2 10 8 5-15-1-9 5 2-6-10-4Z"
      />
      <path d="m55 91 95 7 42-18-12 93-39 8-78-6Z" fill="#ffd492" />
      <path d="m150 98-9 83 39-8 12-93Z" fill="#e49850" />
      <path d="M77 109c-7 44 53 50 50 2m51 43-15 18 1-44" fill="none" />
      <ellipse
        cx="190"
        cy="168"
        rx="22"
        ry="15"
        fill="#ffbd1a"
        transform="rotate(-22 190 168)"
      />
      <path fill="#376e3d" d="M183 155q-24 3-24-15 18-2 24 15" />
      <path d="M27 85v17m-8-9h16m171-19v12m-6-6h12" stroke="#d56b1f" />
    </m.svg>
  );
}
