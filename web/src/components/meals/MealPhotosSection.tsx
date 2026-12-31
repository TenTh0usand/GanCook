import React, { useMemo, useState, type RefObject } from 'react';
import { RefreshCwIcon } from '@/components/icons';
import { Button, useToast } from '@/components/ui';
import { useOptionalFridge } from '@/context/FridgeContext';
import { useI18n } from '@/i18n';
import {
  MealPhotoGrid,
  MealPhotoPicker,
  type MealShot,
  type PhotoKey,
  type PhotoSelection,
} from '@/kit/meal-live';
import { ApiError, api } from '@/lib/api';
import { compressImage, isAndroidMotionPhoto } from '@/lib/compress-image';
import type { MealPhotoItem } from '@/lib/types';

const MAX_MEAL_PHOTOS = 60;

export interface MealPhotosSectionProps {
  mealId: string;
  photos: MealPhotoItem[];
  wallShots: readonly MealShot[];
  coverKey: PhotoKey | null;
  canAdd: boolean;
  headingRef?: RefObject<HTMLHeadingElement | null>;
  onOpenPhoto: (key: PhotoKey) => void;
  onPhotosChanged: () => Promise<void> | void;
  onPhotoAdded?: (photo: MealPhotoItem) => void;
}

interface UploadProgress {
  current: number;
  total: number;
  phase: 'compressing' | 'uploading';
}

export function MealPhotosSection({
  mealId,
  photos,
  wallShots,
  coverKey,
  canAdd,
  headingRef,
  onOpenPhoto,
  onPhotosChanged,
  onPhotoAdded,
}: MealPhotosSectionProps) {
  const { t } = useI18n();
  const fridge = useOptionalFridge();
  const toast = useToast();

  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [failedFiles, setFailedFiles] = useState<File[]>([]);

  const usingReviewFallback = useMemo(() => {
    const mealCount = photos.filter((p) => p.source === 'meal').length;
    const reviewCount = photos.filter((p) => p.source === 'review').length;
    return mealCount === 0 && reviewCount > 0;
  }, [photos]);

  const refreshQuietly = async () => {
    try {
      await onPhotosChanged();
    } catch {
      // Refresh failure must not trigger duplicate file re-upload
    }
  };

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
      try {
        const isMotion = await isAndroidMotionPhoto(file);
        let prepared = file;
        if (!isMotion) {
          setUploadProgress({ current: i + 1, total: queue.length, phase: 'compressing' });
          prepared = await compressImage(file, {
            maxSide: 2048,
            maxBytes: 2 * 1024 * 1024,
            preset: 'photo',
          });
        }
        setUploadProgress({ current: i + 1, total: queue.length, phase: 'uploading' });
        const { photo } = await api.meals.uploadPhoto(mealId, prepared, 'meal');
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
      await refreshQuietly();
    }
    if (nextFailed.length > 0) {
      toast.error(t('photo.err.NETWORK'));
    }
  };

  const uploadLiveSelection = async (file: File, video?: File) => {
    const remaining = Math.max(0, MAX_MEAL_PHOTOS - photos.length);
    if (remaining <= 0) {
      const msg = t('photo.err.LIMIT_MEAL');
      toast.error(msg);
      throw new Error(msg);
    }
    try {
      const { photo } = await api.meals.uploadPhoto(mealId, {
        file,
        video,
        source: 'meal',
      });
      onPhotoAdded?.(photo);
      await refreshQuietly();
    } catch (err) {
      const msg =
        err instanceof ApiError && err.code === 'PHOTO_LIMIT_REACHED'
          ? t('photo.err.LIMIT_MEAL')
          : err instanceof ApiError
            ? err.message
            : t('photo.err.NETWORK');
      toast.error(msg);
      throw err;
    }
  };

  const handleSelect = async (pick: PhotoSelection) => {
    if (!canAdd) throw new Error('Forbidden');
    switch (pick.kind) {
      case 'photo':
        await uploadBatch(pick.files);
        return;
      case 'android':
        await uploadLiveSelection(pick.original);
        return;
      case 'iphone':
        await uploadLiveSelection(pick.still, pick.movie);
        return;
    }
  };

  return (
    <section className="space-y-4 border-t border-hairline pt-6">
      {/* Section Header */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-baseline gap-2 pt-1">
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink outline-none"
          >
            {t('photo.title')}
          </h2>
          <span className="text-[15px] font-medium tabular-nums text-ink-muted">
            {photos.length}/{MAX_MEAL_PHOTOS}
          </span>
        </div>

        <MealPhotoPicker
          multiple
          disabled={!canAdd || Boolean(uploadProgress) || photos.length >= MAX_MEAL_PHOTOS}
          onSelect={handleSelect}
          onGuide={fridge?.openGuide}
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

      {/* Failed Uploads Retry Bar (regular batch partial-failure queue) */}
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
        <p className="text-[13px] text-ink-muted">{t('photo.fromReviews')}</p>
      )}

      {/* TableKit Photo Mosaic (9-grid: top-left crown, top-right read-only LIVE, bottom-right votes) */}
      <MealPhotoGrid photos={wallShots} cover={coverKey} onOpen={onOpenPhoto} />
    </section>
  );
}
