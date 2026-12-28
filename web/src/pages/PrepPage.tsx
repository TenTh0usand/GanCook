import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { m, useReducedMotion } from 'motion/react';
import { PageHeader } from '@/components/AppShell';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PlusIcon,
  ShoppingBasketIcon,
  Trash2Icon,
  useIconHover,
} from '@/components/icons';
import { PrepFormSheet } from '@/components/prep/PrepFormSheet';
import {
  Avatar,
  AvatarStack,
  Badge,
  Button,
  Card,
  CardSkeleton,
  DialogSheet,
  EmptyState,
  Input,
  useToast,
  type BadgeTone,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { cn, formatCents, shiftDateYMD, uploadUrl } from '@/lib/format';
import { DURATIONS, EASINGS } from '@/lib/motion';
import { MEAL_TYPES } from '@/lib/roles';
import type { MealType, PrepData, PrepLogItem, PrepSource } from '@/lib/types';

const SOURCE_TONE: Record<PrepSource, BadgeTone> = {
  bought: 'prep',
  fridge: 'info',
  other: 'neutral',
};

export default function PrepPage() {
  const { today } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();
  const reduceMotion = useReducedMotion();
  const addBtnHover = useIconHover<HTMLButtonElement>();

  const [selectedDate, setSelectedDate] = useState<string>(today);
  const [data, setData] = useState<PrepData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Single lifted PrepFormSheet
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingLog, setEditingLog] = useState<PrepLogItem | null>(null);

  // Quick inline delete confirm & photo lightbox preview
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
  const yesterday = shiftDateYMD(effectiveToday, -1);
  const canGoNext = selectedDate < effectiveToday;

  const setSafeDate = (next: string) => {
    if (!next) return;
    setSelectedDate(next > effectiveToday ? effectiveToday : next);
  };

  const groupedLogs = useMemo(() => {
    const logs = data?.logs ?? [];
    const map = new Map<MealType, PrepLogItem[]>();
    for (const log of logs) {
      const list = map.get(log.slot) ?? [];
      list.push(log);
      map.set(log.slot, list);
    }
    return MEAL_TYPES.filter((m) => (map.get(m.key)?.length ?? 0) > 0).map((m) => {
      const slotLogs = map.get(m.key) ?? [];
      let slotCents = 0;
      for (const l of slotLogs) {
        for (const it of l.items) {
          if (it.priceCents != null) slotCents += it.priceCents;
        }
      }
      return { meta: m, logs: slotLogs, slotCents };
    });
  }, [data]);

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
    <div className="space-y-4">
      <PageHeader
        title={t('prep.title')}
        subtitle={t('prep.sub')}
        right={
          <Button
            variant="primary"
            size="sm"
            leadingIcon={
              <PlusIcon ref={addBtnHover.ref} size={15} strokeWidth={2.2} />
            }
            onClick={openCreate}
            {...addBtnHover.triggerProps}
          >
            {t('prep.add')}
          </Button>
        }
      />

      {/* Date Switcher (capped at today) */}
      <Card padding="sm" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {[
              { label: t('date.today'), val: effectiveToday },
              { label: t('date.yesterday'), val: yesterday },
            ].map((opt) => {
              const active = selectedDate === opt.val;
              return (
                <button
                  key={opt.val}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSafeDate(opt.val)}
                  className={cn(
                    'min-h-[36px] cursor-pointer select-none rounded-full border px-3 text-xs font-semibold',
                    'transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                    active
                      ? 'border-transparent bg-action text-action-fg'
                      : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setSafeDate(shiftDateYMD(selectedDate, -1))}
              aria-label={t('photo.prev')}
              className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-ink-secondary transition-colors duration-150 hover:bg-surface-muted hover:text-ink active:scale-[0.95]"
            >
              <ChevronLeftIcon size={18} />
            </button>

            <Input
              type="date"
              max={effectiveToday}
              value={selectedDate}
              onChange={(e) => setSafeDate(e.target.value)}
              aria-label={t('create.date')}
              className="min-h-[36px] w-[134px] px-2.5 font-mono text-xs tabular-nums"
            />

            <button
              type="button"
              disabled={!canGoNext}
              onClick={() => setSafeDate(shiftDateYMD(selectedDate, 1))}
              aria-label={t('photo.next')}
              className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-ink-secondary transition-colors duration-150 hover:bg-surface-muted hover:text-ink active:scale-[0.95] disabled:cursor-not-allowed disabled:opacity-35"
            >
              <ChevronRightIcon size={18} />
            </button>
          </div>
        </div>
      </Card>

      {loading ? (
        <div className="space-y-3">
          <CardSkeleton rows={2} />
          <CardSkeleton rows={3} />
        </div>
      ) : error || !data ? (
        <EmptyState
          title={error || t('err.network')}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void loadPrep(selectedDate)}
            >
              {t('common.retry')}
            </Button>
          }
        />
      ) : (
        <>
          {/* Summary KPI Card with Concentric Icon Well */}
          <Card
            variant="tonal"
            padding="md"
            className="space-y-3.5 shadow-[var(--sheen-top),var(--shadow-elev-1)]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] border border-brand-wash-border bg-surface text-brand-text shadow-[var(--sheen-top)]">
                  <ShoppingBasketIcon size={19} duotone />
                </span>
                <div className="min-w-0">
                  <span className="block text-xs font-semibold text-brand-wash-fg">
                    {selectedDate === effectiveToday
                      ? locale === 'en'
                        ? "Today's spend"
                        : '今日买菜花费'
                      : locale === 'en'
                        ? 'Day spend'
                        : '当日买菜花费'}
                  </span>
                  <p className="mt-0.5 font-mono text-[26px] font-bold leading-none tracking-[-0.02em] tabular-nums text-ink">
                    ¥{formatCents(data.daySpentCents)}
                  </p>
                </div>
              </div>

              <Badge
                tone="prep"
                size="md"
                className="shrink-0 font-mono tabular-nums shadow-[var(--sheen-top)]"
              >
                {t('prep.weekSpend', { n: formatCents(data.weekSpentCents) })}
              </Badge>
            </div>

            <div className="flex items-center gap-2.5 border-t border-brand-wash-border/70 pt-2.5">
              <span className="shrink-0 text-xs font-medium text-brand-wash-fg">
                {t('prep.whoToday')}
              </span>
              <div
                className="h-px flex-1 bg-brand-wash-border/60"
                aria-hidden="true"
              />
              {data.prepMembers.length > 0 ? (
                <div className="flex shrink-0 items-center gap-2">
                  <AvatarStack users={data.prepMembers} size="sm" max={5} />
                  <span className="max-w-[120px] truncate text-xs font-semibold text-ink">
                    {data.prepMembers.map((m) => m.name).join(t('common.listSep'))}
                  </span>
                </div>
              ) : (
                <span className="shrink-0 text-xs text-ink-muted">
                  {t('prep.nobody')}
                </span>
              )}
            </div>
          </Card>

          {/* Meal-Slot Grouped Prep Logs */}
          {groupedLogs.length === 0 ? (
            <EmptyState
              icon={<ShoppingBasketIcon size={22} duotone />}
              title={t('prep.empty')}
              description={t('prep.footer')}
              action={
                <Button
                  variant="primary"
                  leadingIcon={<PlusIcon size={16} />}
                  onClick={openCreate}
                >
                  {t('prep.add')}
                </Button>
              }
            />
          ) : (
            <div className="space-y-5">
              {groupedLogs.map(({ meta, logs, slotCents }) => (
                <section key={meta.key} className="space-y-2.5">
                  {/* Editorial Section Rule Header */}
                  <div className="flex items-center gap-2.5 px-0.5">
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span className="text-base leading-none" aria-hidden="true">
                        {meta.emoji}
                      </span>
                      <h2 className="text-sm font-bold text-ink">
                        {t(meta.labelKey)}
                      </h2>
                      <span className="rounded-full bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none tabular-nums text-ink-muted">
                        {logs.length}
                      </span>
                    </div>
                    <div
                      className="h-px flex-1 bg-hairline-soft"
                      aria-hidden="true"
                    />
                    {slotCents > 0 && (
                      <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-role-prep">
                        ¥{formatCents(slotCents)}
                      </span>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    {logs.map((log, logIdx) => {
                      const imgSrc = uploadUrl(log.imagePath);
                      const isConfirming = confirmDeleteId === log.id;
                      const logCents = log.items.reduce(
                        (sum, it) => sum + (it.priceCents ?? 0),
                        0,
                      );

                      return (
                        <m.div
                          key={log.id}
                          initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{
                            duration: DURATIONS.fast,
                            delay: Math.min(logIdx * 0.04, 0.16),
                            ease: EASINGS.out,
                          }}
                        >
                          <Card
                            padding="md"
                            className="gc-lift space-y-3 transition-[box-shadow,transform] duration-150 ease-[var(--ease-out)] hover:shadow-[var(--shadow-elev-hover)]"
                          >
                            {/* Card Header: Member + Spend + Edit / Delete */}
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                {log.user && (
                                  <Avatar
                                    name={log.user.name}
                                    avatarPath={log.user.avatarPath}
                                    size="xs"
                                  />
                                )}
                                <span className="truncate text-sm font-semibold text-ink">
                                  {log.user?.name || t('prep.title')}
                                </span>
                                {logCents > 0 && (
                                  <span className="shrink-0 rounded-md bg-role-prep-bg px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-role-prep">
                                    ¥{formatCents(logCents)}
                                  </span>
                                )}
                              </div>

                              {log.canEdit && (
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {isConfirming ? (
                                    <>
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        disabled={deletingId === log.id}
                                        onClick={() => setConfirmDeleteId(null)}
                                      >
                                        {t('common.cancel')}
                                      </Button>
                                      <Button
                                        variant="danger"
                                        size="sm"
                                        loading={deletingId === log.id}
                                        onClick={() => void handleDeleteLog(log.id)}
                                      >
                                        {t('common.confirm')}
                                      </Button>
                                    </>
                                  ) : (
                                    <>
                                      <Button
                                        variant="secondary"
                                        size="sm"
                                        onClick={() => openEdit(log)}
                                      >
                                        {locale === 'en' ? 'Edit' : '修改'}
                                      </Button>
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteId(log.id)}
                                        aria-label={t('common.delete')}
                                        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-danger-bg hover:text-danger"
                                      >
                                        <Trash2Icon size={15} />
                                      </button>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>

                            {/* Ingredient Items */}
                            <ul className="divide-y divide-hairline-soft rounded-xl border border-hairline-soft bg-surface-muted/35 px-3">
                              {log.items.map((it, idx) => (
                                <li
                                  key={it.id ?? `${log.id}-${idx}`}
                                  className="flex min-h-[38px] items-center justify-between gap-2 py-2 text-sm"
                                >
                                  <div className="flex min-w-0 items-center gap-2">
                                    <Badge
                                      tone={SOURCE_TONE[it.source]}
                                      size="xs"
                                      shape="tag"
                                    >
                                      {t(`prep.src.${it.source}`)}
                                    </Badge>
                                    <span className="truncate font-medium text-ink">
                                      {it.name}
                                    </span>
                                    {it.qty && (
                                      <span className="shrink-0 font-mono text-xs tabular-nums text-ink-muted">
                                        {it.qty}
                                      </span>
                                    )}
                                  </div>

                                  {it.priceCents != null && (
                                    <span className="min-w-[52px] shrink-0 text-right font-mono text-xs font-semibold tabular-nums text-ink">
                                      ¥{formatCents(it.priceCents)}
                                    </span>
                                  )}
                                </li>
                              ))}
                            </ul>

                            {/* Optional Note */}
                            {log.note && (
                              <p className="rounded-xl bg-surface-muted/60 px-3 py-2 text-xs leading-relaxed text-ink-body">
                                {t('prep.noteShow', { s: log.note })}
                              </p>
                            )}

                            {/* Optional Photo Thumbnail -> Lightbox */}
                            {imgSrc && (
                              <div>
                                <button
                                  type="button"
                                  onClick={() => setLightboxSrc(imgSrc)}
                                  aria-label={t('photo.view')}
                                  className="group relative block h-28 w-40 cursor-zoom-in overflow-hidden rounded-xl transition-transform duration-150 active:scale-[0.98]"
                                >
                                  <img
                                    src={imgSrc}
                                    alt={t('prep.photo')}
                                    loading="lazy"
                                    className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                                  />
                                </button>
                              </div>
                            )}
                          </Card>
                        </m.div>
                      );
                    })}
                  </div>
                </section>
              ))}

              <p className="px-1 pt-1 text-center text-xs leading-relaxed text-ink-muted">
                {t('prep.footer')}
              </p>
            </div>
          )}
        </>
      )}

      {/* Single Lifted PrepFormSheet */}
      <PrepFormSheet
        open={sheetOpen}
        date={selectedDate}
        log={editingLog}
        suggestions={data?.suggestions ?? []}
        onClose={() => setSheetOpen(false)}
        onSaved={() => loadPrep(selectedDate)}
      />

      {/* Lightweight Photo Lightbox */}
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
            className="max-h-[68dvh] w-full rounded-xl object-contain bg-surface-muted outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
          />
        )}
      </DialogSheet>
    </div>
  );
}
