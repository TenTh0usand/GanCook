import { createContext, forwardRef, useContext, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, m, useIsPresent } from 'motion/react';
import { useKitLocale, useKitMotion } from '../shared';
import { prepLinks } from '../fridge/types';
import { Icon } from './Icon';
import './menu.css';

const links = {
  menu: [
    { id: 'official', zh: '正式菜单', en: 'Main menu' },
    { id: 'ready', zh: '预备菜单', en: 'Practice menu' },
  ],
  prep: prepLinks,
  stats: [
    { id: 'cooking', zh: '做饭情况', en: 'Cooking' },
    { id: 'dining', zh: '天子食经', en: 'Royal dining' },
    { id: 'notes', zh: '尚膳司手札', en: 'Kitchen notes' },
  ],
};

export const ReceiptContext = createContext(0);

export interface SectionNavProps {
  section: 'menu' | 'prep' | 'stats';
  value: string;
  onChange: (value: string) => void;
  variant?: 'sidebar' | 'inline';
  hideParent?: boolean;
  open?: boolean;
}

export function SectionNav({ section, value, onChange, variant = 'inline', hideParent = false, open: controlledOpen }: SectionNavProps) {
  const locale = useKitLocale();
  const reduce = useKitMotion();
  const receipt = useContext(ReceiptContext);
  const uid = useId();
  const parent = useRef<HTMLButtonElement>(null);
  const hasMatch = links[section].some(option => option.id === value);
  const [expanded, setExpanded] = useState(() => hasMatch);
  const prevMatch = useRef(hasMatch);
  useEffect(() => {
    if (hasMatch && !prevMatch.current) {
      setExpanded(true);
    }
    prevMatch.current = hasMatch;
  }, [hasMatch]);
  const sidebar = variant === 'sidebar';
  const open = controlledOpen !== undefined ? controlledOpen : (!sidebar || expanded);
  const label =
    section === 'menu'
      ? locale === 'zh'
        ? '菜单'
        : 'Dishes'
      : section === 'prep'
        ? locale === 'zh'
          ? '备菜'
          : 'Prep'
        : locale === 'zh'
          ? '统计'
          : 'Stats';
  const options = links[section];
  const selected = options.findIndex(option => option.id === value);

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (sidebar && event.key === 'Escape') {
      event.preventDefault();
      parent.current?.focus();
      setExpanded(false);
      return;
    }
    const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
    const current = buttons.indexOf(event.target as HTMLButtonElement);
    let next: number;
    switch (event.key) {
      case 'ArrowUp':
      case 'ArrowLeft': next = (current + options.length - 1) % options.length; break;
      case 'ArrowRight':
      case 'ArrowDown': next = (current + 1) % options.length; break;
      case 'Home': next = 0; break;
      case 'End': next = options.length - 1; break;
      default: return;
    }
    event.preventDefault();
    buttons[next]?.focus();
    buttons[next]?.click();
  }

  return (
    <div className="gcm-nav min-w-0" data-variant={variant} data-reduce={reduce} data-open={open}>
      {sidebar && !hideParent && (
        <button type="button" ref={parent} aria-expanded={open} aria-controls={uid}
          className="gcm-parent flex w-full items-center gap-3" onClick={() => setExpanded(!expanded)}>
          <span className="gcm-press"><Icon name={section} size={20} /></span>
          <span className="min-w-0 flex-1 text-left">{label}</span>
          {section === 'menu' && receipt > 0 && !open && <Icon key={receipt} name="check" />}
          <Icon name="down" size={16} />
        </button>
      )}
      <div className="gcm-fold" inert={!open} id={uid}>
        <LayoutGroup id={uid}>
          <div role="radiogroup" aria-label={label} aria-orientation={sidebar ? 'vertical' : 'horizontal'}
            className="gcm-options" onKeyDown={navigate}>
            {options.map(({ id, ...name }, index) => (
              <button key={id} type="button" className="gcm-choice relative" role="radio"
                aria-checked={value === id} tabIndex={Math.max(selected, 0) === index ? 0 : -1}
                onClick={() => { if (value !== id) onChange(id); }}>
                {value === id && (
                  <m.span aria-hidden="true" className="gcm-slider" layoutId={reduce ? undefined : 'selection'}
                    transition={reduce ? { duration: 0 } : { type: 'spring', duration: 0.34, bounce: 0.12 }} />
                )}
                <span className="gcm-press relative">
                  {name[locale]}
                  {id === 'official' && receipt > 0 && <Icon key={receipt} name="check" size={16} />}
                </span>
              </button>
            ))}
          </div>
        </LayoutGroup>
      </div>
    </div>
  );
}

export interface SectionTransitionProps {
  value: string;
  children: ReactNode;
}

const Panel = forwardRef<HTMLDivElement, { children: ReactNode }>(function Panel({ children }, ref) {
  const present = useIsPresent();
  const reduce = useKitMotion();
  return (
    <m.div ref={ref} className="gcm-panel" inert={!present} aria-hidden={!present}
      initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0 }} transition={{ duration: reduce ? 0 : 0.18, ease: 'easeOut' }}>
      {children}
    </m.div>
  );
});

export function SectionTransition({ value, children }: SectionTransitionProps) {
  const reduce = useKitMotion();
  return (
    <div className="gcm-transition relative min-w-0" data-reduce={reduce}>
      <AnimatePresence mode="popLayout" initial={false}>
        <Panel key={value}>{children}</Panel>
      </AnimatePresence>
    </div>
  );
}
