import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/AppShell';
import {
  ChartBarBigIcon,
  ChefHatIcon,
  DropletsIcon,
  FlameIcon,
  ShoppingBasketIcon,
  UtensilsIcon,
} from '@/components/icons';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardSkeleton,
  EmptyState,
  Heatmap,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useT } from '@/i18n';
import { api } from '@/lib/api';
import { cn } from '@/lib/format';
import { ROLE_KINDS, ROLE_META } from '@/lib/roles';
import type { MemberStatsItem, RoleKind, StatsData } from '@/lib/types';

const STORAGE_KEY = 'gancook.stats.visibleKinds';
const DEFAULT_KINDS: RoleKind[] = ['cook', 'order'];

function readStoredVisibleKinds(): RoleKind[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_KINDS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = parsed.filter((k): k is RoleKind =>
        ROLE_KINDS.includes(k as RoleKind),
      );
      if (valid.length > 0) {
        return ROLE_KINDS.filter((k) => valid.includes(k));
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_KINDS;
}

function saveVisibleKinds(kinds: RoleKind[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(kinds));
  } catch {
    // ignore storage errors
  }
}

function RoleIcon({ kind, size = 14 }: { kind: RoleKind; size?: number }) {
  switch (kind) {
    case 'prep':
      return <ShoppingBasketIcon size={size} />;
    case 'cook':
      return <ChefHatIcon size={size} />;
    case 'order':
      return <UtensilsIcon size={size} />;
    case 'clean':
      return <DropletsIcon size={size} />;
  }
}

function visibleTotalFor(member: MemberStatsItem, kinds: ReadonlyArray<RoleKind>): number {
  let total = 0;
  for (const k of kinds) {
    total += member.totals[k] ?? 0;
  }
  return total;
}

export default function StatsPage() {
  const { user } = useApp();
  const t = useT();

  const [data, setData] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [visibleKinds, setVisibleKinds] = useState<RoleKind[]>(readStoredVisibleKinds);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.stats.get();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const toggleKind = (kind: RoleKind) => {
    setVisibleKinds((prev) => {
      const has = prev.includes(kind);
      if (has && prev.length <= 1) {
        // Always keep at least one role visible
        return prev;
      }
      const next = has
        ? prev.filter((k) => k !== kind)
        : ROLE_KINDS.filter((k) => prev.includes(k) || k === kind);
      saveVisibleKinds(next);
      return next;
    });
  };

  const sortedMembers = useMemo(() => {
    if (!data) return [];
    return data.members.slice().sort((a, b) => {
      const diff = visibleTotalFor(b, visibleKinds) - visibleTotalFor(a, visibleKinds);
      if (diff !== 0) return diff;
      if (b.totals.all !== a.totals.all) return b.totals.all - a.totals.all;
      return b.totals.cook - a.totals.cook;
    });
  }, [data, visibleKinds]);

  const hasAnyContribution = useMemo(
    () => (data?.members ?? []).some((m) => m.totals.all > 0),
    [data],
  );

  return (
    <div className="space-y-4">
      <PageHeader title={t('stats.title')} subtitle={t('stats.sub')} />

      {/* 4-Role Filter Toggle Chips */}
      <div className="space-y-1.5">
        <div
          role="group"
          aria-label={t('stats.title')}
          className="grid grid-cols-4 gap-2"
        >
          {ROLE_KINDS.map((kind) => {
            const meta = ROLE_META[kind];
            const active = visibleKinds.includes(kind);
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={active}
                onClick={() => toggleKind(kind)}
                className={cn(
                  'inline-flex min-h-[42px] cursor-pointer select-none items-center justify-center gap-1.5 rounded-full border px-2.5 text-xs font-semibold',
                  'transition-[background-color,border-color,color,opacity,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                  active
                    ? cn(meta.bgClass, meta.borderClass, meta.fgClass, 'shadow-[var(--sheen-top)]')
                    : 'border-hairline bg-surface text-ink-muted hover:border-hairline-strong hover:text-ink-secondary',
                )}
              >
                <RoleIcon kind={kind} size={14} />
                <span>{t(meta.labelKey)}</span>
              </button>
            );
          })}
        </div>
        <p className="px-0.5 text-xs text-ink-muted">{t('stats.filterHint')}</p>
      </div>

      {/* Member Cards + 18-Week Heatmaps */}
      {loading ? (
        <div className="space-y-3">
          <CardSkeleton rows={3} />
          <CardSkeleton rows={3} />
        </div>
      ) : error || !data ? (
        <EmptyState
          title={error || t('err.network')}
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadStats()}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : !hasAnyContribution ? (
        <EmptyState
          icon={<ChartBarBigIcon size={22} />}
          title={t('wall.emptyTitle')}
          description={t('stats.emptyDesc')}
        />
      ) : (
        <div className="space-y-3.5">
          {sortedMembers.map((member) => {
            const visTotal = visibleTotalFor(member, visibleKinds);
            const isMe = member.user.id === user?.id;

            return (
              <Card key={member.user.id} padding="md" className="space-y-3.5">
                {/* Member Header: Avatar + Name + Streak + Visible Total */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Avatar
                      name={member.user.name}
                      avatarPath={member.user.avatarPath}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="truncate text-[16px] font-semibold text-ink">
                          {member.user.name}
                        </h2>
                        {isMe && (
                          <span className="shrink-0 text-xs font-medium text-ink-muted">
                            {t('members.me')}
                          </span>
                        )}
                      </div>
                      {member.streak > 0 && (
                        <div className="mt-0.5">
                          <Badge
                            tone="brand"
                            size="xs"
                            icon={<FlameIcon size={11} />}
                            className="font-mono tabular-nums"
                          >
                            {t('wall.streak', { n: member.streak })}
                          </Badge>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 text-end">
                    <span className="block font-mono text-[22px] font-bold leading-none tabular-nums text-ink">
                      {visTotal}
                    </span>
                    <span className="text-[11px] font-medium text-ink-muted">
                      {t('stats.unitTimes')}
                    </span>
                  </div>
                </div>

                {/* 4-Color Tabular Role Count Pills */}
                <div className="grid grid-cols-4 gap-1.5">
                  {ROLE_KINDS.map((kind) => {
                    const meta = ROLE_META[kind];
                    const active = visibleKinds.includes(kind);
                    const count = member.totals[kind];
                    return (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => toggleKind(kind)}
                        className={cn(
                          'flex flex-col items-center justify-center rounded-xl border px-2 py-1.5 transition-[opacity,transform] duration-150 cursor-pointer active:scale-[0.96]',
                          meta.bgClass,
                          meta.borderClass,
                          meta.fgClass,
                          !active && 'opacity-38',
                        )}
                      >
                        <span className="font-mono text-sm font-bold leading-tight tabular-nums">
                          {count}
                        </span>
                        <span className="text-[10px] font-semibold leading-tight">
                          {t(meta.labelKey)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Dynamic 18-Week Heatmaps for Active Roles */}
                <div className="space-y-3 border-t border-hairline-soft pt-3">
                  {visibleKinds.map((kind) => (
                    <Heatmap
                      key={kind}
                      role={kind}
                      today={data.today}
                      weeks={data.weeks}
                      days={member.days}
                    />
                  ))}
                </div>
              </Card>
            );
          })}

          {/* Legend Note */}
          <p className="rounded-2xl border border-hairline-soft bg-surface/60 px-3.5 py-2.5 text-xs leading-relaxed text-ink-muted">
            {t('stats.legendNote')}
          </p>
        </div>
      )}
    </div>
  );
}
