import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m } from 'motion/react';
import {
  CameraIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CrownIcon,
  HeartIcon,
  RefreshCwIcon,
  Trash2Icon,
  XIcon,
} from '@/components/icons';
import {
  Avatar,
  Badge,
  Button,
  PhotoPickerPair,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { compressImage } from '@/lib/compress-image';
import { cn, formatTimeHHMM, uploadUrl } from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
import type { MealPhotoItem } from '@/lib/types';

const MAX_MEAL_PHOTOS = 60;

export interface MealPhotosSectionProps {
  mealId: string;
  photos: MealPhotoItem[];
  coverPhotoId: string | null;
  onPhotosChanged: () => Promise<void> | void;
  onPhotoAdded?: (photo: MealPhotoItem) => void;
  onPhotoDeleted?: (photoId: string) => void;
}

interface UploadProgress {
  current: number;
  total: number;
  phase: 'compressing' | 'uploading';
}

export function MealPhotosSection({
  mealId,
  photos,
  coverPhotoId,
  onPhotosChanged,
  onPhotoAdded,
  onPhotoDeleted,
}: MealPhotosSectionProps) {
  const { timezone } = useApp();
  const { t } = useI18n();
  const toast = useToast();
  const reduce = useLiveReducedMotion();

  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [failedFiles, setFailedFiles] = useState<File[]>([]);
  const [lightboxIdx, setLightboxIdx] = useState<number | null>(null);
  const [closingLightbox, setClosingLightbox] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [brokenThumbIds, setBrokenThumbIds] = useState<ReadonlySet<string>>(() => new Set());
  const [brokenFullIds, setBrokenFullIds] = useState<ReadonlySet<string>>(() => new Set());

  const lightboxRef = useRef<HTMLDialogElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const closingRef = useRef(false);
  const openerRef = useRef<HTMLElement | null>(null);
  const deletingRef = useRef(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const mealPhotos = useMemo(
    () => photos.filter((p) => p.source === 'meal'),
    [photos],
  );
  const reviewPhotos = useMemo(
    () => photos.filter((p) => p.source === 'review'),
    [photos],
  );
  const usingReviewFallback = mealPhotos.length === 0 && reviewPhotos.length > 0;
  const displayPhotos = usingReviewFallback ? reviewPhotos : mealPhotos;

  const activePhoto =
    lightboxIdx !== null && displayPhotos[lightboxIdx]
      ? displayPhotos[lightboxIdx]
      : null;

  const finishCloseLightbox = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    const dialog = lightboxRef.current;
    if (dialog?.open) dialog.close();
    closingRef.current = false;
    setClosingLightbox(false);
    setLightboxIdx(null);
    setZoomed(false);
    setConfirmDeleteId(null);
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) {
      requestAnimationFrame(() => opener.focus({ preventScroll: true }));
    }
  }, []);

  const closeLightbox = useCallback(() => {
    if (closingRef.current) return;
    const dialog = lightboxRef.current;
    if (!dialog || !dialog.open) {
      finishCloseLightbox();
      return;
    }
    closingRef.current = true;
    setClosingLightbox(true);
    setConfirmDeleteId(null);
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(
      finishCloseLightbox,
      reduce ? 90 : 200,
    );
  }, [finishCloseLightbox, reduce]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  // Sync native <dialog> showModal / close — NEVER cancel an active close timer!
  useEffect(() => {
    const dialog = lightboxRef.current;
    if (!dialog) return;
    if (closingRef.current) return;
    if (activePhoto) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [activePhoto]);

  const goPrev = useCallback(() => {
    if (closingRef.current) return;
    setZoomed(false);
    setConfirmDeleteId(null);
    setLightboxIdx((idx) => {
      if (idx === null || displayPhotos.length <= 1) return idx;
      return (idx - 1 + displayPhotos.length) % displayPhotos.length;
    });
  }, [displayPhotos.length]);

  const goNext = useCallback(() => {
    if (closingRef.current) return;
    setZoomed(false);
    setConfirmDeleteId(null);
    setLightboxIdx((idx) => {
      if (idx === null || displayPhotos.length <= 1) return idx;
      return (idx + 1) % displayPhotos.length;
    });
  }, [displayPhotos.length]);

  // Keyboard nav inside lightbox (strictly disabled once closing starts)
  useEffect(() => {
    if (lightboxIdx === null || closingLightbox) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (closingRef.current) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
        }
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIdx, closingLightbox, goPrev, goNext]);

  const uploadBatch = async (files: File[]) => {
    if (files.length === 0 || uploadProgress) return;
    const remaining = Math.max(0, MAX_MEAL_PHOTOS - photos.length);
    if (remaining <= 0) {
      toast.error(t('photo.err.LIMIT_MEAL'));
      return;
    }

    let queue = files;
    if (files.length > remaining) {
      toast.info(t('photo.tooMany', { n: remaining }));
      queue = files.slice(0, remaining);
    }

    const nextFailed: File[] = [];
    let uploadedCount = 0;

    for (let i = 0; i < queue.length; i++) {
      const file = queue[i];
      setUploadProgress({ current: i + 1, total: queue.length, phase: 'compressing' });
      try {
        const compressed = await compressImage(file, {
          maxSide: 2048,
          maxBytes: 2 * 1024 * 1024,
          preset: 'photo',
        });
        setUploadProgress({ current: i + 1, total: queue.length, phase: 'uploading' });
        const { photo } = await api.meals.uploadPhoto(mealId, compressed, 'meal');
        uploadedCount += 1;
        onPhotoAdded?.(photo);
      } catch (err) {
        nextFailed.push(file);
        if (err instanceof ApiError && err.code === 'PHOTO_LIMIT_REACHED') {
          toast.error(t('photo.err.LIMIT_MEAL'));
          break;
        }
      }
    }

    setUploadProgress(null);
    setFailedFiles(nextFailed);

    if (uploadedCount > 0) {
      await onPhotosChanged();
    }
    if (nextFailed.length > 0) {
      toast.error(t('photo.err.NETWORK'));
    }
  };

  const handleDeletePhoto = async (photo: MealPhotoItem) => {
    if (closingRef.current || deletingRef.current || confirmDeleteId !== photo.id) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      await api.photos.delete(photo.id);
      onPhotoDeleted?.(photo.id);
      setConfirmDeleteId(null);
      if (displayPhotos.length <= 1) {
        closeLightbox();
      } else if (lightboxIdx !== null && lightboxIdx >= displayPhotos.length - 1) {
        setLightboxIdx(Math.max(0, displayPhotos.length - 2));
      }
      await onPhotosChanged();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if (closingRef.current || e.touches.length !== 1) return;
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (closingRef.current || !start || zoomed || e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dy) > 72 && Math.abs(dy) > Math.abs(dx)) {
      if (dy > 0) closeLightbox();
      return;
    }
    if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
      if (dx > 0) goPrev();
      else goNext();
    }
  };

  return (
    <section className="space-y-4 border-t border-hairline pt-6">
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
            {t('photo.title')}
          </h2>
          <span className="text-[15px] font-medium tabular-nums text-ink-muted">
            {photos.length}/{MAX_MEAL_PHOTOS}
          </span>
        </div>

        <PhotoPickerPair
          multiple
          disabled={Boolean(uploadProgress) || photos.length >= MAX_MEAL_PHOTOS}
          onFiles={uploadBatch}
        />
      </div>

      {/* Live Upload Progress Pill */}
      {uploadProgress && (
        <div className="flex items-center gap-2.5 rounded-[16px] bg-brand-wash px-4 py-2.5 text-[13px] font-medium text-brand-wash-fg">
          <span
            aria-hidden="true"
            className="inline-block size-3.5 shrink-0 rounded-full border-2 border-current border-t-transparent animate-spin motion-reduce:animate-none"
          />
          <span className="flex-1">
            {uploadProgress.phase === 'compressing'
              ? t('photo.compressing')
              : t('common.submitting')}
          </span>
          <span className="tabular-nums font-semibold">
            {uploadProgress.current}/{uploadProgress.total}
          </span>
        </div>
      )}

      {/* Failed Uploads Retry Bar */}
      {failedFiles.length > 0 && !uploadProgress && (
        <div className="flex items-center justify-between gap-2 rounded-[16px] bg-danger-bg px-4 py-2.5 text-[13px] text-danger">
          <span className="font-medium">
            {t('photo.err.NETWORK')} ({failedFiles.length})
          </span>
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<RefreshCwIcon size={13} />}
            onClick={() => {
              const retryQueue = failedFiles;
              setFailedFiles([]);
              void uploadBatch(retryQueue);
            }}
          >
            {t('photo.retry')}
          </Button>
        </div>
      )}

      {/* Fallback Hint when only review photos exist */}
      {usingReviewFallback && (
        <p className="text-[13px] text-ink-muted">
          {t('photo.fromReviews')}
        </p>
      )}

      {/* 3-Column (4-col desktop) Crisp Photo Mosaic or Quiet Empty Placeholder */}
      {displayPhotos.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-[18px] bg-surface-muted/65 px-4 py-8 text-center">
          <CameraIcon size={24} className="mb-2 text-ink-muted opacity-75" />
          <p className="text-[13px] text-ink-muted">{t('photo.empty')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-2.5 lg:grid-cols-4">
          {displayPhotos.map((photo, idx) => {
            const src = uploadUrl(photo.thumbPath) ?? uploadUrl(photo.path);
            const isCoverWinner = photo.id === coverPhotoId && photo.votes > 0;
            return (
              <button
                key={photo.id}
                type="button"
                aria-label={`${t('photo.view')} ${idx + 1}`}
                onClick={(e) => {
                  openerRef.current = e.currentTarget;
                  closingRef.current = false;
                  setZoomed(false);
                  setConfirmDeleteId(null);
                  setLightboxIdx(idx);
                }}
                className="group relative aspect-square cursor-pointer overflow-hidden rounded-[16px] bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
              >
                {src && !brokenThumbIds.has(photo.id) ? (
                  <img
                    src={src}
                    alt=""
                    loading="lazy"
                    onError={() =>
                      setBrokenThumbIds((prev) => new Set(prev).add(photo.id))
                    }
                    className="size-full object-cover transition-transform duration-300 ease-[var(--ease-out)] group-hover:scale-[1.035] group-active:scale-[0.98]"
                  />
                ) : (
                  <span className="flex size-full items-center justify-center text-ink-muted/70">
                    <CameraIcon size={22} />
                  </span>
                )}
                {isCoverWinner && (
                  <span
                    aria-hidden="true"
                    className="absolute left-2 top-2 inline-flex size-6 items-center justify-center rounded-full bg-[#fffefa]/92 text-[var(--gc-orange-light)] backdrop-blur-sm"
                  >
                    <CrownIcon size={13} strokeWidth={2.2} />
                  </span>
                )}
                {photo.votes > 0 && (
                  <span className="absolute bottom-2 right-2 inline-flex items-center gap-0.5 rounded-full bg-hero-dark/70 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[var(--ink-on-dark)] backdrop-blur-sm">
                    <HeartIcon size={10} />
                    {photo.votes}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* Fullscreen Native <dialog> Lightbox (250ms open / 200ms close via CSS) */}
      <dialog
        ref={lightboxRef}
        data-closing={closingLightbox ? 'true' : undefined}
        onCancel={(e) => {
          e.preventDefault();
          closeLightbox();
        }}
        onClick={(e) => {
          if (e.target === lightboxRef.current) closeLightbox();
        }}
        className="gc-lightbox fixed inset-0 m-0 h-dvh w-screen max-h-dvh max-w-none border-0 bg-hero-dark/96 p-0 text-[var(--ink-on-dark)] overscroll-contain backdrop:bg-hero-dark/95 backdrop:overflow-hidden backdrop:overscroll-contain"
      >
        {activePhoto && (
          <div
            className={cn(
              'flex h-dvh w-full flex-col justify-between',
              closingLightbox && 'pointer-events-none',
            )}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            {/* Top Bar */}
            <div
              className="flex items-center justify-between gap-3 px-4 py-3"
              style={{ paddingTop: 'max(12px, var(--safe-t))' }}
            >
              <span className="rounded-full bg-white/10 px-3 py-1 font-mono text-xs font-semibold tabular-nums">
                {(lightboxIdx ?? 0) + 1} / {displayPhotos.length}
              </span>
              <button
                type="button"
                onClick={closeLightbox}
                aria-label={t('photo.close')}
                className="group/lbx inline-flex size-11 cursor-pointer items-center justify-center rounded-full bg-white/10 text-white transition-colors duration-150 hover:bg-white/20"
              >
                <span
                  data-press-inner="true"
                  className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/lbx:scale-[0.94] motion-reduce:group-active/lbx:scale-100"
                >
                  <XIcon size={20} />
                </span>
              </button>
            </div>

            {/* Main Photo Viewport */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3">
              {displayPhotos.length > 1 && (
                <button
                  type="button"
                  onClick={goPrev}
                  aria-label={t('photo.prev')}
                  className="group/prev absolute left-3 z-10 hidden sm:inline-flex size-11 cursor-pointer items-center justify-center rounded-full bg-white/12 text-white backdrop-blur-sm transition-colors duration-150 hover:bg-white/22"
                >
                  <span
                    data-press-inner="true"
                    className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/prev:scale-[0.94] motion-reduce:group-active/prev:scale-100"
                  >
                    <ChevronLeftIcon size={22} />
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setZoomed((z) => !z)}
                className="flex max-h-full max-w-full cursor-zoom-in items-center justify-center focus-visible:outline-2 focus-visible:outline-brand"
              >
                <AnimatePresence mode="wait" initial={false}>
                  {(() => {
                    const fullSrc = uploadUrl(activePhoto.path) ?? uploadUrl(activePhoto.thumbPath);
                    if (!fullSrc || brokenFullIds.has(activePhoto.id)) {
                      return (
                        <m.div
                          key={`broken-${activePhoto.id}`}
                          initial={reduce ? false : { opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={
                            reduce
                              ? { duration: 0.08 }
                              : { duration: 0.18, ease: EASINGS.out }
                          }
                          className="flex flex-col items-center justify-center gap-2.5 rounded-2xl bg-white/8 px-8 py-12 text-[var(--ink-on-dark-muted)]"
                        >
                          <CameraIcon size={32} />
                          <span className="text-sm">{t('photo.err.BAD_FILE')}</span>
                        </m.div>
                      );
                    }
                    return (
                      <m.img
                        key={`full-${activePhoto.id}`}
                        src={fullSrc}
                        alt=""
                        initial={reduce ? false : { opacity: 0.35, scale: 0.985 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={reduce ? { opacity: 0 } : { opacity: 0.35 }}
                        transition={
                          reduce
                            ? { duration: 0.08 }
                            : { duration: 0.18, ease: EASINGS.out }
                        }
                        onError={() =>
                          setBrokenFullIds((prev) => new Set(prev).add(activePhoto.id))
                        }
                        className={cn(
                          'max-h-[72dvh] max-w-full rounded-xl object-contain transition-transform duration-200 ease-[var(--ease-out)]',
                          zoomed && 'scale-[1.65] cursor-zoom-out',
                        )}
                      />
                    );
                  })()}
                </AnimatePresence>
              </button>

              {displayPhotos.length > 1 && (
                <button
                  type="button"
                  onClick={goNext}
                  aria-label={t('photo.next')}
                  className="group/next absolute right-3 z-10 hidden sm:inline-flex size-11 cursor-pointer items-center justify-center rounded-full bg-white/12 text-white backdrop-blur-sm transition-colors duration-150 hover:bg-white/22"
                >
                  <span
                    data-press-inner="true"
                    className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/next:scale-[0.94] motion-reduce:group-active/next:scale-100"
                  >
                    <ChevronRightIcon size={22} />
                  </span>
                </button>
              )}
            </div>

            {/* Bottom Metadata & Controls */}
            <div
              className="space-y-2 border-t border-white/10 bg-hero-dark/90 px-4 pt-3 backdrop-blur-md"
              style={{ paddingBottom: 'max(16px, calc(var(--safe-b) + 12px))' }}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar
                    name={activePhoto.userName ?? '?'}
                    avatarPath={activePhoto.userAvatarPath}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-white">
                      {activePhoto.userName ?? '—'}
                    </div>
                    <div className="font-mono text-xs tabular-nums text-[var(--ink-on-dark-muted)]">
                      {formatTimeHHMM(activePhoto.createdAt, timezone)}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {activePhoto.votes > 0 && (
                    <Badge tone="brand" size="sm" icon={<HeartIcon size={12} />}>
                      <span className="font-mono tabular-nums">
                        {t('vote.count', { n: activePhoto.votes })}
                      </span>
                    </Badge>
                  )}

                  {activePhoto.canDelete && (
                    confirmDeleteId === activePhoto.id ? (
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={deleting}
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-white hover:bg-white/10 hover:text-white"
                        >
                          {t('common.cancel')}
                        </Button>
                        <Button
                          variant="danger"
                          size="sm"
                          loading={deleting}
                          onClick={() => void handleDeletePhoto(activePhoto)}
                        >
                          {t('common.confirm')}
                        </Button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(activePhoto.id)}
                        aria-label={t('common.delete')}
                        className="group/lbdel inline-flex size-11 cursor-pointer items-center justify-center rounded-full bg-white/10 text-danger transition-colors duration-150 hover:bg-danger-solid hover:text-white"
                      >
                        <span
                          data-press-inner="true"
                          className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/lbdel:scale-[0.94] motion-reduce:group-active/lbdel:scale-100"
                        >
                          <Trash2Icon size={17} />
                        </span>
                      </button>
                    )
                  )}
                </div>
              </div>

              {displayPhotos.length > 1 && (
                <div className="flex items-center justify-between text-[11px] text-[var(--ink-on-dark-muted)]">
                  <button
                    type="button"
                    onClick={goPrev}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-full px-2 text-white/80 hover:bg-white/10 sm:hidden"
                  >
                    <ChevronLeftIcon size={15} />
                    {t('photo.prev')}
                  </button>
                  <span className="mx-auto text-center">{t('photo.lightboxHint')}</span>
                  <button
                    type="button"
                    onClick={goNext}
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-full px-2 text-white/80 hover:bg-white/10 sm:hidden"
                  >
                    {t('photo.next')}
                    <ChevronRightIcon size={15} />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </dialog>
    </section>
  );
}
