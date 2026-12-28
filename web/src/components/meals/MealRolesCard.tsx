import React from 'react';
import {
  CheckIcon,
  ChefHatIcon,
  DropletsIcon,
  PlusIcon,
  ShoppingBasketIcon,
} from '@/components/icons';
import { AvatarStack, Badge, Card } from '@/components/ui';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/format';
import { DUTY_KINDS, ROLE_META } from '@/lib/roles';
import type { DutyKind, MealDetail } from '@/lib/types';

export interface MealRolesCardProps {
  roles: MealDetail['roles'];
  myRoles: MealDetail['myRoles'];
  pendingKind: DutyKind | null;
  onToggleDuty: (kind: DutyKind) => void;
}

const DUTY_ICONS: Record<DutyKind, React.ReactNode> = {
  prep: <ShoppingBasketIcon size={13} />,
  cook: <ChefHatIcon size={13} />,
  clean: <DropletsIcon size={13} />,
};

export function MealRolesCard({
  roles,
  myRoles,
  pendingKind,
  onToggleDuty,
}: MealRolesCardProps) {
  const { t } = useI18n();

  return (
    <Card className="space-y-3">
      <h2 className="text-[16px] font-semibold leading-6 tracking-[-0.015em] text-ink">
        {t('detail.roles')}
      </h2>

      <div className="divide-y divide-hairline-soft">
        {DUTY_KINDS.map((kind) => {
          const meta = ROLE_META[kind];
          const members = roles[kind];
          const active = myRoles[kind];
          const busy = pendingKind === kind;

          return (
            <div
              key={kind}
              className="flex min-h-[52px] items-center justify-between gap-3 py-2.5 first:pt-0.5 last:pb-0.5"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <Badge tone={kind} size="sm" icon={DUTY_ICONS[kind]}>
                  {t(meta.labelKey)}
                </Badge>

                {members.length > 0 ? (
                  <div className="flex min-w-0 items-center gap-2">
                    <AvatarStack users={members} max={4} size="xs" />
                    <span className="truncate text-xs font-medium text-ink-secondary">
                      {members.map((u) => u.name).join(t('common.listSep'))}
                    </span>
                  </div>
                ) : (
                  <span className="text-xs text-ink-subtle">
                    {t('detail.rolesEmpty')}
                  </span>
                )}
              </div>

              <button
                type="button"
                disabled={busy}
                aria-pressed={active}
                onClick={() => onToggleDuty(kind)}
                className={cn(
                  'inline-flex min-h-[36px] shrink-0 cursor-pointer select-none items-center gap-1 rounded-full border px-3 text-xs font-semibold',
                  'transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)]',
                  'not-disabled:active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                  'disabled:opacity-50',
                  active
                    ? cn(meta.bgClass, meta.borderClass, meta.fgClass)
                    : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                )}
              >
                {active ? (
                  <CheckIcon size={13} strokeWidth={2.4} />
                ) : (
                  <PlusIcon size={13} />
                )}
                <span>{t('detail.rolesMe')}</span>
              </button>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
