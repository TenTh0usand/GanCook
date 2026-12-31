import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m, useIsPresent } from 'motion/react';
import {
  PlusIcon,
  Trash2Icon,
  XIcon,
} from '@/components/icons';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
import {
  Badge,
  Button,
  DialogSheet,
  FieldLabel,
  Input,
  PhotoPickerPair,
  Textarea,
  useToast,
} from '@/components/ui';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import {
  compressImage,
  isUnsupportedContainerImage,
  tryTranscodeStillToJpeg,
} from '@/lib/compress-image';
import { cn, formatCents, uid, uploadUrl } from '@/lib/format';
import { guessMealType, MEAL_TYPE_MAP, MEAL_TYPES, PREP_SOURCES } from '@/lib/roles';
import type { MealType, PrepItemEntry, PrepLogItem, PrepSource } from '@/lib/types';

export interface PrepFormSheetProps {
  open: boolean;
  date: string;
  log: PrepLogItem | null;
  suggestions: string[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

interface DraftPrepRow {
  key: string;
  name: string;
  source: PrepSource;
  qty: string;
  priceText: string;
}

function makeEmptyRow(): DraftPrepRow {
  return {
    key: uid('prep-row'),
    name: '',
    source: 'bought',
    qty: '',
    priceText: '',
  };
}

function parseLoosePriceCents(raw: string): number | null {
  const cleaned = raw.trim().replace(/[¥￥,\s]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function PrepDeleteConfirmGuard({
  label,
  cancelLabel,
  confirmLabel,
  deleting,
  onCancel,
  onConfirm,
}: {
  label: string;
  cancelLabel: string;
  confirmLabel: string;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isPresent = useIsPresent();
  const ref = useRef<HTMLDivElement>(null);
  const locked = !isPresent || deleting;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el) el.inert = !isPresent;
  }, [isPresent]);

  return (
    <div
      ref={ref}
      className={cn('flex flex-wrap items-center gap-2', !isPresent && 'pointer-events-none')}
    >
      <Badge tone="danger" size="sm">
        {label}
      </Badge>
      <Button
        variant="secondary"
        size="md"
        disabled={locked}
        onClick={onCancel}
      >
        {cancelLabel}
      </Button>
      <Button
        variant="danger"
        size="md"
        disabled={!isPresent}
        loading={deleting}
        onClick={onConfirm}
      >
        {confirmLabel}
      </Button>
    </div>
  );
}

export function PrepFormSheet({
  open,
  date,
  log,
  suggestions,
  onClose,
  onSaved,
}: PrepFormSheetProps) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const reduce = useLiveReducedMotion();

  const isEdit = log !== null;

  const [slot, setSlot] = useState<MealType>('dinner');
  const [rows, setRows] = useState<DraftPrepRow[]>([makeEmptyRow()]);
  const [note, setNote] = useState('');

  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [compressing, setCompressing] = useState(false);

  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const confirmDeleteRef = useRef(false);
  const deletingRef = useRef(false);
  const restoreFocusRef = useRef(false);
  const deleteTriggerRef = useRef<HTMLButtonElement>(null);

  const openConfirmDelete = () => {
    restoreFocusRef.current = false;
    confirmDeleteRef.current = true;
    setConfirmDelete(true);
  };

  const cancelConfirmDelete = () => {
    confirmDeleteRef.current = false;
    restoreFocusRef.current = true;
    setConfirmDelete(false);
  };

  useEffect(() => {
    if (!open) return;
    if (log) {
      setSlot(log.slot);
      setRows(
        log.items.length > 0
          ? log.items.map((it) => ({
              key: it.id || uid('prep-row'),
              name: it.name,
              source: it.source,
              qty: it.qty ?? '',
              priceText: it.priceCents != null ? formatCents(it.priceCents) : '',
            }))
          : [makeEmptyRow()],
      );
      setNote(log.note ?? '');
    } else {
      const now = new Date();
      setSlot(guessMealType(now.getHours(), now.getMinutes()));
      setRows([makeEmptyRow()]);
      setNote('');
    }
    setPickedFile(null);
    setRemoveImage(false);
    setCompressing(false);
    setSaving(false);
    confirmDeleteRef.current = false;
    deletingRef.current = false;
    setConfirmDelete(false);
    setDeleting(false);
  }, [open, log]);

  useEffect(() => {
    if (!pickedFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(pickedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pickedFile]);

  const runningTotalCents = useMemo(() => {
    let sum = 0;
    for (const r of rows) {
      if (!r.name.trim()) continue;
      const c = parseLoosePriceCents(r.priceText);
      if (c != null) sum += c;
    }
    return sum;
  }, [rows]);

  const usedNames = useMemo(
    () => new Set(rows.map((r) => r.name.trim().toLowerCase()).filter(Boolean)),
    [rows],
  );

  const availableSuggestions = useMemo(
    () =>
      suggestions
        .filter((s) => !usedNames.has(s.trim().toLowerCase()))
        .slice(0, 14),
    [suggestions, usedNames],
  );

  const updateRow = (key: string, patch: Partial<DraftPrepRow>) => {
    setRows((prev) =>
      prev.map((r) => (r.key === key ? { ...r, ...patch } : r)),
    );
  };

  const removeRow = (key: string) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.key !== key);
      return next.length > 0 ? next : [makeEmptyRow()];
    });
  };

  const addRow = () => {
    setRows((prev) => [...prev, makeEmptyRow()]);
  };

  const applySuggestion = (name: string) => {
    setRows((prev) => {
      const emptyIdx = prev.findIndex((r) => !r.name.trim());
      if (emptyIdx >= 0) {
        return prev.map((r, i) => (i === emptyIdx ? { ...r, name } : r));
      }
      return [...prev, { ...makeEmptyRow(), name }];
    });
  };

  const handlePickFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setCompressing(true);
    try {
      let source = file;
      if (isUnsupportedContainerImage(file)) {
        const transcoded = await tryTranscodeStillToJpeg(file);
        if (!transcoded) {
          toast.error(
            locale === 'en'
              ? 'HEIC/HEIF/AVIF originals are not supported directly. Please convert to JPG or PNG first.'
              : '暂不支持直接上传 HEIC/HEIF/AVIF 原图，请先转为 JPG/PNG 后再上传。',
          );
          return;
        }
        source = transcoded;
      }
      const compressed = await compressImage(source, {
        maxSide: 1280,
        preset: 'dish',
        preserveMotionPhoto: false,
      });
      setPickedFile(compressed);
      setRemoveImage(false);
    } catch {
      toast.error(t('photo.err.BAD_FILE'));
    } finally {
      setCompressing(false);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (saving || compressing || deleting) return;

    const cleanItems: PrepItemEntry[] = [];
    for (const r of rows) {
      const cleanName = r.name.trim();
      if (!cleanName) continue;
      cleanItems.push({
        name: cleanName,
        source: r.source,
        qty: r.qty.trim() || null,
        priceCents: parseLoosePriceCents(r.priceText),
      });
    }

    if (cleanItems.length === 0) {
      toast.error(t('err.prepNeedItem'));
      return;
    }

    setSaving(true);
    try {
      if (isEdit && log) {
        await api.prep.update(log.id, {
          date: log.date,
          slot,
          note: note.trim(),
          items: cleanItems,
          image: pickedFile,
          removeImage: removeImage && !pickedFile,
        });
      } else {
        await api.prep.create({
          date,
          slot,
          note: note.trim() || undefined,
          items: cleanItems,
          image: pickedFile,
        });
      }
      toast.success(t('common.saved'));
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!log || !confirmDeleteRef.current || deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      await api.prep.delete(log.id);
      confirmDeleteRef.current = false;
      toast.success(t('common.delete'));
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const existingPhotoUrl = !removeImage ? uploadUrl(log?.imagePath) : null;
  const shownPhotoUrl = previewUrl ?? existingPhotoUrl;
  const busy = saving || compressing || deleting;

  return (
    <DialogSheet
      open={open}
      onClose={onClose}
      title={isEdit ? t('prep.editTitle') : t('prep.addTitle')}
      description={`${date} · ${t(MEAL_TYPE_MAP[slot].labelKey)}`}
      size="lg"
      dismissible={!busy}
      footer={
        <div className="flex items-center justify-between gap-2.5">
          {runningTotalCents > 0 ? (
            <span className="font-mono text-sm font-bold tabular-nums text-role-prep">
              {t('prep.total', { n: formatCents(runningTotalCents) })}
            </span>
          ) : (
            <Button
              variant="secondary"
              onClick={onClose}
              disabled={busy}
              className="flex-1"
            >
              {t('common.cancel')}
            </Button>
          )}
          <Button
            variant="primary"
            loading={saving}
            disabled={compressing || deleting}
            onClick={() => void handleSubmit()}
            className={runningTotalCents > 0 ? 'min-w-[140px]' : 'flex-[1.6]'}
          >
            {isEdit ? t('common.save') : t('prep.submit')}
          </Button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Meal Slot Selector */}
        <div>
          <FieldLabel>{t('create.mealType')}</FieldLabel>
          <div className="grid grid-cols-5 gap-1.5">
            {MEAL_TYPES.map((m) => {
              const active = slot === m.key;
              return (
                <button
                  key={m.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSlot(m.key)}
                  className={cn(
                    'flex min-h-[50px] cursor-pointer select-none flex-col items-center justify-center gap-0.5 rounded-xl border px-1 py-1.5 text-xs font-semibold',
                    'transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                    active
                      ? 'border-[var(--role-prep-border)] bg-role-prep-bg text-role-prep'
                      : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                  )}
                >
                  <span className="text-base leading-none" aria-hidden="true">
                    {m.emoji}
                  </span>
                  <span className="leading-none">{t(m.labelKey)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Recent Suggestions Autocomplete Chips */}
        {availableSuggestions.length > 0 && (
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-ink-muted">
              {locale === 'en' ? 'Quick pick recent ingredients' : '常用食材快捷填入'}
            </span>
            <div className="gc-scroll-x gc-scroll-x-fade gap-1.5 pb-0.5">
              {availableSuggestions.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => applySuggestion(item)}
                  className="inline-flex h-8 shrink-0 cursor-pointer select-none items-center gap-1 rounded-full border border-hairline bg-surface px-2.5 text-xs font-medium text-ink-secondary transition-[border-color,background-color,transform] duration-150 hover:border-hairline-strong hover:text-ink active:scale-[0.95]"
                >
                  <PlusIcon size={12} />
                  {item}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Dynamic Ingredient Rows */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <FieldLabel className="mb-0">{t('prep.items')}</FieldLabel>
            {runningTotalCents > 0 && (
              <span className="font-mono text-xs font-semibold tabular-nums text-role-prep">
                {t('prep.total', { n: formatCents(runningTotalCents) })}
              </span>
            )}
          </div>

          <div className="space-y-2.5">
            <AnimatePresence initial={false}>
              {rows.map((row, idx) => (
                <m.div
                  key={row.key}
                  initial={reduce ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={
                    reduce
                      ? { duration: 0.08 }
                      : { duration: 0.15, ease: EASINGS.out }
                  }
                  className="space-y-2 rounded-2xl border border-hairline bg-surface-muted/40 p-2.5"
                >
                <div className="flex items-center gap-2">
                  <Input
                    type="text"
                    maxLength={30}
                    value={row.name}
                    onChange={(e) => updateRow(row.key, { name: e.target.value })}
                    placeholder={idx === 0 ? t('prep.namePh') : t('prep.namePh2')}
                    aria-label={t('prep.namePh')}
                    className="min-w-0 flex-1"
                  />
                  {rows.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeRow(row.key)}
                      aria-label={t('common.delete')}
                      className="inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-danger-bg hover:text-danger"
                    >
                      <XIcon size={16} />
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Source segmented mini-pills */}
                  <div className="inline-flex items-center gap-1 rounded-lg bg-surface p-0.5 border border-hairline">
                    {PREP_SOURCES.map((src) => {
                      const active = row.source === src.key;
                      return (
                        <button
                          key={src.key}
                          type="button"
                          aria-pressed={active}
                          onClick={() => updateRow(row.key, { source: src.key })}
                          className={cn(
                            'h-8 cursor-pointer select-none rounded-md px-2 text-xs font-semibold transition-colors duration-150',
                            active
                              ? src.key === 'bought'
                                ? 'bg-role-prep-bg text-role-prep'
                                : src.key === 'fridge'
                                  ? 'bg-info-bg text-info'
                                  : 'bg-surface-muted text-ink'
                              : 'text-ink-muted hover:text-ink',
                          )}
                        >
                          {t(src.labelKey)}
                        </button>
                      );
                    })}
                  </div>

                  {/* Qty */}
                  <Input
                    type="text"
                    maxLength={20}
                    value={row.qty}
                    onChange={(e) => updateRow(row.key, { qty: e.target.value })}
                    placeholder={t('prep.qtyPh')}
                    aria-label={t('prep.qtyPh')}
                    className="min-h-[36px] min-w-[78px] flex-1 px-2.5 text-sm"
                  />

                  {/* Loose Price Input */}
                  <div className="relative w-[96px] shrink-0">
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute start-2.5 top-1/2 -translate-y-1/2 font-mono text-xs font-semibold text-ink-muted"
                    >
                      ¥
                    </span>
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={row.priceText}
                      onChange={(e) =>
                        updateRow(row.key, { priceText: e.target.value })
                      }
                      placeholder="0"
                      aria-label="Price"
                      className="min-h-[36px] ps-6 pe-2 font-mono text-sm tabular-nums"
                    />
                  </div>
                </div>
                </m.div>
              ))}
            </AnimatePresence>
          </div>

          <Button
            variant="secondary"
            size="sm"
            fullWidth
            leadingIcon={<PlusIcon size={15} />}
            onClick={addRow}
          >
            {t('prep.addItem')}
          </Button>
        </div>

        {/* Note */}
        <div>
          <FieldLabel htmlFor="prep-form-note">{t('prep.note')}</FieldLabel>
          <Textarea
            id="prep-form-note"
            rows={2}
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('prep.notePh')}
          />
        </div>

        {/* Optional Photo */}
        <div className="space-y-2">
          <FieldLabel hint={t('prep.photoHint')}>{t('prep.photo')}</FieldLabel>
          {shownPhotoUrl && (
            <div className="relative h-36 w-full overflow-hidden rounded-xl border border-hairline bg-surface-muted">
              <img
                src={shownPhotoUrl}
                alt={t('prep.photo')}
                className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
              />
              <button
                type="button"
                onClick={() => {
                  if (pickedFile) {
                    setPickedFile(null);
                  } else {
                    setRemoveImage(true);
                  }
                }}
                aria-label={t('prep.photoRemove')}
                className="absolute end-2 top-2 inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-hero-dark/75 text-[var(--ink-on-dark)] backdrop-blur-sm"
              >
                <XIcon size={15} />
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <PhotoPickerPair
              onFiles={(files) => void handlePickFiles(files)}
              disabled={busy}
            />
            {compressing && (
              <span className="text-xs font-medium text-ink-muted">
                {t('photo.compressing')}…
              </span>
            )}
          </div>
        </div>

        {/* Delete Existing Log */}
        {isEdit && log && (
          <div className="border-t border-hairline pt-3">
            <AnimatePresence mode="wait" initial={false}>
              {!confirmDelete ? (
                <m.div
                  key="del-trigger"
                  initial={reduce ? false : { opacity: 0, y: 3 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, y: -3 }}
                  transition={reduce ? { duration: 0.08 } : { duration: 0.14, ease: EASINGS.exit }}
                >
                  <Button
                    ref={(el) => {
                      deleteTriggerRef.current = el;
                      if (el && restoreFocusRef.current) {
                        restoreFocusRef.current = false;
                        el.focus({ preventScroll: true });
                      }
                    }}
                    variant="danger"
                    size="md"
                    disabled={busy}
                    leadingIcon={<Trash2Icon size={14} />}
                    onClick={openConfirmDelete}
                  >
                    {t('prep.delete')}
                  </Button>
                </m.div>
              ) : (
                <m.div
                  key="del-confirm"
                  initial={reduce ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, y: -3 }}
                  transition={reduce ? { duration: 0.08 } : { duration: 0.18, ease: EASINGS.out }}
                >
                  <PrepDeleteConfirmGuard
                    label={t('prep.deleteConfirm')}
                    cancelLabel={t('common.cancel')}
                    confirmLabel={t('common.confirm')}
                    deleting={deleting}
                    onCancel={cancelConfirmDelete}
                    onConfirm={() => void handleDelete()}
                  />
                </m.div>
              )}
            </AnimatePresence>
          </div>
        )}
      </form>
    </DialogSheet>
  );
}
