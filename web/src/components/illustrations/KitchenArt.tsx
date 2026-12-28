import React from 'react';
import { cn } from '@/lib/format';

/** Minimal GanCook bowl brand mark (Desktop sidebar & quiet brand headers) */
export function BowlMark({ className, size = 30 }: { className?: string; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <circle cx="20" cy="16" r="11.5" fill="#ffa520" />
      <path
        d="M2 17H38C37 26 30 33 20 33S3 26 2 17M13 33H27V36H13"
        fill="currentColor"
      />
      <path d="M4 17h32" stroke="var(--bg-canvas)" strokeWidth="2.2" />
    </svg>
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
  return (
    <svg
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
    </svg>
  );
}

/** Hand-drawn warm rice bowl illustration for Home no-cover Hero (shots/03.png) */
export function RiceBowlArt({ className }: { className?: string }) {
  return (
    <svg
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
    </svg>
  );
}

/** Hand-drawn grocery paper bag illustration for Prep empty state (shots/03.png) */
export function GroceryBagArt({ className }: { className?: string }) {
  return (
    <svg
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
    </svg>
  );
}
