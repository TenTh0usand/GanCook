import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageHeader } from '@/components/AppShell';
import { PlusIcon, Trash2Icon } from '@/components/icons';
import { GroceryBagArt, TomatoArt } from '@/components/illustrations/KitchenArt';
import { PrepFormSheet } from '@/components/prep/PrepFormSheet';
import {
  Avatar,
  Button,
  DialogSheet,
  EmptyState,
  Skeleton,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { cn, shiftDateYMD, uploadUrl } from '@/lib/format';
import { MEAL_TYPES } from '@/lib/roles';
import type { MealType, PrepData, PrepLogItem } from '@/lib/types';

function ChevronDownMini() {
  return (
    <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function splitYuanParts(cents: number): { whole: string; frac: string; full: string } {
  const safe = Number.isFinite(cents) ? Math.max(0, Math.round(cents)) : 0;
  const whole = String(Math.floor(safe / 100));
  const frac = String(safe % 100).padStart(2, '0');
  return { whole, frac, full: `${whole}.${frac}` };
}

function formatMonthLabel(ymd: string, locale: 'zh' | 'en'): string {
  const m = Number(ymd.split('-')[1]);
  if (!m) return '';
  if (locale === 'en') {
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return names[m - 1] ?? '';
  }
  return `${m}月`;
}

/** Build the Monday–Sunday 7-day strip containing `anchorDate` (shots/02.png) */
function buildWeekStrip(anchorDate: string, locale: 'zh' | 'en') {
  const [y, m, d] = anchorDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1, d || 1));
  // Monday = 0 .. Sunday = 6
  const mondayOffset = (dt.getUTCDay() + 6) % 7;
  const mondayYmd = shiftDateYMD(anchorDate, -mondayOffset);
  const labelsZh = ['一', '二', '三', '四', '五', '六', '日'];
  const labelsEn = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  return Array.from({ length: 7 }, (_, i) => {
    const ymd = shiftDateYMD(mondayYmd, i);
    const dayNum = Number(ymd.split('-')[2]);
    return {
      ymd,
      weekday: locale === 'en' ? labelsEn[i] : labelsZh[i],
      dayNum: String(dayNum),
    };
  });
}

export default function PrepPage() {
  const { today } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();
  const dateInputRef = useRef<HTMLInputElement>(null);

  const [selectedDate, setSelectedDate] = useState<string>(today);
  const [data, setData] = useState<PrepData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<PrepLogItem | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const loadPrep = useCallback(
    async (targetDate: string) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.prep.get(targetDate);
        setData(res);
      } catch (err) {
        setError(err instanceof Error ? err.message : t('err.network'));
      } finally {
        setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    void loadPrep(selectedDate);
  }, [loadPrep, selectedDate]);

  const effectiveToday = data?.today || today;

  const setSafeDate = (next: string) => {
    if (!next) return;
    setSelectedDate(next > effectiveToday ? effectiveToday : next);
  };

  const openDatePicker = () => {
    const el = dateInputRef.current;
    if (!el) return;
    if (typeof el.showPicker === 'function') {
      try {
        el.showPicker();
        return;
      } catch {
        // fallback
      }
    }
    el.focus();
    el.click();
  };

  // Order slots: dinner first when present, then lunch, breakfast, snack, late (natural evening-first or chronological)
  const groupedLogs = useMemo(() => {
    const logs = data?.logs ?? [];
    const map = new Map<MealType, PrepLogItem[]>();
    for (const log of logs) {
      const list = map.get(log.slot) ?? [];
      list.push(log);
      map.set(log.slot, list);
    }
    const order: MealType[] = ['dinner', 'lunch', 'breakfast', 'snack', 'late'];
    return order
      .map((key) => MEAL_TYPES.find((m) => m.key === key)!)
      .filter((m) => (map.get(m.key)?.length ?? 0) > 0)
      .map((m) => ({
        meta: m,
        logs: map.get(m.key) ?? [],
      }));
  }, [data]);

  const weekDays = useMemo(
    () => buildWeekStrip(selectedDate, locale),
    [selectedDate, locale],
  );

  const isEmpty = !loading && !error && data !== null && groupedLogs.length === 0;
  const dayParts = splitYuanParts(data?.daySpentCents ?? 0);
  const weekParts = splitYuanParts(data?.weekSpentCents ?? 0);

  const openCreate = () => {
    setEditingLog(null);
    setSheetOpen(true);
  };

  const openEdit = (log: PrepLogItem) => {
    setEditingLog(log);
    setSheetOpen(true);
  };

  const handleDeleteLog = async (logId: string) => {
    setDeletingId(logId);
    try {
      await api.prep.delete(logId);
      setConfirmDeleteId(null);
      toast.success(t('common.delete'));
      await loadPrep(selectedDate);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="lg:max-w-[780px]">
      {/* Hidden native date picker triggered by "12月 ⌄" subtitle */}
      <input
        ref={dateInputRef}
        type="date"
        max={effectiveToday}
        value={selectedDate}
        onChange={(e) => setSafeDate(e.target.value)}
        aria-label={t('create.date')}
        className="pointer-events-none fixed opacity-0"
        tabIndex={-1}
      />

      {/* Header: 备菜 12月 ⌄  ([+] hidden when empty so ONLY ONE primary action exists, shots/03.png!) */}
      <PageHeader
        title={t('prep.title')}
        subtitle={
          <button
            type="button"
            onClick={openDatePicker}
            className="inline-flex cursor-pointer items-center gap-0.5 text-[14px] text-ink-muted hover:text-ink"
          >
            <span>{formatMonthLabel(selectedDate, locale)}</span>
            <ChevronDownMini />
          </button>
        }
        right={
          !isEmpty ? (
            <>
              <button
                type="button"
                aria-label={t('prep.add')}
                onClick={openCreate}
                className="relative inline-flex size-10 cursor-pointer items-center justify-center rounded-full bg-surface-muted text-ink transition-transform duration-150 hover:bg-surface-hover active:scale-[0.95] after:absolute after:-inset-[3px] after:rounded-full focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] lg:hidden"
              >
                <PlusIcon size={22} strokeWidth={2} />
              </button>
              <button
                type="button"
                onClick={openCreate}
                className="hidden h-[44px] cursor-pointer items-center gap-1.5 rounded-[14px] bg-action px-5 text-[15px] font-semibold text-action-fg transition-transform duration-150 hover:bg-action-hover active:scale-[0.97] lg:inline-flex"
              >
                <PlusIcon size={17} strokeWidth={2.2} />
                <span>{locale === 'en' ? 'Add prep' : '记一笔'}</span>
              </button>
            </>
          ) : undefined
        }
      />

      {/* 7-Day Horizontal Week Strip (shots/02.png & 03.png) */}
      <div className="flex items-center justify-between">
        {weekDays.map((d) => {
          const active = d.ymd === selectedDate;
          const isFuture = d.ymd > effectiveToday;
          return (
            <button
              key={d.ymd}
              type="button"
              disabled={isFuture}
              aria-current={active ? 'date' : undefined}
              onClick={() => setSafeDate(d.ymd)}
              className={cn(
                'flex w-[44px] cursor-pointer flex-col items-center gap-[7px] py-1 transition-opacity',
                'disabled:cursor-default disabled:opacity-60',
              )}
            >
              <span className="text-[13px] text-ink-muted">{d.weekday}</span>
              <strong
                className={cn(
                  'grid size-[36px] place-items-center rounded-full text-[16px] font-semibold transition-colors',
                  active ? 'bg-action text-action-fg' : 'border border-hairline text-ink hover:bg-surface-muted',
                )}
              >
                {d.dayNum}
              </strong>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="mt-7 space-y-5">
          <Skeleton className="h-[124px] w-full rounded-[22px]" />
          <Skeleton className="h-[54px] w-full rounded-[12px]" />
          <Skeleton className="h-[54px] w-full rounded-[12px]" />
        </div>
      ) : error || !data ? (
        <EmptyState
          title={error || t('err.network')}
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadPrep(selectedDate)}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : (
        <>
          {/* Dominant Daily Spend Surface (51px integer + 33px muted fraction, right weekly total) */}
          <section className="gc-receipt mt-5 flex flex-wrap items-start justify-between gap-3 rounded-t-[20px] bg-[var(--receipt)] px-5 pt-5 pb-7">
            <div>
              <span className="block text-[14px] text-[var(--receipt-muted)]">
                {selectedDate === effectiveToday
                  ? locale === 'en'
                    ? 'Today'
                    : '今日买菜'
                  : locale === 'en'
                    ? 'Day spend'
                    : '当日买菜'}
              </span>
              <div className="mt-1.5 flex items-baseline leading-[1.1] tracking-[-0.04em]">
                <span className="mr-1 text-[32px] font-semibold text-ink">¥</span>
                <span className="text-[51px] font-bold text-ink">{dayParts.whole}</span>
                <span className="text-[33px] font-semibold tracking-[-0.03em] text-[var(--receipt-frac)]">
                  .{dayParts.frac}
                </span>
              </div>
            </div>

            {dayParts.whole.length <= 3 && weekParts.full.length <= 7 && (
              <TomatoArt className="mt-5 hidden w-[clamp(50px,16vw,80px)] rotate-[11deg] self-end min-[374px]:block" />
            )}
            <div className="ml-auto text-right">
              <span className="block text-[14px] text-[var(--receipt-muted)]">
                {locale === 'en' ? 'This week' : '本周累计'}
              </span>
              <strong className="mt-2 block text-[19px] font-semibold text-ink">
                ¥{weekParts.full}
              </strong>
            </div>
          </section>

          {/* Empty State with Hand-Drawn GroceryBagArt & Single Primary Action (shots/03.png) */}
          {groupedLogs.length === 0 ? (
            <EmptyState
              className="mt-4 py-8"
              illustration={<GroceryBagArt className="w-[160px]" />}
              title={locale === 'en' ? 'No groceries logged today' : '今天还没记过食材'}
              description={
                locale === 'en'
                  ? 'Log items bought at the market or taken from the fridge.'
                  : '买来的、冰箱里拿的，都可以记在这里。'
              }
              action={
                <Button
                  variant="primary"
                  size="md"
                  leadingIcon={<PlusIcon size={18} strokeWidth={2.3} />}
                  onClick={openCreate}
                >
                  {locale === 'en' ? 'Add entry' : '记一笔'}
                </Button>
              }
            />
          ) : (
            /* Receipt-Style Flat List Grouped by Meal Slot (shots/02.png middle) */
            <div>
              {groupedLogs.map(({ meta, logs }) => (
                <section key={meta.key} className="mt-7">
                  {logs.map((log, idx) => {
                    const imgSrc = uploadUrl(log.imagePath);
                    const isConfirming = confirmDeleteId === log.id;

                    return (
                      <div key={log.id} className={idx > 0 ? 'mt-5' : undefined}>
                        {/* Slot Heading + Member Avatar & Quiet Actions */}
                        <div className="mb-1.5 flex min-h-[29px] items-center justify-between gap-2">
                          <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
                            {idx === 0 ? t(meta.labelKey) : ''}
                          </h2>

                          <div className="flex items-center gap-2.5 text-[14px] text-ink-muted">
                            {log.user && (
                              <span className="inline-flex items-center gap-1.5">
                                <Avatar
                                  name={log.user.name}
                                  avatarPath={log.user.avatarPath}
                                  size="xs"
                                  className="size-[26px] text-[12px]"
                                />
                                <span>{log.user.name}</span>
                              </span>
                            )}

                            {log.canEdit &&
                              (isConfirming ? (
                                <span className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    disabled={deletingId === log.id}
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="cursor-pointer text-[13px] text-ink-muted hover:text-ink"
                                  >
                                    {t('common.cancel')}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={deletingId === log.id}
                                    onClick={() => void handleDeleteLog(log.id)}
                                    className="cursor-pointer text-[13px] font-semibold text-danger"
                                  >
                                    {t('common.confirm')}
                                  </button>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openEdit(log)}
                                    className="cursor-pointer text-[13px] text-ink-muted hover:text-ink"
                                  >
                                    {locale === 'en' ? 'Edit' : '修改'}
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={t('common.delete')}
                                    onClick={() => setConfirmDeleteId(log.id)}
                                    className="cursor-pointer text-ink-muted hover:text-danger"
                                  >
                                    <Trash2Icon size={14} />
                                  </button>
                                </span>
                              ))}
                          </div>
                        </div>

                        {/* Flat Receipt Lines (53px rows, 1px dividers, right-aligned prices) */}
                        <ul className="divide-y divide-hairline pl-[1px]">
                          {log.items.map((it, itemIdx) => {
                            const priceParts =
                              it.priceCents != null && it.priceCents > 0
                                ? splitYuanParts(it.priceCents)
                                : null;
                            const fallbackLabel =
                              it.source === 'fridge'
                                ? locale === 'en'
                                  ? 'From fridge'
                                  : '冰箱取用'
                                : it.source === 'other'
                                  ? t('prep.src.other')
                                  : '';

                            return (
                              <li
                                key={it.id ?? `${log.id}-${itemIdx}`}
                                className="flex min-h-[52px] items-baseline justify-between gap-4 py-2"
                              >
                                <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                                  <span className="text-[16px] font-medium wrap-anywhere text-ink">
                                    {it.name}
                                  </span>
                                  {it.qty && (
                                    <span className="text-[13px] wrap-anywhere text-ink-muted">
                                      {it.qty}
                                    </span>
                                  )}
                                </div>
                                <span className="shrink-0 text-right tabular-nums">
                                  {priceParts ? (
                                    <span className="text-[17px] font-semibold text-ink">
                                      ¥ {priceParts.full}
                                    </span>
                                  ) : (
                                    <span className="text-[13px] text-ink-muted">
                                      {fallbackLabel}
                                    </span>
                                  )}
                                </span>
                              </li>
                            );
                          })}
                        </ul>

                        {/* Optional Note or Receipt Photo */}
                        {(log.note || imgSrc) && (
                          <div className="mt-2.5 flex flex-wrap items-center gap-3">
                            {log.note && (
                              <p className="text-[13px] leading-[19px] text-ink-muted">
                                {log.note}
                              </p>
                            )}
                            {imgSrc && (
                              <button
                                type="button"
                                onClick={() => setLightboxSrc(imgSrc)}
                                aria-label={t('photo.view')}
                                className="h-[72px] w-[96px] cursor-zoom-in overflow-hidden rounded-[14px] bg-surface-muted"
                              >
                                <img
                                  src={imgSrc}
                                  alt={t('prep.photo')}
                                  loading="lazy"
                                  className="size-full object-cover"
                                />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </section>
              ))}
            </div>
          )}
        </>
      )}

      <PrepFormSheet
        open={sheetOpen}
        date={selectedDate}
        log={editingLog}
        suggestions={data?.suggestions ?? []}
        onClose={() => setSheetOpen(false)}
        onSaved={() => loadPrep(selectedDate)}
      />

      <DialogSheet
        open={lightboxSrc !== null}
        onClose={() => setLightboxSrc(null)}
        title={t('prep.photo')}
        size="lg"
      >
        {lightboxSrc && (
          <img
            src={lightboxSrc}
            alt={t('prep.photo')}
            className="max-h-[68dvh] w-full rounded-[18px] bg-surface-muted object-contain"
          />
        )}
      </DialogSheet>
    </div>
  );
}
