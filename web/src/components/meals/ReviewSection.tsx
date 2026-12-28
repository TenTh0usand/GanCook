import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckIcon,
  RadarIcon,
  StarIcon,
  XIcon,
} from '@/components/icons';
import {
  Avatar,
  Badge,
  Button,
  Card,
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

export function ReviewSection({
  mealId,
  reviews,
  myReview,
  avgDims,
  avgScoreX10,
  photos,
  currentUser,
  onRefresh,
}: ReviewSectionProps) {
  const { t } = useI18n();
  const toast = useToast();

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
    if (deletingPhotoId) return;
    setDeletingPhotoId(photoId);
    try {
      await api.photos.delete(photoId);
      await onRefresh();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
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
    <div className="space-y-4">
      {/* My Review Composer Card */}
      <Card className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-[16px] font-semibold leading-6 tracking-[-0.015em] text-ink">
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
              size="sm"
              onClick={() => setEditing((v) => !v)}
            >
              {editing ? t('common.cancel') : t('review.editMine')}
            </Button>
          )}
        </div>

        {editing && (
          <div className="space-y-4">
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
                  icon: <StarIcon size={14} />,
                },
                {
                  value: 'sci',
                  label: t('score.sci'),
                  icon: <RadarIcon size={14} />,
                },
              ]}
            />

            {mode === 'simple' ? (
              <div className="space-y-1.5">
                <HalfStarsPicker
                  value={simpleScore}
                  onChange={setSimpleScore}
                  ariaLabel={t('score.overall')}
                />
                <p className="text-xs text-ink-muted">{t('score.simpleHint')}</p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Interactive Live 6-Axis Radar with Family Avg Dashed Overlay */}
                <div className="rounded-2xl border border-hairline-soft bg-surface-muted/40 py-3">
                  <RadarChart
                    values={dims}
                    compareValues={avgDims}
                    size={212}
                  />
                  {avgDims && (
                    <p className="mt-1 text-center text-[11px] text-ink-muted">
                      {t('score.radarLegend')}
                    </p>
                  )}
                </div>

                {/* 6 Dimension Half-Star Rows */}
                <div className="divide-y divide-hairline-soft">
                  {FLAVOR_DIMS.map((d) => {
                    const val = dims[d.key] ?? null;
                    return (
                      <div
                        key={d.key}
                        className="flex items-center justify-between gap-1.5 py-1"
                      >
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
                          {t(d.labelKey)}
                        </span>
                        <HalfStarsPicker
                          value={val}
                          onChange={(nextX10) =>
                            setDims((prev) => ({ ...prev, [d.key]: nextX10 }))
                          }
                          showNumericInput={false}
                          size={20}
                          ariaLabel={t(d.labelKey)}
                        />
                        <span className="w-7 shrink-0 text-right font-mono text-xs font-semibold tabular-nums text-ink-secondary">
                          {val != null ? formatScoreX10(val) : '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Auto / Manual Overall Score */}
                <div className="rounded-2xl border border-brand-wash-border bg-brand-wash/60 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-brand-wash-fg">
                      {t('score.overall')}
                    </span>
                    {manualOverall != null && autoOverall != null ? (
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] text-brand-wash-fg/80">
                          {t('score.overallManual')}
                        </span>
                        <button
                          type="button"
                          onClick={() => setManualOverall(null)}
                          className="cursor-pointer text-xs font-semibold text-brand-text underline underline-offset-2"
                        >
                          {t('score.useAvg')}
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-brand-wash-fg/80">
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
              </div>
            )}

            {/* Comment Textarea */}
            <Textarea
              value={comment}
              maxLength={200}
              rows={2}
              placeholder={t('review.commentPh')}
              onChange={(e) => setComment(e.target.value)}
            />

            {/* Review Photos Picker (up to 6 per user) */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-ink-muted">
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
                <div className="flex flex-wrap gap-2">
                  {myReviewPhotos.map((p) => {
                    const src = uploadUrl(p.thumbPath) ?? uploadUrl(p.path);
                    return (
                      <div
                        key={p.id}
                        className="relative size-16 overflow-hidden rounded-xl bg-surface-muted"
                      >
                        {src && (
                          <img
                            src={src}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                          />
                        )}
                        <button
                          type="button"
                          disabled={deletingPhotoId === p.id}
                          aria-label={t('common.delete')}
                          onClick={() => void handleRemoveReviewPhoto(p.id)}
                          className="absolute right-1 top-1 inline-flex size-5 cursor-pointer items-center justify-center rounded-full bg-hero-dark/75 text-white hover:bg-danger-solid"
                        >
                          <XIcon size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <Button
              variant="brand"
              size="md"
              fullWidth
              loading={submitting}
              onClick={handleSubmit}
            >
              {myReview ? t('review.update') : t('review.submit')}
            </Button>
          </div>
        )}
      </Card>

      {/* Family Average & All Reviews Card */}
      {reviews.length > 0 && (
        <Card className="space-y-4">
          {/* Family Avg Header */}
          {computedFamilyAvg != null && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HalfStarsDisplay scoreX10={computedFamilyAvg} size={17} />
                <span className="text-xs font-medium text-ink-secondary tabular-nums">
                  {t('score.familyAvg', {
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

          {/* Family Average Radar when scientific scores exist */}
          {avgDims && sciReviewsCount > 0 && (
            <div className="rounded-2xl border border-hairline-soft bg-surface-muted/40 py-2.5">
              <RadarChart values={avgDims} size={198} />
            </div>
          )}

          {/* Member Reviews List */}
          <div className="divide-y divide-hairline-soft">
            {reviews.map((rev) => {
              const userPhotos = reviewPhotosByUser.get(rev.userId) ?? [];
              return (
                <div key={rev.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <Avatar
                        name={rev.userName}
                        avatarPath={rev.userAvatarPath}
                        size="sm"
                      />
                      <span className="truncate text-sm font-semibold text-ink">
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
                    <p className="text-sm leading-relaxed text-ink-body">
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
                            className="inline-flex items-center gap-1 rounded-md bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink-secondary"
                          >
                            <span>{t(d.labelKey)}</span>
                            <span className="font-mono font-semibold tabular-nums text-ink">
                              {formatScoreX10(v)}
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {userPhotos.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {userPhotos.map((p) => {
                        const src = uploadUrl(p.thumbPath) ?? uploadUrl(p.path);
                        return (
                          <a
                            key={p.id}
                            href={uploadUrl(p.path) ?? '#'}
                            target="_blank"
                            rel="noreferrer"
                            className="block size-14 overflow-hidden rounded-lg bg-surface-muted"
                          >
                            {src && (
                              <img
                                src={src}
                                alt=""
                                loading="lazy"
                                className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                              />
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
        </Card>
      )}
    </div>
  );
}
