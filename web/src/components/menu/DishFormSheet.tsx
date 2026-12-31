import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m, useIsPresent } from 'motion/react';
import {
  ChefHatIcon,
  PinIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from '@/components/icons';
import {
  HeroTomatoArt,
  PepperArt,
  RiceBowlArt,
  SteamBowlIcon,
} from '@/components/illustrations/KitchenArt';
import {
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
import { MarkdownView } from '@/components/ui/MarkdownView';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { DishPhotoGallery } from '@/kit/dish-photos';
import type { LivePhoto } from '@/kit/live';
import { api } from '@/lib/api';
import {
  compressImage,
  isAndroidMotionPhoto,
  isUnsupportedContainerImage,
  tryTranscodeStillToJpeg,
} from '@/lib/compress-image';
import { cn, uploadUrl } from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
import type {
  CategoryItem,
  DishCookLogItem,
  DishItem,
  DishPhotoItem,
  MenuStage,
  PrepKind,
} from '@/lib/types';

export interface DishFormSheetProps {
  open: boolean;
  dish: DishItem | null;
  categories: CategoryItem[];
  today: string;
  defaultMenuStage?: MenuStage;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

function CookLogConfirmButtons({
  logId,
  busy,
  cancelLabel,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  logId: string;
  busy: boolean;
  cancelLabel: string;
  confirmLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isPresent = useIsPresent();
  const ref = useRef<HTMLDivElement>(null);
  const locked = !isPresent || busy;

  useLayoutEffect(() => {
    const el = ref.current;
    if (el) el.inert = !isPresent;
  }, [isPresent]);

  return (
    <div
      ref={ref}
      className={cn('flex shrink-0 items-center gap-1.5', !isPresent && 'pointer-events-none')}
    >
      <button
        type="button"
        data-cook-log-cancel={logId}
        disabled={locked}
        onClick={onCancel}
        className="group/clc inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full bg-surface-muted px-3 text-[13px] font-medium text-ink transition-colors hover:bg-surface-hover disabled:opacity-45"
      >
        <span
          data-press-inner="true"
          className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/clc:scale-[0.94] motion-reduce:group-active/clc:scale-100"
        >
          {cancelLabel}
        </span>
      </button>
      <button
        type="button"
        data-cook-log-confirm={logId}
        disabled={locked}
        onClick={onConfirm}
        className="group/clok inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full bg-danger-bg px-3 text-[13px] font-semibold text-danger transition-colors hover:bg-danger-solid hover:text-white disabled:opacity-45"
      >
        <span
          data-press-inner="true"
          className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/clok:scale-[0.94] motion-reduce:group-active/clok:scale-100"
        >
          {confirmLabel}
        </span>
      </button>
    </div>
  );
}

export function DishFormSheet({
  open,
  dish,
  categories,
  today,
  defaultMenuStage = 'formal',
  onClose,
  onSaved,
}: DishFormSheetProps) {
  const { user } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();
  const reduce = useLiveReducedMotion();

  const isEdit = dish !== null;
  const effectiveStage: MenuStage = dish?.menuStage ?? defaultMenuStage;
  const isPrep = effectiveStage === 'prep';
  const canEdit = !isEdit || dish.canEdit;

  // Existing dish opens in calm editorial View Mode first; new dish opens directly in Form Mode
  const [editing, setEditing] = useState(!isEdit);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [category, setCategory] = useState<string>('');
  const [subcategory, setSubcategory] = useState<string>('');
  const [pinned, setPinned] = useState(false);
  const [prepKind, setPrepKind] = useState<PrepKind>('wishlist');
  const [recipeMd, setRecipeMd] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');

  // Multi-photo gallery state for existing dish view mode
  const [galleryPhotos, setGalleryPhotos] = useState<DishPhotoItem[]>([]);
  const [activePhotoId, setActivePhotoId] = useState<string | null>(null);
  const [galleryMuted, setGalleryMuted] = useState(true);

  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [pickedIsLive, setPickedIsLive] = useState(false);
  const [createPhotoInvalid, setCreatePhotoInvalid] = useState<'heic' | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [coverBroken, setCoverBroken] = useState(false);
  const [compressing, setCompressing] = useState(false);

  const [saving, setSaving] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [failedUploadQueue, setFailedUploadQueue] = useState<{
    dishId: string;
    files: File[];
  } | null>(null);
  const [retryingFailedPhotos, setRetryingFailedPhotos] = useState(false);
  // Generation & active-dish guards prevent late responses from dish A mutating dish B
  const openGenRef = useRef(0);
  const activeDishIdRef = useRef<string | null>(null);

  // Cook logs state (for existing dishes) + inline 2-step delete confirmation
  const [cookLogs, setCookLogs] = useState<DishCookLogItem[]>([]);
  const [cookTotal, setCookTotal] = useState(0);
  const [logDate, setLogDate] = useState(today);
  const [loggingCook, setLoggingCook] = useState(false);
  const [confirmDeleteLogId, setConfirmDeleteLogId] = useState<string | null>(null);
  const confirmDeleteLogRef = useRef<string | null>(null);
  const deletingLogRef = useRef(false);
  const restoreFocusLogIdRef = useRef<string | null>(null);

  const openConfirmCookLog = (logId: string) => {
    restoreFocusLogIdRef.current = null;
    confirmDeleteLogRef.current = logId;
    setConfirmDeleteLogId(logId);
  };

  const cancelConfirmCookLog = () => {
    const prevId = confirmDeleteLogRef.current;
    confirmDeleteLogRef.current = null;
    restoreFocusLogIdRef.current = prevId;
    setConfirmDeleteLogId(null);
  };
  const [deletingLogId, setDeletingLogId] = useState<string | null>(null);

  const { rootCats, subCatsByParent, catNameMap } = useMemo(() => {
    const roots: CategoryItem[] = [];
    const subs = new Map<string, CategoryItem[]>();
    const names = new Map<string, string>();
    for (const c of categories) {
      names.set(c.id, c.name);
      if (!c.parentId) {
        roots.push(c);
      } else {
        const arr = subs.get(c.parentId) ?? [];
        arr.push(c);
        subs.set(c.parentId, arr);
      }
    }
    return { rootCats: roots, subCatsByParent: subs, catNameMap: names };
  }, [categories]);

  // Reset form & invalidate any in-flight gallery uploads whenever sheet closes or dish switches
  const dishId = dish?.id ?? null;
  useEffect(() => {
    openGenRef.current += 1;
    activeDishIdRef.current = open ? dishId : null;
    if (!open) {
      setFailedUploadQueue(null);
      setRetryingFailedPhotos(false);
      return;
    }
    setEditing(dish === null);
    setName(dish?.name ?? '');
    setDescription(dish?.description ?? '');
    setTags(dish?.tags?.join(' ') ?? '');
    setCategory(dish?.category ?? '');
    setSubcategory(dish?.subcategory ?? '');
    setPinned(dish?.pinned ?? false);
    setPrepKind(dish?.prepKind ?? 'wishlist');
    setRecipeMd(dish?.recipeMd ?? '');
    setSourceUrl(dish?.sourceUrl ?? '');
    setGalleryPhotos(dish?.photos ?? []);
    setActivePhotoId(
      dish?.photos?.find((p) => p.isCover)?.id ?? dish?.photos?.[0]?.id ?? null,
    );
    setPickedFile(null);
    setPickedIsLive(false);
    setCreatePhotoInvalid(null);
    setCoverBroken(false);
    setCompressing(false);
    setSaving(false);
    setStatusBusy(false);
    setConfirmDelete(false);
    setDeleting(false);
    setFailedUploadQueue(null);
    setRetryingFailedPhotos(false);
    setCookLogs(dish?.recentLogs ?? []);
    setCookTotal(dish?.cookTotal ?? 0);
    setLogDate(today);
    setLoggingCook(false);
    setConfirmDeleteLogId(null);
    setDeletingLogId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dishId]);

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

  // Keep galleryPhotos synchronized when parent refreshes dish
  useEffect(() => {
    if (open && dish) {
      setGalleryPhotos(Array.isArray(dish.photos) ? dish.photos : []);
    }
  }, [open, dish]);

  const liveGalleryPhotos = useMemo<LivePhoto[]>(() => {
    if (!dish) return [];
    if (galleryPhotos.length > 0) {
      return galleryPhotos.map((p) => ({
        id: p.id,
        cover: uploadUrl(p.imagePath) ?? '',
        alt: dish.name,
        video: uploadUrl(p.liveVideoPath) ?? undefined,
      }));
    }
    const legacy = uploadUrl(dish.imagePath);
    if (legacy) {
      return [
        {
          id: `legacy-${dish.id}`,
          cover: legacy,
          alt: dish.name,
        },
      ];
    }
    return [];
  }, [dish, galleryPhotos]);

  const galleryCoverId = useMemo(() => {
    if (galleryPhotos.length > 0) {
      return (
        galleryPhotos.find((p) => p.isCover)?.id ?? galleryPhotos[0]?.id ?? null
      );
    }
    return liveGalleryPhotos[0]?.id ?? null;
  }, [galleryPhotos, liveGalleryPhotos]);

  const uploadPhotoBatch = async (
    targetDishId: string,
    files: readonly File[],
  ): Promise<boolean> => {
    if (!canEdit || files.length === 0) return true;
    const reqGen = openGenRef.current;
    const reqDishId = targetDishId;
    const isCurrent = () =>
      openGenRef.current === reqGen && activeDishIdRef.current === reqDishId;

    let uploadedCount = 0;
    const remainingFailed: File[] = [];

    for (const file of files) {
      if (!isCurrent()) {
        if (uploadedCount > 0) void onSaved();
        return false;
      }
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
            continue;
          }
          source = transcoded;
        }
        const processed = await compressImage(source, {
          maxSide: 1280,
          preset: 'dish',
        });
        if (!isCurrent()) {
          if (uploadedCount > 0) void onSaved();
          return false;
        }
        const res = await api.dishes.addPhoto(reqDishId, { image: processed });
        uploadedCount += 1;
        if (!isCurrent()) {
          void onSaved();
          return false;
        }
        setGalleryPhotos(res.dish.photos ?? []);
        setActivePhotoId(res.photo.id);
      } catch {
        if (!isCurrent()) {
          if (uploadedCount > 0) void onSaved();
          return false;
        }
        remainingFailed.push(file);
      }
    }

    if (!isCurrent()) {
      if (uploadedCount > 0) void onSaved();
      return false;
    }

    setFailedUploadQueue(
      remainingFailed.length > 0
        ? { dishId: reqDishId, files: remainingFailed }
        : null,
    );
    if (uploadedCount > 0) {
      await onSaved();
    }

    if (!isCurrent()) return false;

    if (remainingFailed.length > 0) {
      toast.error(
        locale === 'en'
          ? uploadedCount > 0
            ? `${uploadedCount} uploaded, ${remainingFailed.length} failed. Retry will only resend failed photos.`
            : `${remainingFailed.length} photo(s) failed to upload.`
          : uploadedCount > 0
            ? `已成功上传 ${uploadedCount} 张，${remainingFailed.length} 张失败，重试将仅补传失败项`
            : `${remainingFailed.length} 张上传失败，请重试`,
      );
      return false;
    }
    return true;
  };

  const handleGalleryAddFiles = async (files: readonly File[]) => {
    if (!dish) return;
    // Outer DishFormSheet owns multi-file upload reconciliation & error banner so
    // DishPhotos never retains a stale inner upload error after outer retry succeeds.
    await uploadPhotoBatch(dish.id, files);
  };

  const handleRetryFailedPhotos = async () => {
    if (
      !dish ||
      retryingFailedPhotos ||
      !failedUploadQueue ||
      failedUploadQueue.dishId !== dish.id ||
      failedUploadQueue.files.length === 0
    ) {
      return;
    }
    const reqGen = openGenRef.current;
    const reqDishId = dish.id;
    setRetryingFailedPhotos(true);
    try {
      const ok = await uploadPhotoBatch(reqDishId, failedUploadQueue.files);
      if (
        ok &&
        openGenRef.current === reqGen &&
        activeDishIdRef.current === reqDishId
      ) {
        toast.success(
          locale === 'en' ? 'Failed photos uploaded' : '失败照片已补传成功',
        );
      }
    } finally {
      if (
        openGenRef.current === reqGen &&
        activeDishIdRef.current === reqDishId
      ) {
        setRetryingFailedPhotos(false);
      }
    }
  };

  const handleGallerySetCover = async (photoId: string) => {
    if (!dish || !canEdit || photoId.startsWith('legacy-')) return;
    const reqGen = openGenRef.current;
    const reqDishId = dish.id;
    const res = await api.dishes.setPhotoCover(reqDishId, photoId);
    if (
      openGenRef.current === reqGen &&
      activeDishIdRef.current === reqDishId
    ) {
      setGalleryPhotos(res.dish.photos ?? []);
    }
    await onSaved();
  };

  const handleGalleryDelete = async (
    photoId: string,
    nextCoverId: string | null,
  ) => {
    if (!dish || !canEdit || photoId.startsWith('legacy-')) return;
    const reqGen = openGenRef.current;
    const reqDishId = dish.id;
    const res = await api.dishes.deletePhoto(reqDishId, photoId);
    if (
      openGenRef.current === reqGen &&
      activeDishIdRef.current === reqDishId
    ) {
      const nextPhotos = res.dish.photos ?? [];
      setGalleryPhotos(nextPhotos);
      setActivePhotoId(
        nextPhotos.find((p) => p.id === nextCoverId)?.id ??
          nextPhotos.find((p) => p.isCover)?.id ??
          nextPhotos[0]?.id ??
          null,
      );
    }
    await onSaved();
  };

  const existingPhotoUrl = uploadUrl(dish?.imagePath);
  const shownPhotoUrl = previewUrl ?? existingPhotoUrl;

  const handlePickFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setCreatePhotoInvalid(null);
    setCompressing(true);
    try {
      let source = file;
      if (isUnsupportedContainerImage(file)) {
        const transcoded = await tryTranscodeStillToJpeg(file);
        if (!transcoded) {
          setCreatePhotoInvalid('heic');
          toast.error(
            locale === 'en'
              ? 'HEIC/HEIF/AVIF originals are not supported directly. Please convert to JPG or PNG first.'
              : '暂不支持直接上传 HEIC/HEIF/AVIF 原图，请先转为 JPG/PNG 后再上传。',
          );
          return;
        }
        source = transcoded;
      }
      const isMotion = await isAndroidMotionPhoto(source);
      const processed = isMotion
        ? source
        : await compressImage(source, {
            maxSide: 1280,
            preset: 'dish',
          });
      setPickedFile(processed);
      setPickedIsLive(isMotion);
      setCoverBroken(false);
    } catch {
      toast.error(t('photo.err.BAD_FILE'));
    } finally {
      setCompressing(false);
    }
  };

  const handleClearPhoto = () => {
    // Only clears an unsaved local file during dish creation; persisted photos
    // must always be removed via DishPhotoGallery's two-step confirmation.
    setCoverBroken(false);
    setCreatePhotoInvalid(null);
    if (!isEdit && pickedFile) {
      setPickedFile(null);
      setPickedIsLive(false);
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
          menuStage: dish.menuStage,
          prepKind: dish.menuStage === 'prep' ? prepKind : undefined,
          recipeMd: dish.menuStage === 'prep' ? recipeMd : undefined,
          sourceUrl: dish.menuStage === 'prep' ? sourceUrl.trim() : undefined,
        });
      } else {
        await api.dishes.create({
          name: cleanName,
          description: description.trim(),
          tags: tags.trim(),
          category: category || null,
          subcategory: subcategory || null,
          pinned,
          menuStage: defaultMenuStage,
          prepKind: defaultMenuStage === 'prep' ? prepKind : undefined,
          recipeMd: defaultMenuStage === 'prep' ? recipeMd : undefined,
          sourceUrl:
            defaultMenuStage === 'prep' ? sourceUrl.trim() : undefined,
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
      setConfirmDeleteLogId(null);
      toast.success(t('dishform.iCooked'));
      void onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setLoggingCook(false);
    }
  };

  const handleDeleteCookLog = async (logId: string) => {
    if (confirmDeleteLogRef.current !== logId || deletingLogRef.current) return;
    deletingLogRef.current = true;
    setDeletingLogId(logId);
    try {
      await api.dishes.deleteCookLog(logId);
      setCookLogs((prev) => prev.filter((l) => l.id !== logId));
      setCookTotal((prev) => Math.max(0, prev - 1));
      if (confirmDeleteLogRef.current === logId) {
        confirmDeleteLogRef.current = null;
      }
      setConfirmDeleteLogId(null);
      void onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      deletingLogRef.current = false;
      setDeletingLogId(null);
    }
  };

  const busy = saving || compressing || statusBusy || deleting;

  const isPepper = dish ? /椒|pepper|chili/i.test(dish.name) : false;
  const FallbackArt = dish && /番茄|西红柿|tomato/i.test(dish.name)
    ? HeroTomatoArt
    : isPepper ? PepperArt : RiceBowlArt;

  const categoryTrail = useMemo(() => {
    if (!dish) return '';
    const parts: string[] = [];
    if (dish.category) {
      const n = catNameMap.get(dish.category);
      if (n) parts.push(n);
    }
    if (dish.subcategory) {
      const s = catNameMap.get(dish.subcategory);
      if (s) parts.push(s);
    }
    return parts.join(' · ');
  }, [catNameMap, dish]);

  const sheetTitle = !isEdit
    ? t('dishform.addTitle')
    : editing
      ? t('dishform.editTitle')
      : locale === 'en'
        ? 'Dish details'
        : '菜品详情';

  return (
    <DialogSheet
      open={open}
      onClose={onClose}
      size="lg"
      title={sheetTitle}
      dismissible={!busy}
      footer={
        editing ? (
          <div className="flex items-center gap-2.5">
            <Button
              variant="secondary"
              onClick={() => {
                if (isEdit) {
                  setEditing(false);
                  setConfirmDelete(false);
                } else {
                  onClose();
                }
              }}
              disabled={busy}
              className="flex-1"
            >
              {isEdit ? t('common.back') : t('common.cancel')}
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
        ) : canEdit ? (
          <div className="flex items-center gap-2.5">
            <Button variant="secondary" onClick={onClose} className="flex-1">
              {t('common.close')}
            </Button>
            <Button
              variant="primary"
              onClick={() => setEditing(true)}
              className="flex-[1.6]"
            >
              {t('dishform.editTitle')}
            </Button>
          </div>
        ) : (
          <Button variant="secondary" fullWidth onClick={onClose}>
            {t('common.close')}
          </Button>
        )
      }
    >
      {/* =================================================================
          VIEW / EDIT BODY — 150ms + 6px directional swap, header & footer stay anchored
         ================================================================= */}
      <AnimatePresence mode="wait" initial={false}>
      {!editing && dish ? (
        <m.div
          key="dish-view-mode"
          data-dish-sheet-mode="view"
          initial={reduce ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -4, transition: { duration: 0.12, ease: EASINGS.exit } }}
          transition={reduce ? { duration: 0 } : { duration: 0.15, ease: EASINGS.out }}
          className="space-y-4 pb-6 sm:space-y-4"
        >
          {/* Multi-Photo Dish Gallery (Cover Flag, LIVE badge, Multi-Add, Lightbox, Set Cover, 2-step Delete) */}
          <div data-dish-photo-gallery="true" className="space-y-2.5">
            <DishPhotoGallery
              key={dish.id}
              photos={liveGalleryPhotos}
              coverId={galleryCoverId}
              activeId={activePhotoId}
              onActiveChange={setActivePhotoId}
              muted={galleryMuted}
              onMutedChange={setGalleryMuted}
              canEdit={canEdit}
              onAddFiles={canEdit ? handleGalleryAddFiles : undefined}
              onSetCover={
                canEdit && galleryPhotos.length > 0
                  ? handleGallerySetCover
                  : undefined
              }
              onDelete={
                canEdit && galleryPhotos.length > 0
                  ? handleGalleryDelete
                  : undefined
              }
            />

            {canEdit &&
              failedUploadQueue &&
              failedUploadQueue.dishId === dish.id &&
              failedUploadQueue.files.length > 0 && (
                <div
                  role="alert"
                  data-dish-photo-failed-bar="true"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-danger/25 bg-danger-bg/60 px-3.5 py-2.5 text-[13px] text-danger"
                >
                  <span className="min-w-0 flex-1 font-medium">
                    {locale === 'en'
                      ? `${failedUploadQueue.files.length} photo(s) failed; succeeded photos are kept.`
                      : `${failedUploadQueue.files.length} 张照片上传失败，已成功照片已保留`}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      data-dish-photo-retry-failed="true"
                      loading={retryingFailedPhotos}
                      onClick={() => void handleRetryFailedPhotos()}
                    >
                      {locale === 'en'
                        ? `Retry failed (${failedUploadQueue.files.length})`
                        : `仅重试失败 (${failedUploadQueue.files.length})`}
                    </Button>
                    <button
                      type="button"
                      aria-label={t('common.close')}
                      disabled={retryingFailedPhotos}
                      onClick={() => setFailedUploadQueue(null)}
                      className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-danger hover:bg-danger-bg"
                    >
                      <XIcon size={15} />
                    </button>
                  </div>
                </div>
              )}
          </div>

          {/* Dish Identity & Notes */}
          <div className="space-y-2">
            {(categoryTrail || dish.status === 'archived' || isPrep || dish.pinned) && (
              <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
                {categoryTrail && (
                  <span className="text-brand-text">{categoryTrail}</span>
                )}
                {isPrep && (
                  <span className="rounded-full bg-brand-wash px-2.5 py-0.5 text-[12px] font-semibold text-brand-text">
                    {dish.prepKind === 'learning'
                      ? locale === 'en'
                        ? 'Learning'
                        : '学习中'
                      : dish.prepKind === 'learned'
                        ? locale === 'en'
                          ? 'Learned'
                          : '已学会'
                        : locale === 'en'
                          ? 'Wishlist'
                          : '愿望单'}
                  </span>
                )}
                {dish.pinned && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-0.5 text-[12px] text-ink-secondary">
                    <PinIcon size={12} strokeWidth={2.1} />
                    <span>{t('dishform.pinned')}</span>
                  </span>
                )}
                {dish.status === 'archived' && (
                  <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-[12px] text-ink-muted">
                    {t('dishes.archived')}
                  </span>
                )}
              </div>
            )}

            <h3 className="text-[24px] font-bold leading-[1.22] tracking-[-0.025em] text-ink">
              {dish.name}
            </h3>

            {dish.description && (
              <p className="text-[14px] leading-[1.6] text-ink-secondary">
                {dish.description}
              </p>
            )}

            {dish.sourceUrl && /^https?:\/\//i.test(dish.sourceUrl) && (
              <a
                href={dish.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[13px] font-medium text-brand-text underline decoration-brand-text/40 underline-offset-2"
              >
                {locale === 'en' ? 'Reference recipe link' : '参考食谱来源'}
              </a>
            )}

            {dish.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {dish.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full bg-surface-muted px-3 py-1 text-[12px] font-medium text-ink-muted"
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </div>

          {dish.recipeMd && dish.recipeMd.trim().length > 0 && (
            <section className="space-y-2 border-t border-hairline pt-4">
              <h4 className="text-[16px] font-bold text-ink">
                {locale === 'en' ? 'Recipe & Notes' : '做法与心得'}
              </h4>
              <MarkdownView source={dish.recipeMd} />
            </section>
          )}

          {/* Flat Hairline-Separated "我做过" Cook Log History */}
          <section className="space-y-3 border-t border-hairline pt-4">
            <div className="flex items-center gap-2">
              <ChefHatIcon size={17} className="text-role-cook" />
              <h4 className="text-[17px] font-bold tracking-[-0.015em] text-ink tabular-nums">
                {cookTotal > 0
                  ? t('dishform.cooked', { n: cookTotal })
                  : t('dishform.iCooked')}
              </h4>
            </div>

            {cookTotal === 0 && cookLogs.length === 0 && (
              <p className="text-[13px] leading-[1.55] text-ink-muted">
                {t('dishform.cookedNone')}
              </p>
            )}

            {/* Quick Log Bar */}
            <div className="flex items-center gap-2">
              <Input
                type="date"
                max={today}
                value={logDate}
                onChange={(e) => setLogDate(e.target.value)}
                aria-label={t('create.date')}
                className="min-w-0 flex-1 text-[14px] tabular-nums"
              />
              <Button
                variant="secondary"
                size="md"
                loading={loggingCook}
                leadingIcon={<PlusIcon size={15} />}
                onClick={() => void handleLogCooked()}
                className="shrink-0"
              >
                {locale === 'en' ? 'Log once' : '补记一次'}
              </Button>
            </div>

            {cookLogs.length > 0 && (
              <ul className="divide-y divide-hairline pt-1">
                {cookLogs.slice(0, 8).map((log) => {
                  const canDelLog =
                    Boolean(user?.isAdmin) ||
                    (log.userId != null && log.userId === user?.id);
                  const confirming = confirmDeleteLogId === log.id;
                  const busyRow = deletingLogId === log.id;

                  return (
                    <li
                      key={log.id}
                      className="flex min-h-[52px] items-center justify-between gap-2 py-1 text-[14px]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="font-medium tabular-nums text-ink">
                          {log.date}
                        </span>
                        {log.userName && (
                          <span className="truncate text-[13px] text-ink-muted">
                            {log.userName}
                          </span>
                        )}
                      </div>

                      {canDelLog && (
                        <AnimatePresence mode="popLayout" initial={false}>
                          {confirming ? (
                            <m.div
                              key="confirm-bar"
                              data-inline-confirm="cook-log"
                              initial={reduce ? false : { opacity: 0, scale: 0.94, x: 6 }}
                              animate={{ opacity: 1, scale: 1, x: 0 }}
                              exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.94, x: 4, transition: { duration: 0.14, ease: EASINGS.exit } }}
                              transition={reduce ? { duration: 0 } : { duration: 0.18, ease: EASINGS.out }}
                              className="flex shrink-0 items-center"
                            >
                              <CookLogConfirmButtons
                                logId={log.id}
                                busy={busyRow}
                                cancelLabel={t('common.cancel')}
                                confirmLabel={t('common.confirm')}
                                onCancel={cancelConfirmCookLog}
                                onConfirm={() => void handleDeleteCookLog(log.id)}
                              />
                            </m.div>
                          ) : (
                            <m.button
                              key="delete-trigger"
                              ref={(el) => {
                                if (el && restoreFocusLogIdRef.current === log.id) {
                                  restoreFocusLogIdRef.current = null;
                                  el.focus({ preventScroll: true });
                                }
                              }}
                              type="button"
                              data-cook-log-delete={log.id}
                              disabled={busyRow}
                              onClick={() => openConfirmCookLog(log.id)}
                              aria-label={t('common.delete')}
                              initial={reduce ? false : { opacity: 0 }}
                              animate={{ opacity: 1 }}
                              exit={{ opacity: 0, transition: { duration: reduce ? 0 : 0.1 } }}
                              transition={{ duration: reduce ? 0 : 0.14 }}
                              className="group/del -mr-2 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] disabled:opacity-45"
                            >
                              <span
                                data-press-inner="true"
                                className="inline-flex size-8 items-center justify-center rounded-full transition-[transform,scale,background-color,color] duration-100 group-hover/del:bg-danger-bg group-hover/del:text-danger group-active/del:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/del:scale-100"
                              >
                                <Trash2Icon size={15} />
                              </span>
                            </m.button>
                          )}
                        </AnimatePresence>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {!canEdit && (
            <p className="border-t border-hairline pt-4 text-[12px] leading-relaxed text-ink-muted">
              {t('dishform.readOnlyHint')}
            </p>
          )}
        </m.div>
      ) : (
        /* =================================================================
           EDIT / CREATE MODE — Clean Cardless V2 Form
           ================================================================= */
        <m.form
          key="dish-edit-mode"
          data-dish-sheet-mode="edit"
          initial={reduce ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduce ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -4, transition: { duration: 0.12, ease: EASINGS.exit } }}
          transition={reduce ? { duration: 0 } : { duration: 0.15, ease: EASINGS.out }}
          onSubmit={handleSave}
          className="space-y-5 pb-4"
        >
          {/* Photo Upload (Create mode only; existing dish photos are managed safely in DishPhotoGallery) */}
          {!isEdit ? (
            <div className="space-y-3">
              <div className="relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-[20px] bg-surface-muted sm:aspect-[21/9] sm:max-h-[210px]">
                {shownPhotoUrl ? (
                  <>
                    {!coverBroken ? (
                      <img
                        src={shownPhotoUrl}
                        alt={name || t('dishform.photo')}
                        onError={() => setCoverBroken(true)}
                        className="size-full object-cover"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-ink-muted">
                        <SteamBowlIcon size={28} strokeWidth={1.6} />
                        <span className="text-[13px] font-medium">{t('photo.err.BAD_FILE')}</span>
                      </div>
                    )}
                    {pickedIsLive && (
                      <span className="pointer-events-none absolute start-2.5 top-2.5 rounded-full bg-hero-dark/75 px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-white backdrop-blur-sm">
                        LIVE
                      </span>
                    )}
                    {canEdit && pickedFile && (
                      <button
                        type="button"
                        data-dish-photo-remove="true"
                        onClick={handleClearPhoto}
                        aria-label={t('common.delete')}
                        className="absolute end-1.5 top-1.5 inline-flex size-11 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 active:scale-[0.94] focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
                      >
                        <span className="inline-flex size-8 items-center justify-center rounded-full bg-hero-dark/72 text-[var(--ink-on-dark)] backdrop-blur-md">
                          <XIcon size={16} />
                        </span>
                      </button>
                    )}
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-2 text-ink-muted">
                    <SteamBowlIcon size={28} strokeWidth={1.6} />
                    <span className="text-[13px] font-medium">{t('dishform.photo')}</span>
                  </div>
                )}

                {compressing && (
                  <div className="absolute inset-0 flex items-center justify-center bg-hero-dark/55 backdrop-blur-xs">
                    <span className="rounded-full bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink">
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
              {createPhotoInvalid === 'heic' && (
                <p
                  role="alert"
                  data-invalid-kind="heic"
                  className="text-[13px] font-medium text-danger"
                >
                  {locale === 'en'
                    ? 'HEIC/HEIF/AVIF originals are not supported directly. Please convert to JPG or PNG first.'
                    : '暂不支持直接上传 HEIC/HEIF/AVIF 原图，请先转为 JPG/PNG 后再上传。'}
                </p>
              )}
            </div>
          ) : (
            <div
              data-edit-photo-gallery-hint="true"
              className="flex items-center justify-between gap-3 rounded-[16px] border border-hairline bg-surface-muted/60 px-3.5 py-2.5"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="size-12 shrink-0 overflow-hidden rounded-[10px] bg-surface">
                  {existingPhotoUrl && !coverBroken ? (
                    <img
                      src={existingPhotoUrl}
                      alt={name || t('dishform.photo')}
                      onError={() => setCoverBroken(true)}
                      className="size-full object-cover"
                    />
                  ) : (
                    <div className="flex size-full items-center justify-center text-ink-muted">
                      <SteamBowlIcon size={20} strokeWidth={1.6} />
                    </div>
                  )}
                </div>
                <p className="min-w-0 text-[12.5px] leading-snug text-ink-muted">
                  {locale === 'en'
                    ? `${liveGalleryPhotos.length} photo(s) · Add, set cover, or delete photos in the dish gallery.`
                    : `当前共 ${liveGalleryPhotos.length} 张照片 · 添加、设主图或删除请回到详情相册操作`}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => setEditing(false)}
              >
                {locale === 'en' ? 'Gallery' : '管理相册'}
              </Button>
            </div>
          )}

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

          {/* 2-Level Category / Subcategory Pills (V2 Tactile Pills, >=44px touch targets) */}
          {rootCats.length > 0 && (
            <div className="space-y-3.5">
              <div>
                <FieldLabel>{t('dishform.category')}</FieldLabel>
                <div className="flex flex-wrap gap-2">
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
                          'min-h-[44px] min-w-[44px] cursor-pointer select-none rounded-full px-4 text-[13px] font-semibold',
                          'transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] not-disabled:active:scale-[0.96]',
                          'disabled:cursor-not-allowed disabled:opacity-60',
                          active
                            ? 'bg-action text-action-fg'
                            : 'bg-surface-muted text-ink hover:bg-surface-hover',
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
                  <div className="flex flex-wrap gap-2">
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
                            'min-h-[44px] min-w-[44px] cursor-pointer select-none rounded-full px-3.5 text-[12px] font-medium',
                            'transition-[background-color,color,transform] duration-150 ease-[var(--ease-out)] not-disabled:active:scale-[0.96]',
                            'disabled:cursor-not-allowed disabled:opacity-60',
                            active
                              ? 'bg-brand-wash font-semibold text-brand-text'
                              : 'bg-surface-muted text-ink-secondary hover:bg-surface-hover hover:text-ink',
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

          {/* Prep Menu Fields (stage progress, recipe Markdown, source URL) */}
          {isPrep && (
            <div className="space-y-4 border-t border-hairline pt-4">
              <div>
                <FieldLabel>
                  {locale === 'en' ? 'Learning stage' : '预备进度'}
                </FieldLabel>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { id: 'wishlist', zh: '愿望单', en: 'Wishlist' },
                      { id: 'learning', zh: '学习中', en: 'Learning' },
                      { id: 'learned', zh: '已学会', en: 'Learned' },
                    ] as const
                  ).map((opt) => {
                    const active = prepKind === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!canEdit || busy}
                        aria-pressed={active}
                        onClick={() => setPrepKind(opt.id)}
                        className={cn(
                          'min-h-[44px] min-w-[44px] cursor-pointer rounded-full px-4 text-[13px] font-semibold transition-colors',
                          active
                            ? 'bg-action text-action-fg'
                            : 'bg-surface-muted text-ink hover:bg-surface-hover',
                        )}
                      >
                        {locale === 'en' ? opt.en : opt.zh}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <FieldLabel htmlFor="dish-form-recipe-md">
                  {locale === 'en' ? 'Recipe / Notes (Markdown)' : '做法与食谱（支持 Markdown）'}
                </FieldLabel>
                <Textarea
                  id="dish-form-recipe-md"
                  rows={4}
                  disabled={!canEdit || busy}
                  value={recipeMd}
                  onChange={(e) => setRecipeMd(e.target.value)}
                  placeholder={
                    locale === 'en'
                      ? 'Ingredients and key steps…'
                      : '记录主料、步骤和火候要点…'
                  }
                />
              </div>

              <div>
                <FieldLabel htmlFor="dish-form-source-url">
                  {locale === 'en' ? 'Reference URL (optional)' : '参考视频 / 链接（选填）'}
                </FieldLabel>
                <Input
                  id="dish-form-source-url"
                  type="url"
                  disabled={!canEdit || busy}
                  value={sourceUrl}
                  onChange={(e) => setSourceUrl(e.target.value)}
                  placeholder="https://..."
                />
              </div>
            </div>
          )}

          {/* Everyday Pick Switch — Clean Hairline Row */}
          <div className="border-y border-hairline py-3">
            <Switch
              checked={pinned}
              onChange={setPinned}
              disabled={!canEdit || busy}
              label={t('dishform.pinned')}
              description={t('dishform.pinnedDesc')}
            />
          </div>

          {/* Archive / Restore + Inline Delete Confirmation */}
          {isEdit && dish && canEdit && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button
                variant="secondary"
                size="md"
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
                  size="md"
                  disabled={busy}
                  leadingIcon={<Trash2Icon size={15} />}
                  onClick={() => setConfirmDelete(true)}
                >
                  {t('common.delete')}
                </Button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[13px] font-medium text-danger">
                    {locale === 'en' ? 'Delete dish?' : '确定删除？'}
                  </span>
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    variant="danger"
                    size="md"
                    loading={deleting}
                    onClick={() => void handleDeleteDish()}
                  >
                    {t('common.confirm')}
                  </Button>
                </div>
              )}
            </div>
          )}
        </m.form>
      )}
      </AnimatePresence>
    </DialogSheet>
  );
}
