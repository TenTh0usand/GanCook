import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import { PageHeader } from '@/components/AppShell';
import { ChartBarBigIcon, CheckIcon, TuneIcon } from '@/components/icons';
import {
  Avatar,
  Button,
  EmptyState,
  Heatmap,
  Skeleton,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { cn } from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
import { ROLE_KINDS, ROLE_META } from '@/lib/roles';
import type { MemberStatsItem, RoleKind, StatsData } from '@/lib/types';

const STORAGE_KEY = 'gancook.stats.visibleKinds';
const DEFAULT_KINDS: RoleKind[] = ['cook', 'order'];

const ROLE_SOLID_VAR: Record<RoleKind, string> = {
  prep: 'var(--role-prep-solid)',
  cook: 'var(--role-cook-solid)',
  order: 'var(--role-order-solid)',
  clean: 'var(--role-clean-solid)',
};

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
  const reduce = useLiveReducedMotion();

  const [data, setData] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [visibleKinds, setVisibleKinds] = useState<RoleKind[]>(readStoredVisibleKinds);
  const [tuneSeq, setTuneSeq] = useState(0);
  const [roleToggleSeq, setRoleToggleSeq] = useState(0);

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
      if (has && prev.length <= 1) return prev;
      const next = has
        ? prev.filter((k) => k !== kind)
        : ROLE_KINDS.filter((k) => prev.includes(k) || k === kind);
      saveVisibleKinds(next);
      return next;
    });
    setRoleToggleSeq((s) => s + 1);
  };

  const toggleAllKinds = () => {
    const allSelected = visibleKinds.length === ROLE_KINDS.length;
    const next = allSelected ? DEFAULT_KINDS : [...ROLE_KINDS];
    setVisibleKinds(next);
    saveVisibleKinds(next);
    setTuneSeq((s) => s + 1);
    setRoleToggleSeq((s) => s + 1);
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

  const weeksSubtitle = data
    ? locale === 'en'
      ? `Last ${data.weeks} weeks`
      : `近 ${data.weeks} 周`
    : undefined;

  return (
    <div>
      {/* Header: 统计 近 18 周  [tune] (shots/02.png right) */}
      <PageHeader
        title={t('stats.title')}
        subtitle={weeksSubtitle}
        right={
          <button
            type="button"
            data-stats-tune="true"
            aria-label={
              visibleKinds.length === ROLE_KINDS.length
                ? locale === 'en'
                  ? 'Reset roles'
                  : '恢复默认角色'
                : locale === 'en'
                  ? 'Show all roles'
                  : '展开全部角色'
            }
            onClick={toggleAllKinds}
            className="group/tune inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
          >
            <span
              data-press-inner="true"
              className={cn(
                'inline-flex size-10 items-center justify-center rounded-full bg-surface-muted transition-[background-color,transform,scale] duration-100 ease-[var(--ease-out)] group-hover/tune:bg-surface-hover',
                !reduce && 'group-active/tune:scale-[0.94] motion-reduce:group-active/tune:scale-100',
              )}
            >
              <TuneIcon
                size={21}
                active={visibleKinds.length === ROLE_KINDS.length}
                triggerKey={tuneSeq}
              />
            </span>
          </button>
        }
      />

      {/* 4 Role Filter Pills: Multi-select per-pill fill + animated CheckIcon signal (NEVER fake with a single slider) */}
      <div
        role="group"
        aria-label={t('stats.title')}
        className="flex items-center justify-between gap-1.5 sm:gap-2 lg:justify-start lg:gap-2.5"
      >
        {ROLE_KINDS.map((kind) => {
          const meta = ROLE_META[kind];
          const active = visibleKinds.includes(kind);
          const label = locale === 'en' ? t(meta.shortKey) : t(meta.labelKey);

          return (
            <button
              key={kind}
              type="button"
              data-stats-role-pill={kind}
              aria-pressed={active}
              onClick={() => toggleKind(kind)}
              className={cn(
                'group/rolepill inline-flex min-h-[44px] min-w-[44px] cursor-pointer select-none items-center justify-center rounded-full border px-2.5 sm:px-3.5 text-[14px] font-medium transition-colors duration-150',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                active
                  ? cn('border-transparent', meta.bgClass, meta.fgClass)
                  : 'border-hairline bg-canvas text-ink hover:bg-surface-muted',
              )}
            >
              <span
                data-press-inner="true"
                className={cn(
                  'inline-flex items-center justify-center gap-1 transition-[transform,scale] duration-100 ease-[var(--ease-out)]',
                  !reduce && 'group-active/rolepill:scale-[0.94] motion-reduce:group-active/rolepill:scale-100',
                )}
              >
                <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {active ? (
                      <m.span
                        key="check"
                        initial={reduce ? false : { opacity: 0, scale: 0.65 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
                        transition={
                          reduce
                            ? { duration: 0 }
                            : { duration: 0.16, ease: EASINGS.out }
                        }
                        className="inline-flex items-center justify-center"
                        style={{ color: ROLE_SOLID_VAR[kind] }}
                      >
                        <CheckIcon
                          size={12}
                          strokeWidth={2.7}
                          active={active}
                          playOnMount={roleToggleSeq > 0}
                        />
                      </m.span>
                    ) : (
                      <m.i
                        key="dot"
                        aria-hidden="true"
                        initial={reduce ? false : { opacity: 0, scale: 0.65 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.65 }}
                        transition={
                          reduce
                            ? { duration: 0 }
                            : { duration: 0.14, ease: EASINGS.out }
                        }
                        className="inline-block size-[7px] rounded-full"
                        style={{ backgroundColor: '#bdbdbc' }}
                      />
                    )}
                  </AnimatePresence>
                </span>
                <span className="whitespace-nowrap">{label}</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Cardless Member Sections + 18-Week Equal-Spaced Heatmaps */}
      {loading ? (
        <div className="mt-7 space-y-6">
          <Skeleton className="h-[168px] w-full rounded-[16px]" />
          <Skeleton className="h-[168px] w-full rounded-[16px]" />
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
      ) : sortedMembers.length === 0 ? (
        <EmptyState
          icon={<ChartBarBigIcon size={24} />}
          title={t('wall.emptyTitle')}
          description={t('stats.emptyDesc')}
        />
      ) : (
        <div className="divide-y divide-hairline">
          {sortedMembers.map((member, idx) => {
            const visTotal = visibleTotalFor(member, visibleKinds);
            const isMe = member.user.id === user?.id;

            return (
              <section
                key={member.user.id}
                className={cn(idx === 0 ? 'pt-[30px] pb-[26px]' : 'py-[26px]')}
              >
                {/* Member Header: Avatar + Name (+ Me) on left, Ink Total on right */}
                <div className="flex items-center gap-[10px]">
                  <Avatar
                    name={member.user.name}
                    avatarPath={member.user.avatarPath}
                    size="md"
                    className="size-[40px] text-[16px]"
                  />
                  <h2 className="truncate text-[18px] font-bold leading-[24px] tracking-[-0.02em] text-ink">
                    {member.user.name}
                  </h2>
                  {isMe && (
                    <span className="text-[13px] text-ink-muted">
                      {locale === 'en' ? 'Me' : '我'}
                    </span>
                  )}
                  <b className="ml-auto shrink-0 text-[25px] font-bold tracking-[-0.03em] text-ink">
                    {visTotal}
                    <span className="ml-1 text-[13px] font-normal text-ink-muted">
                      {t('stats.unitTimes')}
                    </span>
                  </b>
                </div>

                {visTotal > 0 && visibleKinds.length > 1 && (
                  <div className="mt-4 flex h-2 gap-1" aria-hidden="true">
                    {visibleKinds.map((kind) => member.totals[kind] > 0 && (
                      <span
                        key={kind}
                        className="rounded-full"
                        style={{ flex: member.totals[kind], backgroundColor: ROLE_SOLID_VAR[kind] }}
                      />
                    ))}
                  </div>
                )}

                <div className="lg:grid lg:grid-cols-2 lg:gap-x-10">
                  {visibleKinds.map((kind) => (
                    <Heatmap
                      key={kind}
                      role={kind}
                      today={data.today}
                      weeks={data.weeks}
                      days={member.days}
                      totalCount={member.totals[kind]}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
