import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';
import { PageHeader } from '@/components/AppShell';
import {
  ChartBarBigIcon,
  ChefHatIcon,
  DropletsIcon,
  FlameIcon,
  ShoppingBasketIcon,
  UserRoundIcon,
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
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { cn } from '@/lib/format';
import { DURATIONS, EASINGS } from '@/lib/motion';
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
  const { locale, t } = useI18n();
  const reduceMotion = useReducedMotion();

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

  const familyMetrics = useMemo(() => {
    const members = data?.members ?? [];
    let visibleSum = 0;
    let activeMembers = 0;
    let bestStreak = 0;
    for (const member of members) {
      visibleSum += visibleTotalFor(member, visibleKinds);
      if (member.totals.all > 0) activeMembers += 1;
      if (member.streak > bestStreak) bestStreak = member.streak;
    }
    return {
      visibleSum,
      activeMembers,
      totalMembers: members.length,
      bestStreak,
    };
  }, [data, visibleKinds]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t('stats.title')}
        subtitle={t('stats.sub')}
        right={
          data ? (
            <Badge tone="neutral" size="sm" className="font-mono tabular-nums">
              {locale === 'zh' ? `近 ${data.weeks} 周` : `${data.weeks}W`}
            </Badge>
          ) : undefined
        }
      />

      {/* 4-Role Filter Legend & Toggle Bar */}
      <section className="space-y-2">
        <div className="flex items-center gap-2.5 px-0.5">
          <span className="shrink-0 text-xs font-semibold tracking-[0.01em] text-ink-secondary">
            {locale === 'zh' ? '贡献角色筛选' : 'Role filter'}
          </span>
          <div className="h-px flex-1 bg-hairline-soft" aria-hidden="true" />
          <span className="shrink-0 font-mono text-[11px] font-semibold tabular-nums text-ink-muted">
            {visibleKinds.length}/{ROLE_KINDS.length}
          </span>
        </div>

        <div
          role="group"
          aria-label={t('stats.title')}
          className="grid grid-cols-4 gap-1.5 sm:gap-2"
        >
          {ROLE_KINDS.map((kind) => {
            const meta = ROLE_META[kind];
            const active = visibleKinds.includes(kind);
            const label =
              locale === 'en' ? t(meta.shortKey) : t(meta.labelKey);
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={active}
                onClick={() => toggleKind(kind)}
                className={cn(
                  'gc-lift inline-flex min-h-[42px] cursor-pointer select-none items-center justify-center gap-1 sm:gap-1.5 rounded-full border px-1.5 sm:px-3 text-[11px] sm:text-xs font-semibold',
                  'transition-[background-color,border-color,color,opacity,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                  active
                    ? cn(
                        meta.bgClass,
                        meta.borderClass,
                        meta.fgClass,
                        'shadow-[var(--sheen-top)]',
                      )
                    : 'border-hairline bg-surface text-ink-muted hover:border-hairline-strong hover:text-ink-secondary',
                )}
              >
                <RoleIcon kind={kind} size={14} />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
        <p className="px-0.5 text-[11px] text-ink-muted">
          {t('stats.filterHint')}
        </p>
      </section>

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
          icon={<ChartBarBigIcon size={22} duotone />}
          title={t('wall.emptyTitle')}
          description={t('stats.emptyDesc')}
        />
      ) : (
        <div className="space-y-5">
          {/* Family Summary Metric Strip (Top-Sheen Elevation + tabular-nums Hierarchy) */}
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            <Card
              padding="sm"
              className="space-y-1.5 shadow-[var(--sheen-top),var(--shadow-elev-1)]"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[11px] font-semibold text-ink-muted">
                  {locale === 'zh' ? '筛选总计' : 'Selected'}
                </span>
                <span className="flex size-7 shrink-0 items-center justify-center rounded-[9px] border border-brand-wash-border bg-brand-wash text-brand-text shadow-[var(--sheen-top)]">
                  <ChartBarBigIcon size={14} duotone />
                </span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="font-mono text-[22px] font-bold leading-none tracking-[-0.02em] tabular-nums text-ink">
                  {familyMetrics.visibleSum}
                </span>
                <span className="text-[11px] font-medium text-ink-muted">
                  {t('stats.unitTimes')}
                </span>
              </div>
            </Card>

            <Card
              padding="sm"
              className="space-y-1.5 shadow-[var(--sheen-top),var(--shadow-elev-1)]"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[11px] font-semibold text-ink-muted">
                  {locale === 'zh' ? '参与家人' : 'Active'}
                </span>
                <span className="flex size-7 shrink-0 items-center justify-center rounded-[9px] border border-[var(--role-cook-border)] bg-role-cook-bg text-role-cook shadow-[var(--sheen-top)]">
                  <UserRoundIcon size={14} duotone />
                </span>
              </div>
              <div className="flex items-baseline gap-1 font-mono tabular-nums">
                <span className="text-[22px] font-bold leading-none tracking-[-0.02em] text-ink">
                  {familyMetrics.activeMembers}
                </span>
                <span className="text-xs font-medium text-ink-muted">
                  /{familyMetrics.totalMembers}
                </span>
              </div>
            </Card>

            <Card
              padding="sm"
              className="space-y-1.5 shadow-[var(--sheen-top),var(--shadow-elev-1)]"
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-[11px] font-semibold text-ink-muted">
                  {locale === 'zh' ? '最长连续' : 'Top streak'}
                </span>
                <span className="flex size-7 shrink-0 items-center justify-center rounded-[9px] border border-[var(--role-prep-border)] bg-role-prep-bg text-role-prep shadow-[var(--sheen-top)]">
                  <FlameIcon size={14} duotone />
                </span>
              </div>
              <div className="flex items-baseline gap-1">
                <span className="font-mono text-[22px] font-bold leading-none tracking-[-0.02em] tabular-nums text-ink">
                  {familyMetrics.bestStreak}
                </span>
                <span className="text-[11px] font-medium text-ink-muted">
                  {locale === 'zh' ? '天' : 'd'}
                </span>
              </div>
            </Card>
          </div>

          {/* Editorial Section Header for Member Heatmaps */}
          <section className="space-y-3.5">
            <div className="flex items-center gap-2.5 px-0.5">
              <h2 className="shrink-0 text-xs font-semibold tracking-[0.01em] text-ink-secondary">
                {locale === 'zh' ? '家庭成员贡献墙' : 'Family contribution wall'}
              </h2>
              <div className="h-px flex-1 bg-hairline-soft" aria-hidden="true" />
              <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-ink-muted">
                {sortedMembers.length}
              </span>
            </div>

            <div className="space-y-3.5">
              {sortedMembers.map((member, idx) => {
                const visTotal = visibleTotalFor(member, visibleKinds);
                const isMe = member.user.id === user?.id;

                return (
                  <m.div
                    key={member.user.id}
                    initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: DURATIONS.fast,
                      delay: Math.min(idx * 0.04, 0.16),
                      ease: EASINGS.out,
                    }}
                  >
                    <Card
                      padding="md"
                      className="space-y-3.5 shadow-[var(--sheen-top),var(--shadow-elev-1)]"
                    >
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
                              <h3 className="truncate text-[16px] font-semibold text-ink">
                                {member.user.name}
                              </h3>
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
                          <span className="block font-mono text-[24px] font-bold leading-none tracking-[-0.02em] tabular-nums text-ink">
                            {visTotal}
                          </span>
                          <span className="text-[11px] font-medium text-ink-muted">
                            {t('stats.unitTimes')}
                          </span>
                        </div>
                      </div>

                      {/* 4-Color Tabular Role Count Pills */}
                      <div className="grid grid-cols-4 gap-1.5 sm:gap-2">
                        {ROLE_KINDS.map((kind) => {
                          const meta = ROLE_META[kind];
                          const active = visibleKinds.includes(kind);
                          const count = member.totals[kind];
                          const label =
                            locale === 'en'
                              ? t(meta.shortKey)
                              : t(meta.labelKey);
                          return (
                            <button
                              key={kind}
                              type="button"
                              onClick={() => toggleKind(kind)}
                              className={cn(
                                'flex flex-col items-center justify-center rounded-xl border px-2 py-2 shadow-[var(--sheen-top)] transition-[opacity,transform] duration-150 cursor-pointer active:scale-[0.96]',
                                meta.bgClass,
                                meta.borderClass,
                                meta.fgClass,
                                !active && 'opacity-38',
                              )}
                            >
                              <span className="font-mono text-sm sm:text-base font-bold leading-tight tabular-nums">
                                {count}
                              </span>
                              <span className="mt-0.5 text-[10px] sm:text-[11px] font-semibold leading-tight">
                                {label}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Dynamic 18-Week Heatmaps for Active Roles */}
                      <div className="space-y-3.5 border-t border-hairline-soft pt-3.5">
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
                  </m.div>
                );
              })}
            </div>
          </section>

          {/* Legend Note */}
          <p className="rounded-2xl border border-hairline-soft bg-surface/60 px-3.5 py-2.5 text-xs leading-relaxed text-ink-muted">
            {t('stats.legendNote')}
          </p>
        </div>
      )}
    </div>
  );
}
