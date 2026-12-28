import React, { useEffect, useMemo, useState } from 'react';
import {
  ChefHatIcon,
  PlusIcon,
  Trash2Icon,
  UtensilsIcon,
  XIcon,
} from '@/components/icons';
import {
  Badge,
  Button,
  DialogSheet,
  FieldLabel,
  Input,
  isEnterSubmit,
  PhotoPickerPair,
  Switch,
  Textarea,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { compressImage } from '@/lib/compress-image';
import { cn, uploadUrl } from '@/lib/format';
import type { CategoryItem, DishCookLogItem, DishItem } from '@/lib/types';

export interface DishFormSheetProps {
  open: boolean;
  dish: DishItem | null;
  categories: CategoryItem[];
  today: string;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

export function DishFormSheet({
  open,
  dish,
  categories,
  today,
  onClose,
  onSaved,
}: DishFormSheetProps) {
  const { user } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();

  const isEdit = dish !== null;
  const canEdit = !isEdit || dish.canEdit;

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [category, setCategory] = useState<string>('');
  const [subcategory, setSubcategory] = useState<string>('');
  const [pinned, setPinned] = useState(false);

  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [compressing, setCompressing] = useState(false);

  const [saving, setSaving] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Cook logs state (for editing existing dishes)
  const [cookLogs, setCookLogs] = useState<DishCookLogItem[]>([]);
  const [cookTotal, setCookTotal] = useState(0);
  const [logDate, setLogDate] = useState(today);
  const [loggingCook, setLoggingCook] = useState(false);
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);

  const { rootCats, subCatsByParent } = useMemo(() => {
    const roots: CategoryItem[] = [];
    const subs = new Map<string, CategoryItem[]>();
    for (const c of categories) {
      if (!c.parentId) {
        roots.push(c);
      } else {
        const arr = subs.get(c.parentId) ?? [];
        arr.push(c);
        subs.set(c.parentId, arr);
      }
    }
    return { rootCats: roots, subCatsByParent: subs };
  }, [categories]);

  // Reset form ONLY when opening the sheet or switching to a different dish id
  // (avoids wiping unsaved draft edits if parent menu refreshes after logging a cook entry)
  const dishId = dish?.id ?? null;
  useEffect(() => {
    if (!open) return;
    setName(dish?.name ?? '');
    setDescription(dish?.description ?? '');
    setTags(dish?.tags?.join(' ') ?? '');
    setCategory(dish?.category ?? '');
    setSubcategory(dish?.subcategory ?? '');
    setPinned(dish?.pinned ?? false);
    setPickedFile(null);
    setRemoveImage(false);
    setCompressing(false);
    setSaving(false);
    setStatusBusy(false);
    setConfirmDelete(false);
    setDeleting(false);
    setCookLogs(dish?.recentLogs ?? []);
    setCookTotal(dish?.cookTotal ?? 0);
    setLogDate(today);
    setLoggingCook(false);
    setDeletingLogId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dishId]);

  // Manage object URL for newly picked image file
  useEffect(() => {
    if (!pickedFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(pickedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pickedFile]);

  const activeSubCats = useMemo(
    () => (category ? subCatsByParent.get(category) ?? [] : []),
    [category, subCatsByParent],
  );

  const existingPhotoUrl = !removeImage ? uploadUrl(dish?.imagePath) : null;
  const shownPhotoUrl = previewUrl ?? existingPhotoUrl;

  const handlePickFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setCompressing(true);
    try {
      const compressed = await compressImage(file, {
        maxSide: 1280,
        preset: 'dish',
      });
      setPickedFile(compressed);
      setRemoveImage(false);
    } catch {
      toast.error(t('photo.err.BAD_FILE'));
    } finally {
      setCompressing(false);
    }
  };

  const handleClearPhoto = () => {
    if (pickedFile) {
      setPickedFile(null);
    } else if (dish?.imagePath) {
      setRemoveImage(true);
    }
  };

  const handleSelectCategory = (nextCat: string) => {
    if (!canEdit) return;
    if (category === nextCat) {
      setCategory('');
      setSubcategory('');
    } else {
      setCategory(nextCat);
      setSubcategory('');
    }
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canEdit || saving || compressing) return;

    const cleanName = name.trim();
    if (!cleanName) {
      toast.error(t('err.dishNameRequired'));
      return;
    }

    setSaving(true);
    try {
      if (isEdit && dish) {
        await api.dishes.update(dish.id, {
          name: cleanName,
          description: description.trim(),
          tags: tags.trim(),
          category: category || null,
          subcategory: subcategory || null,
          pinned,
          image: pickedFile,
          removeImage: removeImage && !pickedFile,
        });
      } else {
        await api.dishes.create({
          name: cleanName,
          description: description.trim(),
          tags: tags.trim(),
          category: category || null,
          subcategory: subcategory || null,
          pinned,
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

  const handleToggleArchive = async () => {
    if (!dish || !canEdit || statusBusy) return;
    const nextStatus = dish.status === 'active' ? 'archived' : 'active';
    setStatusBusy(true);
    try {
      await api.dishes.setStatus(dish.id, nextStatus);
      toast.success(
        nextStatus === 'archived' ? t('dishform.archive') : t('dishform.restore'),
      );
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setStatusBusy(false);
    }
  };

  const handleDeleteDish = async () => {
    if (!dish || !canEdit || deleting) return;
    setDeleting(true);
    try {
      await api.dishes.delete(dish.id);
      toast.success(t('common.delete'));
      await onSaved();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setDeleting(false);
    }
  };

  const handleLogCooked = async () => {
    if (!dish || loggingCook) return;
    setLoggingCook(true);
    try {
      const res = await api.dishes.logCooked(dish.id, logDate || today);
      const newEntry: DishCookLogItem = {
        id: res.id,
        dishId: dish.id,
        userId: user?.id ?? null,
        userName: user?.name ?? null,
        date: res.date,
        createdAt: Math.floor(Date.now() / 1000),
      };
      setCookLogs((prev) => [newEntry, ...prev]);
      setCookTotal((prev) => prev + 1);
      toast.success(t('dishform.iCooked'));
      void onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setLoggingCook(false);
    }
  };

  const handleDeleteCookLog = async (logId: string) => {
    if (deletingLogId) return;
    setDeletingLogId(logId);
    try {
      await api.dishes.deleteCookLog(logId);
      setCookLogs((prev) => prev.filter((l) => l.id !== logId));
      setCookTotal((prev) => Math.max(0, prev - 1));
      void onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setDeletingLogId(null);
    }
  };

  const busy = saving || compressing || statusBusy || deleting;

  return (
    <DialogSheet
      open={open}
      onClose={onClose}
      title={isEdit ? t('dishform.editTitle') : t('dishform.addTitle')}
      dismissible={!busy}
      footer={
        canEdit ? (
          <div className="flex items-center gap-2.5">
            <Button
              variant="secondary"
              onClick={onClose}
              disabled={busy}
              className="flex-1"
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={saving}
              disabled={compressing || statusBusy || deleting}
              onClick={() => void handleSave()}
              className="flex-[1.6]"
            >
              {isEdit ? t('common.save') : t('common.add')}
            </Button>
          </div>
        ) : (
          <Button variant="secondary" fullWidth onClick={onClose}>
            {t('common.close')}
          </Button>
        )
      }
    >
      <form onSubmit={handleSave} className="space-y-4">
        {!canEdit && (
          <div className="rounded-xl border border-hairline bg-surface-muted/70 px-3.5 py-2.5 text-xs text-ink-secondary">
            {t('dishform.readOnlyHint')}
          </div>
        )}

        {/* Photo Upload / Preview */}
        <div className="space-y-2.5">
          <div className="relative flex h-40 w-full items-center justify-center overflow-hidden rounded-xl border border-hairline bg-surface-muted">
            {shownPhotoUrl ? (
              <>
                <img
                  src={shownPhotoUrl}
                  alt={name || t('dishform.photo')}
                  className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                />
                {canEdit && (
                  <button
                    type="button"
                    onClick={handleClearPhoto}
                    aria-label={t('common.delete')}
                    className="absolute end-2 top-2 inline-flex size-8 cursor-pointer items-center justify-center rounded-full bg-hero-dark/75 text-[var(--ink-on-dark)] backdrop-blur-sm transition-transform duration-150 active:scale-[0.94]"
                  >
                    <XIcon size={15} />
                  </button>
                )}
              </>
            ) : (
              <div className="flex flex-col items-center gap-1.5 text-ink-muted">
                <UtensilsIcon size={26} strokeWidth={1.6} />
                <span className="text-xs font-medium">{t('dishform.photo')}</span>
              </div>
            )}

            {compressing && (
              <div className="absolute inset-0 flex items-center justify-center bg-hero-dark/55 backdrop-blur-xs">
                <span className="rounded-full bg-surface px-3 py-1 text-xs font-semibold text-ink shadow-sm">
                  {t('photo.compressing')}…
                </span>
              </div>
            )}
          </div>

          {canEdit && (
            <PhotoPickerPair
              onFiles={(files) => void handlePickFiles(files)}
              disabled={busy}
            />
          )}
        </div>

        {/* Name */}
        <div>
          <FieldLabel htmlFor="dish-form-name">{t('dishform.name')}</FieldLabel>
          <Input
            id="dish-form-name"
            type="text"
            maxLength={30}
            required
            disabled={!canEdit || busy}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (isEnterSubmit(e)) {
                e.preventDefault();
                void handleSave();
              }
            }}
            placeholder={t('dishform.namePh')}
          />
        </div>

        {/* Description */}
        <div>
          <FieldLabel htmlFor="dish-form-desc">{t('dishform.note')}</FieldLabel>
          <Textarea
            id="dish-form-desc"
            rows={2}
            maxLength={200}
            disabled={!canEdit || busy}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('dishform.notePh')}
          />
        </div>

        {/* Tags */}
        <div>
          <FieldLabel htmlFor="dish-form-tags">{t('dishform.tags')}</FieldLabel>
          <Input
            id="dish-form-tags"
            type="text"
            disabled={!canEdit || busy}
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder={t('dishform.tagsPh')}
          />
        </div>

        {/* 2-Level Category / Subcategory Picker */}
        {rootCats.length > 0 && (
          <div className="space-y-3">
            <div>
              <FieldLabel>{t('dishform.category')}</FieldLabel>
              <div className="flex flex-wrap gap-1.5">
                {rootCats.map((cat) => {
                  const active = category === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      disabled={!canEdit || busy}
                      aria-pressed={active}
                      onClick={() => handleSelectCategory(cat.id)}
                      className={cn(
                        'min-h-[36px] cursor-pointer select-none rounded-lg border px-3 text-xs font-semibold',
                        'transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] not-disabled:active:scale-[0.96]',
                        'disabled:cursor-not-allowed disabled:opacity-60',
                        active
                          ? 'border-brand-wash-border bg-brand-wash text-brand-wash-fg'
                          : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                      )}
                    >
                      {cat.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {activeSubCats.length > 0 && (
              <div>
                <FieldLabel>{t('dishform.subcategory')}</FieldLabel>
                <div className="flex flex-wrap gap-1.5">
                  {activeSubCats.map((sub) => {
                    const active = subcategory === sub.id;
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        disabled={!canEdit || busy}
                        aria-pressed={active}
                        onClick={() =>
                          setSubcategory((prev) => (prev === sub.id ? '' : sub.id))
                        }
                        className={cn(
                          'min-h-[34px] cursor-pointer select-none rounded-lg border px-2.5 text-xs font-medium',
                          'transition-[background-color,border-color,color,transform] duration-150 ease-[var(--ease-out)] not-disabled:active:scale-[0.96]',
                          'disabled:cursor-not-allowed disabled:opacity-60',
                          active
                            ? 'border-transparent bg-action text-action-fg'
                            : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                        )}
                      >
                        {sub.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Everyday Pick Switch */}
        <div className="rounded-xl border border-hairline bg-surface px-3.5 py-2">
          <Switch
            checked={pinned}
            onChange={setPinned}
            disabled={!canEdit || busy}
            label={t('dishform.pinned')}
            description={t('dishform.pinnedDesc')}
          />
        </div>

        {/* "我做过" Cook-Logs Section (when editing existing dish) */}
        {isEdit && dish && (
          <div className="space-y-3 rounded-2xl border border-hairline bg-surface-muted/50 p-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <ChefHatIcon size={15} className="text-role-cook" />
                  <span className="text-sm font-semibold text-ink tabular-nums">
                    {cookTotal > 0
                      ? t('dishform.cooked', { n: cookTotal })
                      : t('dishform.iCooked')}
                  </span>
                </div>
                {cookTotal === 0 && (
                  <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
                    {t('dishform.cookedNone')}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Input
                type="date"
                max={today}
                value={logDate}
                onChange={(e) => setLogDate(e.target.value)}
                aria-label={t('create.date')}
                className="min-w-0 flex-1 font-mono text-xs tabular-nums"
              />
              <Button
                variant="secondary"
                size="sm"
                loading={loggingCook}
                leadingIcon={<PlusIcon size={14} />}
                onClick={() => void handleLogCooked()}
              >
                {locale === 'en' ? 'Log once' : '补记一次'}
              </Button>
            </div>

            {cookLogs.length > 0 && (
              <ul className="divide-y divide-hairline-soft overflow-hidden rounded-xl border border-hairline bg-surface">
                {cookLogs.slice(0, 8).map((log) => {
                  const canDelLog =
                    Boolean(user?.isAdmin) ||
                    (log.userId != null && log.userId === user?.id);
                  return (
                    <li
                      key={log.id}
                      className="flex min-h-[40px] items-center justify-between gap-2 px-3 py-1.5 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="font-mono font-medium tabular-nums text-ink">
                          {log.date}
                        </span>
                        {log.userName && (
                          <span className="truncate text-ink-muted">
                            {log.userName}
                          </span>
                        )}
                      </div>
                      {canDelLog && (
                        <button
                          type="button"
                          disabled={deletingLogId === log.id}
                          onClick={() => void handleDeleteCookLog(log.id)}
                          aria-label={t('common.delete')}
                          className="inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-danger-bg hover:text-danger disabled:opacity-45"
                        >
                          <Trash2Icon size={13} />
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* Archive / Unarchive + Delete with inline confirm */}
        {isEdit && dish && canEdit && (
          <div className="space-y-2.5 border-t border-hairline pt-3.5">
            <div className="flex items-center justify-between gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={statusBusy}
                disabled={busy && !statusBusy}
                onClick={() => void handleToggleArchive()}
              >
                {dish.status === 'active'
                  ? t('dishform.archive')
                  : t('dishform.restore')}
              </Button>

              {!confirmDelete ? (
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  leadingIcon={<Trash2Icon size={14} />}
                  onClick={() => setConfirmDelete(true)}
                >
                  {t('common.delete')}
                </Button>
              ) : (
                <div className="flex items-center gap-1.5">
                  <Badge tone="danger" size="sm">
                    {locale === 'en' ? 'Delete dish?' : '确定删除这道菜？'}
                  </Badge>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    loading={deleting}
                    onClick={() => void handleDeleteDish()}
                  >
                    {t('common.confirm')}
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </form>
    </DialogSheet>
  );
}
