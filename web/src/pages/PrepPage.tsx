import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, m, useIsPresent } from 'motion/react';
import { PageHeader } from '@/components/AppShell';
import { ChevronDownIcon, PlusIcon, Trash2Icon, useIconHover } from '@/components/icons';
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
import { classifyPurchase, useFridge } from '@/context/FridgeContext';
import { useI18n } from '@/i18n';
import { PurchaseIntake, prepRoutes, type Purchase } from '@/kit/fridge';
import { SectionNav } from '@/kit/menu';
import { api } from '@/lib/api';
import { cn, shiftDateYMD, uploadUrl } from '@/lib/format';
import { EASINGS, SPRINGS, useLiveReducedMotion } from '@/lib/motion';
import { MEAL_TYPES } from '@/lib/roles';
import type { MealType, PrepData, PrepLogItem } from '@/lib/types';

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

function PrepInlineConfirmGuard({
  logId,
  deleting,
  reduce,
  cancelLabel,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  logId: string;
  deleting: boolean;
  reduce: boolean;
  cancelLabel: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isPresent = useIsPresent();
  const ref = useRef<HTMLSpanElement>(null);
  const locked = !isPresent || deleting;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el) el.inert = !isPresent;
  }, [isPresent]);

  return (
    <span
      ref={ref}
      className={cn('inline-flex items-center gap-1', !isPresent && 'pointer-events-none')}
    >
      <button
        type="button"
        data-prep-log-cancel={logId}
        disabled={locked}
        onClick={onCancel}
        className="group/plc -my-2 inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full px-2 text-[13px] text-ink-muted transition-colors hover:text-ink disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
      >
        <span
          data-press-inner="true"
          className={cn(
            'inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)]',
            !reduce && 'group-active/plc:scale-[0.94] motion-reduce:group-active/plc:scale-100',
          )}
        >
          {cancelLabel}
        </span>
      </button>
      <button
        type="button"
        data-prep-log-confirm={logId}
        disabled={locked}
        onClick={onConfirm}
        className="group/plok -my-2 -mr-2 inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full px-2 text-[13px] font-semibold text-danger transition-colors hover:bg-danger-bg disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
      >
        <span
          data-press-inner="true"
          className={cn(
            'inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)]',
            !reduce && 'group-active/plok:scale-[0.94] motion-reduce:group-active/plok:scale-100',
          )}
        >
          {confirmLabel}
        </span>
      </button>
    </span>
  );
}

export default function PrepPage() {
  const navigate = useNavigate();
  const { today } = useApp();
  const { locale, t } = useI18n();
  const { session, appearance, stockedPurchaseIds, intake } = useFridge();
  const toast = useToast();
  const reduce = useLiveReducedMotion();
  const mobPlus = useIconHover<HTMLButtonElement>();
  const deskPlus = useIconHover<HTMLButtonElement>();
  const dateInputRef = useRef<HTMLInputElement>(null);

  const [selectedDate, setSelectedDate] = useState<string>(today);
  const [data, setData] = useState<PrepData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<PrepLogItem | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const confirmDeleteIdRef = useRef<string | null>(null);
  const deletingIdRef = useRef(false);
  const restoreFocusLogIdRef = useRef<string | null>(null);
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  const openConfirmDeleteLog = (logId: string) => {
    restoreFocusLogIdRef.current = null;
    confirmDeleteIdRef.current = logId;
    setConfirmDeleteId(logId);
  };

  const cancelConfirmDeleteLog = () => {
    const prevId = confirmDeleteIdRef.current;
    confirmDeleteIdRef.current = null;
    restoreFocusLogIdRef.current = prevId;
    setConfirmDeleteId(null);
  };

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

  const boughtPurchases = useMemo<Purchase[]>(() => {
    if (!data) return [];
    return data.logs.flatMap((log) =>
      log.items.flatMap((it, idx) => {
        if (it.source !== 'bought') return [];
        const stableKey = it.id || `${idx}:${it.name}`;
        const purchaseId = JSON.stringify([log.id, stableKey]);
        const meta = classifyPurchase(it.name, log.date);
        return [
          {
            purchaseId,
            name: it.name,
            quantity: it.qty?.trim() || '1 份',
            sourcePrepDate: log.date,
            boughtAt: log.date,
            category: meta.category,
            zone: meta.zone,
            stickerKey: meta.stickerKey,
            expiresAt: meta.expiresAt,
            stocked: stockedPurchaseIds.has(purchaseId),
          },
        ];
      }),
    );
  }, [data, stockedPurchaseIds]);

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
    if (confirmDeleteIdRef.current !== logId || deletingIdRef.current) return;
    deletingIdRef.current = true;
    setDeletingId(logId);
    try {
      await api.prep.delete(logId);
      confirmDeleteIdRef.current = null;
      setConfirmDeleteId(null);
      toast.success(t('common.delete'));
      await loadPrep(selectedDate);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      deletingIdRef.current = false;
      setDeletingId(null);
    }
  };

  return (
    <div className="lg:max-w-[780px] [--fk-bottom:92px] lg:[--fk-bottom:16px]">
      <div className="mb-3 lg:hidden">
        <SectionNav
          section="prep"
          variant="inline"
          value="prep"
          onChange={(next) =>
            navigate(next === 'fridge' ? prepRoutes.fridge : prepRoutes.prep)
          }
        />
      </div>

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
            <ChevronDownIcon size={14} strokeWidth={2} />
          </button>
        }
        right={
          !isEmpty ? (
            <>
              <button
                type="button"
                aria-label={t('prep.add')}
                {...mobPlus.activationProps}
                onClick={openCreate}
                className="group/pplus inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] lg:hidden"
              >
                <span
                  data-press-inner="true"
                  className="inline-flex size-10 items-center justify-center rounded-full bg-surface-muted transition-[transform,scale,background-color] duration-100 ease-[var(--ease-out)] group-hover/pplus:bg-surface-hover group-active/pplus:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/pplus:scale-100"
                >
                  <PlusIcon ref={mobPlus.ref} size={22} strokeWidth={2} />
                </span>
              </button>
              <button
                type="button"
                {...deskPlus.activationProps}
                onClick={openCreate}
                className="group/pplusd hidden h-[44px] cursor-pointer items-center rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] lg:inline-flex"
              >
                <span
                  data-press-inner="true"
                  className="inline-flex h-[44px] items-center gap-1.5 rounded-[14px] bg-action px-5 text-[15px] font-semibold text-action-fg transition-[transform,scale,background-color] duration-100 ease-[var(--ease-out)] group-hover/pplusd:bg-action-hover group-active/pplusd:scale-[0.97] motion-reduce:transition-none motion-reduce:group-active/pplusd:scale-100"
                >
                  <PlusIcon ref={deskPlus.ref} size={17} strokeWidth={2.2} />
                  <span>{locale === 'en' ? 'Add prep' : '记一笔'}</span>
                </span>
              </button>
            </>
          ) : undefined
        }
      />

      {/* 7-Day Horizontal Week Strip with independent LayoutGroup + layoutId slider (280ms) */}
      <LayoutGroup id="prep-week-strip">
        <div className="flex items-center justify-between" data-prep-week-strip="true">
          {weekDays.map((d) => {
            const active = d.ymd === selectedDate;
            const isFuture = d.ymd > effectiveToday;
            return (
              <button
                key={d.ymd}
                type="button"
                data-prep-day={d.ymd}
                disabled={isFuture}
                aria-current={active ? 'date' : undefined}
                onClick={() => setSafeDate(d.ymd)}
                className={cn(
                  'group/pday flex w-[44px] cursor-pointer flex-col items-center gap-[7px] py-1 transition-opacity',
                  'disabled:cursor-default disabled:opacity-60',
                )}
              >
                <span className="text-[13px] text-ink-muted">{d.weekday}</span>
                <strong
                  className={cn(
                    'relative grid size-[36px] place-items-center rounded-full text-[16px] font-semibold transition-colors',
                    active ? 'text-action-fg' : 'border border-hairline text-ink group-hover/pday:bg-surface-muted',
                  )}
                >
                  {active && (
                    <m.span
                      data-prep-day-pill="true"
                      layoutId="prep-active-day-pill"
                      transition={reduce ? { duration: 0 } : SPRINGS.snappy}
                      className="absolute inset-0 rounded-full bg-action"
                    />
                  )}
                  <span className="relative z-10">{d.dayNum}</span>
                </strong>
              </button>
            );
          })}
        </div>
      </LayoutGroup>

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

          {/* Empty State or Receipt-Style Flat List (150ms fade on date switch; amounts above stay completely static) */}
          <m.div
            key={`prep-list-${selectedDate}`}
            initial={reduce ? false : { opacity: 0.85, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduce ? { duration: 0 } : { duration: 0.15, ease: EASINGS.out }}
          >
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

                            {log.canEdit && (
                              <AnimatePresence mode="wait" initial={false}>
                                {isConfirming ? (
                                  <m.span
                                    key="confirm"
                                    initial={reduce ? { opacity: 0 } : { opacity: 0, x: 6 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    exit={reduce ? { opacity: 0 } : { opacity: 0, x: 6 }}
                                    transition={
                                      reduce
                                        ? { duration: 0.08 }
                                        : { duration: 0.14, ease: EASINGS.out }
                                    }
                                    className="inline-flex items-center"
                                  >
                                    <PrepInlineConfirmGuard
                                      logId={log.id}
                                      deleting={deletingId === log.id}
                                      reduce={reduce}
                                      cancelLabel={t('common.cancel')}
                                      confirmLabel={t('common.confirm')}
                                      onCancel={cancelConfirmDeleteLog}
                                      onConfirm={() => void handleDeleteLog(log.id)}
                                    />
                                  </m.span>
                                ) : (
                                  <m.span
                                    key="actions"
                                    initial={reduce ? { opacity: 0 } : { opacity: 0, x: -4 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    exit={reduce ? { opacity: 0 } : { opacity: 0, x: -4 }}
                                    transition={
                                      reduce
                                        ? { duration: 0.08 }
                                        : { duration: 0.14, ease: EASINGS.exit }
                                    }
                                    className="inline-flex items-center gap-0.5"
                                  >
                                    <button
                                      type="button"
                                      data-prep-log-edit={log.id}
                                      onClick={() => openEdit(log)}
                                      className="group/ple -my-2 inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full px-2 text-[13px] text-ink-muted transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
                                    >
                                      <span
                                        data-press-inner="true"
                                        className={cn(
                                          'inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)]',
                                          !reduce && 'group-active/ple:scale-[0.94] motion-reduce:group-active/ple:scale-100',
                                        )}
                                      >
                                        {locale === 'en' ? 'Edit' : '修改'}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      ref={(el) => {
                                        if (el && restoreFocusLogIdRef.current === log.id) {
                                          restoreFocusLogIdRef.current = null;
                                          el.focus({ preventScroll: true });
                                        }
                                      }}
                                      data-prep-log-delete={log.id}
                                      aria-label={t('common.delete')}
                                      onClick={() => openConfirmDeleteLog(log.id)}
                                      className="group/pld -my-2 -mr-2 inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-danger-bg/60 hover:text-danger focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
                                    >
                                      <span
                                        data-press-inner="true"
                                        className={cn(
                                          'inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)]',
                                          !reduce && 'group-active/pld:scale-[0.94] motion-reduce:group-active/pld:scale-100',
                                        )}
                                      >
                                        <Trash2Icon size={15} />
                                      </span>
                                    </button>
                                  </m.span>
                                )}
                              </AnimatePresence>
                            )}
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

              {/* Put Bought Prep Items Straight into Family Fridge */}
              {boughtPurchases.length > 0 && (
                <section
                  className="mt-8 border-t border-hairline pt-6"
                  data-prep-fridge-intake="true"
                >
                  <div className="mb-3 flex items-baseline justify-between gap-2">
                    <h2 className="text-[20px] font-bold leading-[27px] tracking-[-0.02em] text-ink">
                      {locale === 'en' ? 'Stock into fridge' : '买回来的食材放进冰箱'}
                    </h2>
                    <button
                      type="button"
                      onClick={() => navigate(prepRoutes.fridge)}
                      className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-end px-2 text-[14px] font-medium text-brand-text hover:opacity-80"
                    >
                      {locale === 'en' ? 'Open fridge' : '查看冰箱'}
                    </button>
                  </div>
                  <PurchaseIntake
                    {...appearance}
                    purchases={boughtPurchases}
                    session={session}
                    onIntake={intake}
                    onHome={() => navigate('/home')}
                  />
                </section>
              )}
            </div>
          )}
          </m.div>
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
