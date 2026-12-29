import React, { useEffect, useRef } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  CheckIcon,
  PlusIcon,
  type AnimatedIconHandle,
} from '@/components/icons';
import { AvatarStack } from '@/components/ui';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/format';
import { SPRINGS, useLiveReducedMotion } from '@/lib/motion';
import { DUTY_KINDS, ROLE_META } from '@/lib/roles';
import type { DutyKind, MealDetail } from '@/lib/types';

export interface MealRolesCardProps {
  roles: MealDetail['roles'];
  myRoles: MealDetail['myRoles'];
  pendingKind: DutyKind | null;
  onToggleDuty: (kind: DutyKind) => void;
  className?: string;
}

const DUTY_DOT_VAR: Record<DutyKind, string> = {
  prep: 'var(--role-prep-solid)',
  cook: 'var(--role-cook-solid)',
  clean: 'var(--role-clean-solid)',
};

function AnimatedDutyGlyph({ active }: { active: boolean }) {
  const reduce = useLiveReducedMotion();
  const checkRef = useRef<AnimatedIconHandle>(null);

  useEffect(() => {
    if (active) {
      checkRef.current?.startAnimation();
    }
  }, [active]);

  return (
    <span className="relative inline-flex size-3.5 items-center justify-center">
      <AnimatePresence initial={false} mode="popLayout">
        {active ? (
          <m.span
            key="check"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
            transition={reduce ? { duration: 0.1 } : SPRINGS.snappy}
            className="inline-flex items-center justify-center"
          >
            <CheckIcon ref={checkRef} size={13} strokeWidth={2.5} active={active} />
          </m.span>
        ) : (
          <m.span
            key="plus"
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
            transition={reduce ? { duration: 0.1 } : SPRINGS.snappy}
            className="inline-flex items-center justify-center"
          >
            <PlusIcon size={13} />
          </m.span>
        )}
      </AnimatePresence>
    </span>
  );
}

/** Cardless hairline-divided kitchen roles section (>=44x44 outer touch container per row) */
export function MealRolesCard({
  roles,
  myRoles,
  pendingKind,
  onToggleDuty,
  className,
}: MealRolesCardProps) {
  const { locale, t } = useI18n();

  return (
    <section className={cn('space-y-2 border-t border-hairline pt-6', className)}>
      <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
        {t('detail.roles')}
      </h2>

      <div className="divide-y divide-hairline">
        {DUTY_KINDS.map((kind) => {
          const meta = ROLE_META[kind];
          const members = roles[kind];
          const active = myRoles[kind];
          const busy = pendingKind === kind;

          return (
            <div
              key={kind}
              className="flex min-h-[58px] items-center justify-between gap-2 py-2"
            >
              <div className="flex min-w-0 flex-1 items-center gap-3.5">
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1.5 text-[14px] font-semibold text-ink',
                    locale === 'en' ? 'min-w-[86px]' : 'w-[58px]',
                  )}
                >
                  <i
                    aria-hidden="true"
                    className="inline-block size-[7px] shrink-0 rounded-full"
                    style={{
                      backgroundColor:
                        members.length > 0 || active
                          ? DUTY_DOT_VAR[kind]
                          : '#bdbdbc',
                    }}
                  />
                  <span>{t(meta.labelKey)}</span>
                </span>

                {members.length > 0 ? (
                  <div className="flex min-w-0 items-center gap-2">
                    <AvatarStack users={members} max={4} size="xs" />
                    <span className="truncate text-[13px] text-ink-muted">
                      {members.map((u) => u.name).join(t('common.listSep'))}
                    </span>
                  </div>
                ) : (
                  <span className="text-[13px] text-ink-subtle">
                    {t('detail.rolesEmpty')}
                  </span>
                )}
              </div>

              {/* Outer >=44x44 touch target wrapping a compact visual pill (press scale on inner pill only) */}
              <button
                type="button"
                data-role-toggle={kind}
                disabled={busy}
                aria-pressed={active}
                onClick={() => onToggleDuty(kind)}
                className="group/role -my-1 -mr-1 inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer select-none items-center justify-center rounded-[10px] px-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)] disabled:opacity-50"
              >
                <span
                  data-press-inner="true"
                  className={cn(
                    'inline-flex h-[34px] items-center gap-1 rounded-full border px-3 text-[13px] font-medium transition-[background-color,border-color,color,transform,scale] duration-150 ease-[var(--ease-out)] group-active/role:scale-[0.94] motion-reduce:group-active/role:scale-100',
                    active
                      ? cn('border-transparent font-semibold', meta.bgClass, meta.fgClass)
                      : 'border-hairline bg-canvas text-ink group-hover/role:bg-surface-muted',
                  )}
                >
                  <AnimatedDutyGlyph active={active} />
                  <span>{t('detail.rolesMe')}</span>
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
