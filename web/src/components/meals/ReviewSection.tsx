import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, m, useIsPresent } from 'motion/react';
import {
  CameraIcon,
  CheckIcon,
  RadarIcon,
  StarIcon,
  XIcon,
} from '@/components/icons';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
import {
  Avatar,
  Badge,
  Button,
  HalfStarsDisplay,
  HalfStarsPicker,
  PhotoPickerPair,
  RadarChart,
  Segmented,
  Textarea,
  useToast,
} from '@/components/ui';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { compressImage } from '@/lib/compress-image';
import { cn, formatScoreX10, uploadUrl } from '@/lib/format';
import { FLAVOR_DIMS } from '@/lib/roles';
import type {
  FlavorDimKey,
  MealDetail,
  MealPhotoItem,
  ReviewItem,
  ReviewMode,
  UserSummary,
} from '@/lib/types';

const MAX_REVIEW_PHOTOS = 6;

export interface ReviewSectionProps {
  mealId: string;
  reviews: ReviewItem[];
  myReview: ReviewItem | null;
  avgDims: MealDetail['avgDims'];
  avgScoreX10: number | null;
  photos: MealPhotoItem[];
  currentUser: UserSummary | null;
  onRefresh: () => Promise<void> | void;
  /** Incrementing signal from desktop sticky rail to directly open review editor & focus */
  openEditSignal?: number;
}

function averageDimsX10(
  dims: Partial<Record<FlavorDimKey, number>>,
): number | null {
  let sum = 0;
  let cnt = 0;
  for (const d of FLAVOR_DIMS) {
    const v = dims[d.key];
    if (typeof v === 'number' && v >= 10) {
      sum += v;
      cnt += 1;
    }
  }
  if (cnt === 0) return null;
  return Math.max(10, Math.min(50, Math.round(sum / cnt)));
}

function ReviewConfirmBarGuard({
  photoId,
  locale,
  deleting,
  cancelLabel,
  deleteLabel,
  onCancel,
  onConfirm,
}: {
  photoId: string;
  locale: 'zh' | 'en';
  deleting: boolean;
  cancelLabel: string;
  deleteLabel: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isPresent = useIsPresent();
  const guardRef = useRef<HTMLDivElement>(null);
  const locked = !isPresent || deleting;

  useLayoutEffect(() => {
    const el = guardRef.current;
    if (el) el.inert = !isPresent;
  }, [isPresent]);

  return (
    <div
      ref={guardRef}
      className={cn(
        'flex w-full flex-wrap items-center justify-between gap-2',
        !isPresent && 'pointer-events-none',
      )}
    >
      <span className="text-[13px] font-medium text-danger">
        {locale === 'en'
          ? 'Remove this review photo?'
          : '确定移除这张附带照片？'}
      </span>
      <div className="flex items-center gap-2">
        <Button
          variant="secondary"
          size="md"
          data-review-photo-cancel="true"
          disabled={locked}
          className="px-3.5 text-[13px]"
          onClick={onCancel}
        >
          {cancelLabel}
        </Button>
        <Button
          variant="danger"
          size="md"
          data-review-photo-confirm={photoId}
          disabled={!isPresent}
          loading={deleting}
          className="px-3.5 text-[13px]"
          onClick={onConfirm}
        >
          {deleteLabel}
        </Button>
      </div>
    </div>
  );
}

export function ReviewSection({
  mealId,
  reviews,
  myReview,
  avgDims,
  avgScoreX10,
  photos,
  currentUser,
  onRefresh,
  openEditSignal = 0,
}: ReviewSectionProps) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const reduce = useLiveReducedMotion();
  const composerRef = React.useRef<HTMLDivElement>(null);

  const [editing, setEditing] = useState<boolean>(() => !myReview);
  const [mode, setMode] = useState<ReviewMode>(() =>
    myReview?.mode === 'sci' ? 'sci' : 'simple',
  );
  const [simpleScore, setSimpleScore] = useState<number | null>(
    () => myReview?.scoreX10 ?? null,
  );
  const [dims, setDims] = useState<Partial<Record<FlavorDimKey, number>>>(
    () => myReview?.dims ?? {},
  );
  const [manualOverall, setManualOverall] = useState<number | null>(() => {
    if (myReview?.mode === 'sci' && myReview.dims) {
      const avg = averageDimsX10(myReview.dims);
      return avg !== null && avg !== myReview.scoreX10 ? myReview.scoreX10 : null;
    }
    return null;
  });
  const [comment, setComment] = useState<string>(() => myReview?.comment ?? '');
  const [submitting, setSubmitting] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null);
  const [confirmDeletePhotoId, setConfirmDeletePhotoId] = useState<string | null>(null);
  const confirmDeletePhotoRef = useRef<string | null>(null);
  const deletingPhotoRef = useRef(false);
  const [brokenPhotoIds, setBrokenPhotoIds] = useState<ReadonlySet<string>>(() => new Set());

  const openConfirmDeletePhoto = (photoId: string) => {
    const next = confirmDeletePhotoRef.current === photoId ? null : photoId;
    confirmDeletePhotoRef.current = next;
    setConfirmDeletePhotoId(next);
  };

  const cancelConfirmDeletePhoto = () => {
    const prevId = confirmDeletePhotoRef.current;
    confirmDeletePhotoRef.current = null;
    setConfirmDeletePhotoId(null);
    if (prevId) {
      requestAnimationFrame(() => {
        document
          .querySelector<HTMLButtonElement>(`[data-review-photo-remove="${prevId}"]`)
          ?.focus({ preventScroll: true });
      });
    }
  };

  // Directly open review composer & focus when triggered from desktop right rail
  useEffect(() => {
    if (openEditSignal <= 0) return;
    setEditing(true);
    requestAnimationFrame(() => {
      composerRef.current?.focus({ preventScroll: true });
    });
  }, [openEditSignal]);

  // Keep form synchronized when navigating to a different meal or after initial load
  useEffect(() => {
    if (!myReview) {
      setEditing(true);
      setMode('simple');
      setSimpleScore(null);
      setDims({});
      setManualOverall(null);
      setComment('');
      return;
    }
    setMode(myReview.mode === 'sci' ? 'sci' : 'simple');
    setSimpleScore(myReview.scoreX10);
    setDims(myReview.dims ?? {});
    if (myReview.mode === 'sci' && myReview.dims) {
      const avg = averageDimsX10(myReview.dims);
      setManualOverall(
        avg !== null && avg !== myReview.scoreX10 ? myReview.scoreX10 : null,
      );
    } else {
      setManualOverall(null);
    }
    setComment(myReview.comment ?? '');
  }, [myReview?.id, myReview?.scoreX10, myReview?.mode, myReview?.comment]);

  const autoOverall = useMemo(() => averageDimsX10(dims), [dims]);
  const effectiveSciScore = manualOverall ?? autoOverall;

  const sciReviewsCount = useMemo(
    () => reviews.filter((r) => r.mode === 'sci' && r.dims).length,
    [reviews],
  );

  const reviewPhotosByUser = useMemo(() => {
    const map = new Map<string, MealPhotoItem[]>();
    for (const p of photos) {
      if (p.source === 'review' && p.userId) {
        const list = map.get(p.userId) ?? [];
        list.push(p);
        map.set(p.userId, list);
      }
    }
    return map;
  }, [photos]);

  const myReviewPhotos = useMemo(() => {
    if (!currentUser) return [];
    return reviewPhotosByUser.get(currentUser.id) ?? [];
  }, [currentUser, reviewPhotosByUser]);

  const remainingReviewPhotos = Math.max(
    0,
    MAX_REVIEW_PHOTOS - myReviewPhotos.length,
  );

  const computedFamilyAvg = useMemo(() => {
    if (avgScoreX10 != null) return avgScoreX10;
    if (reviews.length === 0) return null;
    const sum = reviews.reduce((acc, r) => acc + r.scoreX10, 0);
    return Math.round(sum / reviews.length);
  }, [avgScoreX10, reviews]);

  const handleUploadReviewPhotos = async (files: File[]) => {
    if (uploadingPhoto || files.length === 0) return;
    if (remainingReviewPhotos <= 0) {
      toast.error(t('photo.err.LIMIT_REVIEW'));
      return;
    }
    let queue = files;
    if (files.length > remainingReviewPhotos) {
      toast.info(t('photo.tooMany', { n: remainingReviewPhotos }));
      queue = files.slice(0, remainingReviewPhotos);
    }

    setUploadingPhoto(true);
    let okCount = 0;
    try {
      for (const file of queue) {
        const compressed = await compressImage(file, {
          maxSide: 2048,
          maxBytes: 2 * 1024 * 1024,
          preset: 'photo',
        });
        await api.meals.uploadPhoto(mealId, compressed, 'review');
        okCount += 1;
      }
      if (okCount > 0) {
        await onRefresh();
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('photo.err.NETWORK');
      toast.error(msg);
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleRemoveReviewPhoto = async (photoId: string) => {
    if (confirmDeletePhotoRef.current !== photoId || deletingPhotoRef.current) return;
    deletingPhotoRef.current = true;
    setDeletingPhotoId(photoId);
    try {
      await api.photos.delete(photoId);
      if (confirmDeletePhotoRef.current === photoId) {
        confirmDeletePhotoRef.current = null;
      }
      setConfirmDeletePhotoId((prev) => (prev === photoId ? null : prev));
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
      deletingPhotoRef.current = false;
      setDeletingPhotoId(null);
    }
  };

  const handleSubmit = async () => {
    const finalScore = mode === 'sci' ? effectiveSciScore : simpleScore;
    if (finalScore == null || finalScore < 10) {
      toast.error(t('review.needStar'));
      return;
    }

    setSubmitting(true);
    try {
      await api.meals.submitReview(mealId, {
        mode,
        scoreX10: finalScore,
        dims: mode === 'sci' ? dims : undefined,
        comment: comment.trim() || undefined,
      });
      toast.success(t('review.submitted'));
      setEditing(false);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* My Review Composer — Cardless on Paper Canvas */}
      <section className="space-y-4 border-t border-hairline pt-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
              {t('review.title')}
            </h2>
            {myReview && (
              <Badge tone="success" size="xs" icon={<CheckIcon size={11} />}>
                {t('review.submitted')}
              </Badge>
            )}
          </div>
          {myReview && (
            <Button
              variant="secondary"
              size="md"
              data-review-edit-btn="true"
              className="shrink-0 px-4 text-[14px]"
              onClick={() => {
                confirmDeletePhotoRef.current = null;
                setConfirmDeletePhotoId(null);
                setEditing((v) => !v);
              }}
            >
              {editing ? t('common.cancel') : t('review.editMine')}
            </Button>
          )}
        </div>

        <AnimatePresence initial={false}>
        {editing && (
          <m.div
            key="review-composer"
            ref={composerRef}
            tabIndex={-1}
            data-review-composer="true"
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
            transition={
              reduce
                ? { duration: 0.08 }
                : { duration: 0.15, ease: EASINGS.out }
            }
            className="space-y-4 outline-none"
          >
            {/* Mode Switch */}
            <Segmented<ReviewMode>
              value={mode}
              onChange={(next) => {
                setMode(next);
                if (next === 'simple' && simpleScore == null && effectiveSciScore != null) {
                  setSimpleScore(effectiveSciScore);
                }
              }}
              layoutId="review-mode-pill"
              ariaLabel={t('review.mine')}
              options={[
                {
                  value: 'simple',
                  label: t('score.simple'),
                  icon: <StarIcon size={14} active={mode === 'simple'} />,
                },
                {
                  value: 'sci',
                  label: t('score.sci'),
                  icon: <RadarIcon size={14} active={mode === 'sci'} />,
                },
              ]}
            />

            <AnimatePresence mode="wait" initial={false}>
            {mode === 'simple' ? (
              <m.div
                key="mode-simple"
                initial={reduce ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={reduce ? { duration: 0.08 } : { duration: 0.15, ease: EASINGS.out }}
                className="space-y-1.5"
              >
                <HalfStarsPicker
                  value={simpleScore}
                  onChange={setSimpleScore}
                  ariaLabel={t('score.overall')}
                />
                <p className="text-[13px] text-ink-muted">{t('score.simpleHint')}</p>
              </m.div>
            ) : (
              <m.div
                key="mode-sci"
                initial={reduce ? false : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={reduce ? { duration: 0.08 } : { duration: 0.15, ease: EASINGS.out }}
                className="space-y-4"
              >
                {/* Borderless Soft Radar Canvas */}
                <div className="rounded-[22px] bg-surface-muted/55 py-4">
                  <RadarChart
                    values={dims}
                    compareValues={avgDims}
                    size={212}
                  />
                  {avgDims && (
                    <p className="mt-1 text-center text-[12px] text-ink-muted">
                      {t('score.radarLegend')}
                    </p>
                  )}
                </div>

                {/* 6 Dimension Half-Star Rows — label on top line so 5x44px stars never squeeze on 375px */}
                <div className="divide-y divide-hairline">
                  {FLAVOR_DIMS.map((d) => {
                    const val = dims[d.key] ?? null;
                    return (
                      <div key={d.key} className="space-y-0.5 py-2.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[14px] font-medium text-ink">
                            {t(d.labelKey)}
                          </span>
                          <span className="shrink-0 text-[13px] font-semibold tabular-nums text-ink-secondary">
                            {val != null ? formatScoreX10(val) : '—'}
                          </span>
                        </div>
                        <HalfStarsPicker
                          value={val}
                          onChange={(nextX10) =>
                            setDims((prev) => ({ ...prev, [d.key]: nextX10 }))
                          }
                          showNumericInput={false}
                          size={22}
                          ariaLabel={t(d.labelKey)}
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Auto / Manual Overall Score */}
                <div className="space-y-2 rounded-[18px] bg-brand-wash/60 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-brand-wash-fg">
                      {t('score.overall')}
                    </span>
                    {manualOverall != null && autoOverall != null ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[12px] text-brand-wash-fg/80">
                          {t('score.overallManual')}
                        </span>
                        <button
                          type="button"
                          onClick={() => setManualOverall(null)}
                          className="-my-2 inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full px-2 text-[12px] font-semibold text-brand-text underline underline-offset-2"
                        >
                          {t('score.useAvg')}
                        </button>
                      </div>
                    ) : (
                      <span className="text-[12px] text-brand-wash-fg/80">
                        {t('score.overallAuto')}
                      </span>
                    )}
                  </div>
                  <HalfStarsPicker
                    value={effectiveSciScore}
                    onChange={(nextX10) => setManualOverall(nextX10)}
                    size={22}
                    ariaLabel={t('score.overall')}
                  />
                </div>
              </m.div>
            )}
            </AnimatePresence>

            {/* Comment Textarea */}
            <Textarea
              value={comment}
              maxLength={200}
              rows={2}
              placeholder={t('review.commentPh')}
              onChange={(e) => setComment(e.target.value)}
            />

            {/* Review Photos Picker (up to 6 per user) */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] text-ink-muted">
                  {t('photo.reviewHint', { n: remainingReviewPhotos })}
                </span>
                {remainingReviewPhotos > 0 && (
                  <PhotoPickerPair
                    multiple
                    disabled={uploadingPhoto}
                    onFiles={handleUploadReviewPhotos}
                  />
                )}
              </div>

              {myReviewPhotos.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-3.5 pt-1">
                    {myReviewPhotos.map((p) => {
                      const src = uploadUrl(p.thumbPath) ?? uploadUrl(p.path);
                      const broken = brokenPhotoIds.has(p.id);
                      const pendingConfirm = confirmDeletePhotoId === p.id;
                      return (
                        <div
                          key={p.id}
                          className={cn(
                            'relative size-[76px] rounded-[16px] bg-surface-muted transition-shadow',
                            pendingConfirm && 'ring-2 ring-danger-solid',
                          )}
                        >
                          <div className="size-full overflow-hidden rounded-[16px]">
                            {src && !broken ? (
                              <img
                                src={src}
                                alt=""
                                loading="lazy"
                                onError={() =>
                                  setBrokenPhotoIds((prev) => new Set(prev).add(p.id))
                                }
                                className="size-full object-cover"
                              />
                            ) : (
                              <div className="flex size-full items-center justify-center text-ink-muted/75">
                                <CameraIcon size={18} />
                              </div>
                            )}
                          </div>
                          <button
                            type="button"
                            data-review-photo-remove={p.id}
                            disabled={deletingPhotoId === p.id}
                            aria-label={t('common.delete')}
                            aria-expanded={pendingConfirm}
                            onClick={() => openConfirmDeletePhoto(p.id)}
                            className="group/rm absolute -right-2 -top-2 inline-flex size-11 cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] disabled:opacity-45"
                          >
                            <span
                              data-press-inner="true"
                              className="inline-flex size-6 items-center justify-center rounded-full bg-hero-dark/85 text-white shadow-sm ring-1 ring-white/25 transition-[background-color,transform,scale] duration-100 ease-[var(--ease-out)] group-hover/rm:bg-danger-solid group-active/rm:scale-[0.94] motion-reduce:group-active/rm:scale-100"
                            >
                              <XIcon size={12} strokeWidth={2.5} />
                            </span>
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <AnimatePresence initial={false}>
                  {confirmDeletePhotoId && (
                    <m.div
                      key="confirm-photo-bar"
                      data-review-photo-confirm-bar={confirmDeletePhotoId}
                      initial={reduce ? false : { opacity: 0, y: 4 }}
                      animate={{
                        opacity: 1,
                        y: 0,
                        transition: reduce
                          ? { duration: 0.08 }
                          : { duration: 0.18, ease: EASINGS.out },
                      }}
                      exit={
                        reduce
                          ? { opacity: 0, transition: { duration: 0.08 } }
                          : {
                              opacity: 0,
                              y: -3,
                              transition: { duration: 0.12, ease: EASINGS.exit },
                            }
                      }
                      className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[var(--tone-danger-border)] bg-danger-bg/65 px-3.5 py-2"
                    >
                      <ReviewConfirmBarGuard
                        photoId={confirmDeletePhotoId}
                        locale={locale}
                        deleting={deletingPhotoId === confirmDeletePhotoId}
                        cancelLabel={t('common.cancel')}
                        deleteLabel={t('common.delete')}
                        onCancel={cancelConfirmDeletePhoto}
                        onConfirm={() => void handleRemoveReviewPhoto(confirmDeletePhotoId)}
                      />
                    </m.div>
                  )}
                  </AnimatePresence>
                </div>
              )}
            </div>

            <Button
              variant="primary"
              size="md"
              fullWidth
              loading={submitting}
              onClick={handleSubmit}
            >
              {myReview ? t('review.update') : t('review.submit')}
            </Button>
          </m.div>
        )}
        </AnimatePresence>
      </section>

      {/* Family Average & All Reviews — Cardless Section */}
      {reviews.length > 0 && (
        <section className="space-y-5 border-t border-hairline pt-6">
          {computedFamilyAvg != null && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <HalfStarsDisplay scoreX10={computedFamilyAvg} size={17} />
                <span className="text-[13px] font-medium tabular-nums text-ink-muted">
                  {locale === 'en'
                    ? `Family avg ${formatScoreX10(computedFamilyAvg)} · ${reviews.length} ${reviews.length === 1 ? 'person' : 'people'}`
                    : t('score.familyAvg', {
                        n: formatScoreX10(computedFamilyAvg),
                        k: reviews.length,
                      })}
                </span>
              </div>
              {sciReviewsCount > 0 && (
                <Badge tone="brand" size="xs" icon={<RadarIcon size={12} />}>
                  {t('score.familyRadar', { k: sciReviewsCount })}
                </Badge>
              )}
            </div>
          )}

          {avgDims && sciReviewsCount > 0 && (
            <div className="rounded-[22px] bg-surface-muted/55 py-3.5">
              <RadarChart values={avgDims} size={198} />
            </div>
          )}

          <div className="divide-y divide-hairline">
            {reviews.map((rev) => {
              const userPhotos = reviewPhotosByUser.get(rev.userId) ?? [];
              return (
                <div key={rev.id} className="space-y-2.5 py-4 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar
                        name={rev.userName}
                        avatarPath={rev.userAvatarPath}
                        size="sm"
                      />
                      <span className="truncate text-[15px] font-semibold text-ink">
                        {rev.userName}
                      </span>
                      {rev.mode === 'sci' && (
                        <Badge tone="neutral" size="xs">
                          {t('score.sci')}
                        </Badge>
                      )}
                    </div>
                    <HalfStarsDisplay scoreX10={rev.scoreX10} size={14} />
                  </div>

                  {rev.comment && (
                    <p className="text-[15px] leading-[1.6] text-ink-body">
                      {rev.comment}
                    </p>
                  )}

                  {rev.mode === 'sci' && rev.dims && (
                    <div className="flex flex-wrap gap-1.5">
                      {FLAVOR_DIMS.map((d) => {
                        const v = rev.dims?.[d.key];
                        if (!v) return null;
                        return (
                          <span
                            key={d.key}
                            className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-1 text-[12px] text-ink-muted"
                          >
                            <span>{t(d.labelKey)}</span>
                            <span className="font-semibold tabular-nums text-ink">
                              {formatScoreX10(v)}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {userPhotos.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      {userPhotos.map((p) => {
                        const src = uploadUrl(p.thumbPath) ?? uploadUrl(p.path);
                        const broken = brokenPhotoIds.has(p.id);
                        return (
                          <a
                            key={p.id}
                            href={uploadUrl(p.path) ?? '#'}
                            target="_blank"
                            rel="noreferrer"
                            className="block size-16 overflow-hidden rounded-[12px] bg-surface-muted"
                          >
                            {src && !broken ? (
                              <img
                                src={src}
                                alt=""
                                loading="lazy"
                                onError={() =>
                                  setBrokenPhotoIds((prev) => new Set(prev).add(p.id))
                                }
                                className="size-full object-cover"
                              />
                            ) : (
                              <span className="flex size-full items-center justify-center text-ink-muted/75">
                                <CameraIcon size={18} />
                              </span>
                            )}
                          </a>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
