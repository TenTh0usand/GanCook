import { useRef, useState, type MouseEvent } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { useKitLocale, useKitMotion } from '../shared';
import './duties.css';

export type DutyKind = 'prep' | 'cook' | 'clean';
export type RoleKind = DutyKind | 'order';
export type DutySlot = 'breakfast' | 'lunch' | 'snack' | 'dinner' | 'late';

const roles = {
  zh: { prep: '备菜', cook: '做菜', order: '点菜', clean: '善后' },
  en: { prep: 'Prep', cook: 'Cooking', order: 'Ordering', clean: 'Cleanup' },
};
const short = { prep: 'Prep', cook: 'Cook', clean: 'Clean' };

function DutyIcon({ kind }: { kind: DutyKind }) {
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {kind === 'prep' && <>
        <path className="gcd-handle" d="M6 10 10 3.8m8 6.2-4-6.2" />
        <path d="M2 10h20M3 10l2.1 8.5q.4 1.6 2 1.6h9.8q1.6 0 2-1.6L21 10M8 13.5l.5 3m3.5-3v3m4-3-.5 3" />
      </>}
      {kind === 'cook' && <>
        <path className="gcd-cloud" d="M6 15a4.7 4.7 0 0 1 0-9 5 5 0 0 1 1.6.2 4.7 4.7 0 0 1 8.8 0A4.6 4.6 0 1 1 18 15" />
        <path d="M6 14v5.5q0 1.2 1.2 1.2h9.6q1.2 0 1.2-1.2V14m-12 3.3h12" />
      </>}
      {kind === 'clean' && <>
        <path d="M10 7.5 14 2c1 3.2 7 8 7 12a7 7 0 0 1-12 4.9M17.8 14a4 4 0 0 1-3.2 3.8" />
        <path className="gcd-drop" d="M5.5 6C5 8 2 10.3 2 12.5a3.5 3.5 0 0 0 7 0C9 10.5 6.4 8 5.5 6Z" />
      </>}
    </svg>
  );
}

export interface DutyPillProps {
  kind: DutyKind;
  slotLabel: string;
  checked: boolean;
  pending?: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  onHaptic?: (kind: DutyKind, checked: boolean) => void;
}

export function DutyPill({ kind, slotLabel, checked, pending, disabled, onChange, onHaptic }: DutyPillProps) {
  const locale = useKitLocale();
  const still = useKitMotion();
  const face = useRef<HTMLSpanElement>(null);
  const label = roles[locale][kind];

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    if (disabled || pending) return;
    const surface = face.current;
    if (surface) {
      const rect = surface.getBoundingClientRect();
      const x = event.detail ? event.clientX - rect.left : rect.width / 2;
      const y = event.detail ? event.clientY - rect.top : rect.height / 2;
      surface.style.setProperty('--gcd-x', Math.max(0, Math.min(x, rect.width)) + 'px');
      surface.style.setProperty('--gcd-y', Math.max(0, Math.min(y, rect.height)) + 'px');
    }
    onChange(!checked);
    onHaptic?.(kind, !checked);
  }

  return (
    <button type="button" role="switch" aria-label={slotLabel + ' ' + label}
      aria-checked={checked} aria-busy={pending} aria-disabled={pending || disabled}
      data-kind={kind} data-gcd-still={still} onClick={toggle}
      className="gcd-button gcd-switch inline-flex items-center justify-center">
      <span className="gcd-face" ref={face}>
        <span className="gcd-icon" key={String(checked)} aria-hidden="true">
          <DutyIcon kind={kind} />
          {checked && (
            <svg className="gcd-tick" viewBox="0 0 12 12" width="12" height="12" fill="none">
              <path d="m2 6 2.5 2.5L10 3" pathLength="1" stroke="currentColor"
                strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          )}
        </span>
        <span>{locale === 'en' ? short[kind] : label}</span>
      </span>
    </button>
  );
}

export interface RollingNumberProps {
  value: number;
}

// Keep only the last committed pair. Rapid input replaces the current roll immediately.
export function RollingNumber({ value }: RollingNumberProps) {
  const still = useKitMotion();
  const [frame, setFrame] = useState({ from: value, to: value });
  if (!Object.is(frame.to, value)) setFrame({ from: still ? value : frame.to, to: value });
  const digits = String(value);
  const previous = String(frame.from);
  const direction = value > frame.from ? 1 : -1;
  return (
    <span className="gcd-number tabular-nums" data-gcd-still={still}>
      <span className="sr-only">{digits}</span>
      <span className="gcd-places" aria-hidden="true">
        {Array.from(digits, (digit, i) => {
          const place = digits.length - i;
          const old = previous.at(-place);
          return (
            <span key={place} className="gcd-place">
              {still || digit === old ? digit : (
                <m.span key={digits} className="gcd-reel" initial={{ y: direction * 100 + '%' }}
                  animate={{ y: '0%' }} transition={{ duration: 0.23, ease: [0.2, 0.7, 0.2, 1] }}>
                  <span className="gcd-previous" style={{ top: -direction * 100 + '%' }}>{old}</span>
                  {digit}
                </m.span>
              )}
            </span>
          );
        })}
      </span>
    </span>
  );
}

export interface ContributionCardProps {
  kind: RoleKind;
  count: number | null;
}

export function ContributionCard({ kind, count }: ContributionCardProps) {
  const locale = useKitLocale();
  const still = useKitMotion();
  return (
    <div className="gcd-stat flex flex-col items-center" data-kind={kind} data-gcd-still={still}>
      <span>{roles[locale][kind]}</span>
      {count === null ? <span className="gcd-number">—</span> : <RollingNumber value={count} />}
      {!still && (
        <AnimatePresence initial={false}>
          <m.span aria-hidden="true" className="gcd-flash" key={count}
            initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 0] }}
            transition={{ duration: 0.38, times: [0, 0.3, 1] }} />
        </AnimatePresence>
      )}
    </div>
  );
}
