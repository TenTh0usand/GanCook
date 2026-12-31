import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, m } from 'motion/react';
import {
  CheckIcon,
  ChefHatIcon,
  FlameIcon,
  MoreDotsIcon,
  RefreshCwIcon,
  StarIcon,
  StoreIcon,
  Trash2Icon,
  UtensilsIcon,
  XIcon,
  useIconHover,
} from '@/components/icons';
import { PageHeader } from '@/components/AppShell';
import { SteamBowlIcon } from '@/components/illustrations/KitchenArt';
import { MealLifecycleRail } from '@/components/meals/MealLifecycleRail';
import { MealDrinksAdapter, isDefaultMealTitle } from '@/components/meals/MealDrinksAdapter';
import { MealModeCard } from '@/components/meals/MealModeCard';
import { MealGreeting, MealTitle } from '@/kit/meal';
import {
  HeroLiveEntry,
  MealLightbox,
  photoKey,
  samePhoto,
  type MealShot,
  type PhotoKey,
} from '@/kit/meal-live';
import { MealPhotosSection } from '@/components/meals/MealPhotosSection';
import { MealRolesCard } from '@/components/meals/MealRolesCard';
import { OutingFormSheet } from '@/components/meals/OutingFormSheet';
import { PhotoVoteSection } from '@/components/meals/PhotoVoteSection';
import { ReviewSection } from '@/components/meals/ReviewSection';
import {
  AvatarStack,
  Badge,
  Button,
  DialogSheet,
  EmptyState,
  HalfStarsDisplay,
  Skeleton,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import {
  cn,
  formatCents,
  formatDateLabel,
  formatDeadlineCountdown,
  formatScoreX10,
  formatTimeHHMM,
  uploadUrl,
} from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
import { MEAL_TYPE_MAP } from '@/lib/roles';
import type {
  DutyKind,
  MealDetail,
  MealKind,
  MealPhotoItem,
  MealStatus,
} from '@/lib/types';

function StarMiniGlyph() {
  return (
    <svg width={13} height={13} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z" />
    </svg>
  );
}

function keyOfPhoto(p: MealPhotoItem): PhotoKey {
  if (p.source === 'meal') return { id: p.id, scope: 'meal' };
  return { id: p.id, scope: `review:${p.userId || 'orphan:' + p.id}` };
}

function makeMealShot(p: MealPhotoItem, timezone: string, en: boolean): MealShot {
  const author = p.userName || '—';
  const time = formatTimeHHMM(p.createdAt, timezone);
  return {
    ...keyOfPhoto(p),
    video: uploadUrl(p.liveVideoPath) ?? undefined,
    cover: uploadUrl(p.path) ?? uploadUrl(p.thumbPath) ?? '',
    thumb: uploadUrl(p.thumbPath) ?? undefined,
    alt: [author, time, en ? 'Meal photo' : '饭局照片'].join(' · '),
    author,
    time,
    avatar: uploadUrl(p.userAvatarPath) ?? undefined,
    votes: p.votes,
    canDelete: p.canDelete,
    voterStack: p.voters.length ? (
      <AvatarStack users={p.voters} max={3} size="xs" />
    ) : null,
  };
}

function resolvePhotoKey(shots: readonly MealShot[], id: string | null): PhotoKey | null {
  if (!id) return null;
  const matches = shots.filter((p) => p.id === id);
  return matches.length === 1 ? photoKey(matches[0]) : null;
}

function recordForKey(rows: readonly MealPhotoItem[], key: PhotoKey): MealPhotoItem {
  const matches = rows.filter((p) => p.id === key.id);
  if (matches.length !== 1 || !samePhoto(keyOfPhoto(matches[0]), key)) {
    throw new Error('Photo record mismatch');
  }
  return matches[0];
}

export default function MealDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, members, today, timezone } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();
  const reduce = useLiveReducedMotion();
  const moreDotsIcon = useIconHover();

  const [detail, setDetail] = useState<MealDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [brokenCover, setBrokenCover] = useState<string | null>(null);
  const [brokenOrderImgs, setBrokenOrderImgs] = useState<ReadonlySet<string>>(() => new Set());
  const [reviewEditSeq, setReviewEditSeq] = useState(0);

  const [outingOpen, setOutingOpen] = useState(false);
  const [manageSheetOpen, setManageSheetOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pendingDuty, setPendingDuty] = useState<DutyKind | null>(null);
  const [togglingDishId, setTogglingDishId] = useState<string | null>(null);

  // TableKit Meal Live Photo shared lightbox selection & audio preference
  const [activePhoto, setActivePhoto] = useState<PhotoKey | null>(null);
  const [liveMuted, setLiveMuted] = useState(true);
  const photoHeadingRef = useRef<HTMLHeadingElement>(null);

  const fetchDetail = useCallback(async () => {
    if (!id) return;
    try {
      setError(null);
      const data = await api.meals.detail(id);
      setDetail(data);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    setLoading(true);
    setBrokenCover(null);
    setActivePhoto(null);
    void fetchDetail();
  }, [fetchDetail]);

  const uniqueOrderPeopleCount = useMemo(() => {
    if (!detail) return 0;
    const ids = new Set<string>();
    for (const o of detail.orders) {
      for (const u of o.users) ids.add(u.id);
    }
    return ids.size;
  }, [detail]);

  const heroCoverUrl = useMemo(() => {
    if (!detail) return null;
    if (detail.coverPhotoId) {
      const hit = detail.photos.find((p) => p.id === detail.coverPhotoId);
      if (hit) {
        const url = uploadUrl(hit.path) ?? uploadUrl(hit.thumbPath);
        if (url) return url;
      }
    }
    const direct = uploadUrl(detail.meal.coverThumbPath);
    if (direct) return direct;
    const first = detail.photos[0];
    if (first) return uploadUrl(first.path) ?? uploadUrl(first.thumbPath);
    return null;
  }, [detail]);

  if (loading && !detail) {
    return (
      <div className="space-y-5">
        <PageHeader title={t('meals.title')} backTo="/meals" />
        <Skeleton className="h-[220px] w-full rounded-[24px]" />
        <Skeleton className="h-[88px] w-full rounded-[22px]" />
        <Skeleton className="h-[72px] w-full rounded-[16px]" />
      </div>
    );
  }

  if (!detail || error) {
    return (
      <div className="space-y-4">
        <PageHeader title={t('meals.title')} backTo="/meals" />
        <EmptyState
          icon={<UtensilsIcon size={22} duotone />}
          title={error ?? t('err.mealNotFound')}
          action={
            <Button
              variant="secondary"
              leadingIcon={<RefreshCwIcon size={15} />}
              onClick={() => {
                setLoading(true);
                void fetchDetail();
              }}
            >
              {t('common.retry')}
            </Button>
          }
        />
      </div>
    );
  }

  const { meal } = detail;
  const mealMeta = MEAL_TYPE_MAP[meal.mealType];
  const displayTitle = meal.title?.trim() || t(mealMeta.labelKey);
  const dateLabel = formatDateLabel(meal.date, today, t);
  const diningHHMM = formatTimeHHMM(meal.diningTime, timezone);
  const isOut = meal.kind === 'out';
  const showHeroPhoto = heroCoverUrl !== null && heroCoverUrl !== brokenCover;

  // TableKit Meal Live Photo projections
  const shots = detail.photos.map((p) => makeMealShot(p, timezone, locale === 'en'));
  const coverKey = resolvePhotoKey(shots, detail.coverPhotoId);
  const votedKey = resolvePhotoKey(shots, detail.myVotePhotoId);
  const mealShots = shots.filter((p) => p.scope === 'meal');
  const wallShots = mealShots.length > 0 ? mealShots : shots;
  const matchingHero = shots.filter(
    (p) => p.cover === heroCoverUrl || p.thumb === heroCoverUrl,
  );
  const heroShot =
    matchingHero.find((p) => samePhoto(p, coverKey)) ??
    (matchingHero.length === 1 ? matchingHero[0] : null);

  const canReopen = meal.status !== 'ordering' && detail.canManage;
  const canCancel = meal.status !== 'cancelled' && meal.status !== 'done' && detail.canManage;
  const hasManageActions = canReopen || canCancel || detail.canDelete;

  // Handlers
  const handleKindOptimistic = (nextKind: MealKind) => {
    setDetail((prev) =>
      prev ? { ...prev, meal: { ...prev.meal, kind: nextKind } } : prev,
    );
  };

  const handleToggleCook = async () => {
    if (!user || busyAction) return;
    setBusyAction('cook');
    const wasCook = detail.myRoles.cook;

    setDetail((prev) => {
      if (!prev) return prev;
      const nextCook = !wasCook;
      const nextCooks = nextCook
        ? [...prev.roles.cook.filter((u) => u.id !== user.id), user]
        : prev.roles.cook.filter((u) => u.id !== user.id);
      return {
        ...prev,
        meal: { ...prev.meal, cooks: nextCooks },
        roles: { ...prev.roles, cook: nextCooks },
        myRoles: { ...prev.myRoles, cook: nextCook },
      };
    });

    try {
      await api.meals.toggleCook(meal.id);
      await fetchDetail();
    } catch (err) {
      await fetchDetail();
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSetStatus = async (nextStatus: MealStatus) => {
    if (busyAction) return;
    setBusyAction(`status:${nextStatus}`);
    try {
      await api.meals.setStatus(meal.id, nextStatus);
      setCancelConfirmOpen(false);
      setManageSheetOpen(false);
      await fetchDetail();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteMeal = async () => {
    if (busyAction) return;
    setBusyAction('delete');
    try {
      await api.meals.delete(meal.id);
      setDeleteConfirmOpen(false);
      setManageSheetOpen(false);
      navigate('/meals', { replace: true });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
      setBusyAction(null);
    }
  };

  const handleToggleDuty = async (kind: DutyKind) => {
    if (!user || pendingDuty) return;
    setPendingDuty(kind);
    const wasActive = detail.myRoles[kind];

    setDetail((prev) => {
      if (!prev) return prev;
      const nextActive = !wasActive;
      const nextList = nextActive
        ? [...prev.roles[kind].filter((u) => u.id !== user.id), user]
        : prev.roles[kind].filter((u) => u.id !== user.id);
      return {
        ...prev,
        meal: kind === 'cook' ? { ...prev.meal, cooks: nextList } : prev.meal,
        roles: { ...prev.roles, [kind]: nextList },
        myRoles: { ...prev.myRoles, [kind]: nextActive },
      };
    });

    try {
      await api.duties.toggle({
        date: meal.date,
        slot: meal.mealType,
        kind,
      });
      await fetchDetail();
    } catch (err) {
      await fetchDetail();
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
      setPendingDuty(null);
    }
  };

  const handleQuickToggleOrder = async (dishId: string) => {
    if (!detail.canOrder || togglingDishId) return;
    setTogglingDishId(dishId);
    try {
      await api.meals.toggleOrder(meal.id, dishId);
      await fetchDetail();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
      setTogglingDishId(null);
    }
  };

  const handlePhotoAdded = (photo: MealPhotoItem) => {
    setDetail((prev) =>
      prev
        ? {
            ...prev,
            photos: [...prev.photos, photo],
            meal: { ...prev.meal, photoCount: prev.photos.length + 1 },
          }
        : prev,
    );
  };

  const handlePhotoDeleted = (photoId: string) => {
    setDetail((prev) =>
      prev
        ? {
            ...prev,
            photos: prev.photos.filter((p) => p.id !== photoId),
            meal: {
              ...prev.meal,
              photoCount: Math.max(0, prev.photos.length - 1),
            },
          }
        : prev,
    );
  };

  const handleOptimisticVote = (photoId: string) => {
    if (!user) return;
    setDetail((prev) => {
      if (!prev) return prev;
      const unvoting = prev.myVotePhotoId === photoId;
      const nextVoteId = unvoting ? null : photoId;
      const nextPhotos = prev.photos.map((p) => {
        const withoutMe = p.voters.filter((v) => v.id !== user.id);
        if (p.id === nextVoteId) {
          const voters = [...withoutMe, user];
          return { ...p, voters, votes: voters.length, votedByMe: true };
        }
        return { ...p, voters: withoutMe, votes: withoutMe.length, votedByMe: false };
      });
      let bestId = prev.coverPhotoId;
      let bestVotes = 0;
      for (const p of nextPhotos) {
        if (p.votes > bestVotes) {
          bestVotes = p.votes;
          bestId = p.id;
        }
      }
      return {
        ...prev,
        photos: nextPhotos,
        myVotePhotoId: nextVoteId,
        coverPhotoId: bestVotes > 0 ? bestId : prev.coverPhotoId,
      };
    });
  };

  const handleVoteSettled = (res: {
    myVotePhotoId: string | null;
    coverPhotoId: string | null;
  }) => {
    setDetail((prev) =>
      prev
        ? {
            ...prev,
            myVotePhotoId: res.myVotePhotoId,
            coverPhotoId: res.coverPhotoId,
          }
        : prev,
    );
    void fetchDetail();
  };

  const handleVoteByKey = async (key: PhotoKey) => {
    if (!user) throw new Error('Forbidden');
    const row = recordForKey(detail.photos, key);
    handleOptimisticVote(row.id);
    try {
      const res = await api.meals.votePhoto(meal.id, row.id);
      handleVoteSettled(res);
    } catch (err) {
      await fetchDetail();
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
      throw err;
    }
  };

  const handleDeletePhotoByKey = async (key: PhotoKey) => {
    const row = recordForKey(detail.photos, key);
    if (!row.canDelete) throw new Error('Forbidden');
    try {
      await api.photos.delete(row.id);
      handlePhotoDeleted(row.id);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
      throw err;
    }
    try {
      await fetchDetail();
    } catch {
      // Deletion already succeeded on server
    }
  };

  const openReviewComposer = () => {
    setReviewEditSeq((n) => n + 1);
    requestAnimationFrame(() => {
      const el = document.getElementById('meal-reviews');
      el?.scrollIntoView({
        behavior: reduce ? 'auto' : 'smooth',
        block: 'start',
      });
    });
  };

  const cookButtonLabel = detail.myRoles.cook
    ? t('controls.uncook')
    : detail.roles.cook.length > 0
      ? t('controls.cookJoin')
      : t('controls.cook');

  const reopenLabel = locale === 'zh' ? '重新开放点菜' : 'Reopen ordering';

  const perCapitaCents =
    meal.totalCents != null && meal.headcount && meal.headcount > 0
      ? Math.round(meal.totalCents / meal.headcount)
      : null;

  const hasOutingMoney =
    meal.totalCents != null || perCapitaCents != null || meal.paidCents != null;

  // Outing shows ONLY the date under the time; Home reflects current lifecycle cleanly without "点菜已结束"
  const statusLineText = isOut
    ? dateLabel
    : meal.status === 'ordering'
      ? formatDeadlineCountdown(meal.orderDeadline, t, timezone, today)
      : meal.status === 'cooking'
        ? detail.orders.length > 0
          ? locale === 'en'
            ? `${detail.orders.length} dishes in the kitchen`
            : `厨房正在准备 ${detail.orders.length} 道菜`
          : t('status.cooking')
        : meal.status === 'done'
          ? detail.orders.length > 0
            ? locale === 'en'
              ? `${dateLabel} · ${detail.orders.length} dishes`
              : `${dateLabel} · 共 ${detail.orders.length} 道菜`
            : dateLabel
          : t('detail.orderCancelled');

  // Active workflow controls: done home meals keep cook toggle inside Roles section (no orphan "我不做了" button)
  const showActiveCookBtn = !isOut && (meal.status === 'ordering' || meal.status === 'cooking');
  const showStartCookingBtn = !isOut && meal.status === 'ordering';
  const showFinishBtn = meal.status === 'cooking' || (meal.status === 'ordering' && isOut);
  const hasWorkflowButtons = showActiveCookBtn || showStartCookingBtn || showFinishBtn;

  const hasLifecycleMeta = !isOut || hasOutingMoney || meal.companions.length > 0;
  const computedFamilyAvg =
    meal.avgScoreX10 != null
      ? meal.avgScoreX10
      : detail.reviews.length > 0
        ? Math.round(
            detail.reviews.reduce((acc, r) => acc + r.scoreX10, 0) / detail.reviews.length,
          )
        : null;

  return (
    <div className="pb-4">
      {/* Quiet Header with Status + >=44x44 Overflow Menu */}
      <PageHeader
        backTo="/meals"
        title={
          isDefaultMealTitle(meal.title) ? (
            <MealTitle mealType={meal.mealType} size="inline" />
          ) : (
            displayTitle
          )
        }
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-x-2">
            <span>{dateLabel}</span>
            <span aria-hidden="true">·</span>
            <MealGreeting key={meal.id} />
          </span>
        }
        right={
          <div className="flex items-center gap-2">
            <span
              className={cn(
                'inline-flex items-center gap-1.5 text-[13px] font-medium',
                meal.status === 'ordering' ? 'text-brand-text' : 'text-ink-muted',
              )}
            >
              {meal.status === 'ordering' && (
                <i
                  aria-hidden="true"
                  className="inline-block size-[7px] rounded-full bg-brand-indicator"
                />
              )}
              {t(`status.${meal.status}`)}
            </span>

            {hasManageActions && (
              <button
                type="button"
                aria-label={locale === 'en' ? 'More actions' : '更多操作'}
                onClick={() => setManageSheetOpen(true)}
                {...moreDotsIcon.activationProps}
                className="group/more inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-surface-muted text-ink transition-colors duration-150 hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
              >
                <span
                  data-press-inner="true"
                  className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/more:scale-[0.94] motion-reduce:group-active/more:scale-100"
                >
                  <MoreDotsIcon ref={moreDotsIcon.ref} size={20} active={manageSheetOpen} />
                </span>
              </button>
            )}
          </div>
        }
      />

      {/* Responsive 2-Column Editorial Spread (Desktop: Left Story + Right Sticky Control Rail) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.42fr)_minmax(0,1fr)] lg:items-start lg:gap-x-12 lg:gap-y-7">
        {/* 1. Editorial Hero Stage (Cover Photo OR Pure Calends Typography) */}
        <div className="lg:col-start-1 lg:row-start-1">
          {showHeroPhoto ? (
            <section className="relative isolate flex min-h-[232px] flex-col justify-between overflow-hidden rounded-[24px] bg-[#21170e] p-5 text-white text-shadow-sm lg:min-h-[286px] lg:p-7">
              <img
                src={heroCoverUrl}
                alt={displayTitle}
                onError={() => setBrokenCover(heroCoverUrl)}
                className="absolute inset-0 -z-20 size-full object-cover object-[50%_56%]"
              />
              <div
                aria-hidden="true"
                className="absolute inset-0 -z-10"
                style={{
                  background:
                    'linear-gradient(180deg, rgba(16,9,2,0.58) 0%, rgba(16,9,2,0.22) 24%, transparent 42%, transparent 48%, rgba(16,9,2,0.80) 74%, rgba(16,9,2,0.94) 100%)',
                }}
              />

              {/* Quiet Top Badges (single Outing badge — never repeats category) */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {isOut && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-role-out-solid/95 px-2.5 py-1 text-[12px] font-semibold text-white backdrop-blur-sm">
                      <StoreIcon size={12} />
                      <span>{t('outing.label')}</span>
                    </span>
                  )}
                  {meal.isAuto && !isOut && (
                    <span className="rounded-full bg-black/52 px-2.5 py-1 text-[12px] font-medium text-white backdrop-blur-sm">
                      {t('mealcard.auto')}
                    </span>
                  )}
                </div>

                {computedFamilyAvg != null && meal.reviewCount > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-black/55 px-3 py-1 text-[13px] font-semibold tabular-nums text-white backdrop-blur-md">
                    <span className="text-[#ffad42]">
                      <StarMiniGlyph />
                    </span>
                    <span>{formatScoreX10(computedFamilyAvg)}</span>
                  </span>
                )}
              </div>

              {/* Bottom Editorial Time & Meta */}
              <div className="mt-14">
                <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-2">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <time
                      className="text-[clamp(44px,13vw,58px)] font-normal leading-none tracking-[-0.055em]"
                      style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                    >
                      {diningHHMM}
                    </time>
                    <span className="text-[15px] font-semibold">
                      {locale === 'en' ? 'Serve' : '开饭'}
                    </span>
                  </div>
                  <HeroLiveEntry photo={heroShot} onOpen={setActivePhoto} />
                </div>
                <p className="mt-1.5 text-[14px] font-medium text-white/90 tabular-nums">
                  {statusLineText}
                </p>
              </div>
            </section>
          ) : (
            /* Cardless Typographic Time Block when meal has no photo */
            <section className="space-y-2 pb-1">
              {(isOut || meal.isAuto || (computedFamilyAvg != null && meal.reviewCount > 0)) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    {isOut && (
                      <Badge tone="out" size="sm" icon={<StoreIcon size={12} />}>
                        {t('outing.label')}
                      </Badge>
                    )}
                    {meal.isAuto && !isOut && (
                      <Badge tone="neutral" size="xs">
                        {t('mealcard.auto')}
                      </Badge>
                    )}
                  </div>
                  {computedFamilyAvg != null && meal.reviewCount > 0 && (
                    <HalfStarsDisplay scoreX10={computedFamilyAvg} size={15} />
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-baseline gap-x-2.5">
                <time
                  className="text-[52px] font-normal leading-[1.04] tracking-[-0.055em] text-ink"
                  style={{ fontFamily: 'Georgia, "Times New Roman", serif' }}
                >
                  {diningHHMM}
                </time>
                <span className="text-[15px] font-semibold text-ink-muted">
                  {locale === 'en' ? 'Serve' : '开饭'}
                </span>
              </div>

              <p
                className={cn(
                  'text-[14px] font-medium tabular-nums',
                  meal.status === 'ordering' && !isOut
                    ? 'text-brand-text'
                    : 'text-ink-muted',
                )}
              >
                {statusLineText}
              </p>
            </section>
          )}
        </div>

        {/* 2. Control & Status Rail (Mobile: right under Hero; Desktop: Right Sticky Sidebar) */}
        <aside className="space-y-5 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:sticky lg:top-7">
          {/* Signature Home <-> Outing 3D Flip + Primary CTA */}
          <MealModeCard
            meal={meal}
            canOrder={detail.canOrder}
            dishCount={detail.orders.length}
            myOrderCount={detail.myOrderDishIds.length}
            onKindChanged={handleKindOptimistic}
            onOpenOutingForm={() => setOutingOpen(true)}
            onRefresh={fetchDetail}
          />

          {/* Lifecycle Progress Rail + Single Meta Group (No Double Dividers) */}
          <div className="border-t border-hairline pt-4">
            <MealLifecycleRail kind={meal.kind} status={meal.status} />

            {/* Home Cook Summary */}
            {!isOut && (
              <div className="mt-4 flex items-center gap-2.5 text-[14px]">
                <ChefHatIcon size={17} className="shrink-0 text-role-cook" />
                {detail.roles.cook.length > 0 ? (
                  <div className="flex min-w-0 items-center gap-2">
                    <AvatarStack users={detail.roles.cook} max={4} size="xs" />
                    <span className="truncate font-medium text-ink">
                      {t(meal.status === 'done' ? 'detail.cooked' : 'detail.cook', {
                        name: detail.roles.cook
                          .map((u) => u.name)
                          .join(t('common.listSep')),
                      })}
                    </span>
                  </div>
                ) : (
                  <span className="text-ink-muted">{t('detail.noCook')}</span>
                )}
              </div>
            )}

            {/* Outing Bill Strip (Rendered ONCE: Total / Per-Capita / We Paid) + Companions */}
            {isOut && hasLifecycleMeta && (
              <div className="mt-4 space-y-3.5">
                {hasOutingMoney && (
                  <div className="grid grid-cols-3 divide-x divide-hairline rounded-[16px] bg-surface-muted/75 py-3">
                    <div className="min-w-0 px-2.5 sm:px-3">
                      <div className="truncate text-[12px] text-ink-muted">
                        {t('outing.total')}
                      </div>
                      <div className="mt-0.5 break-all text-[clamp(14px,3.8vw,17px)] font-bold leading-snug tabular-nums text-ink">
                        {meal.totalCents != null ? `¥${formatCents(meal.totalCents)}` : '—'}
                      </div>
                    </div>
                    <div className="min-w-0 px-2.5 sm:px-3">
                      <div className="truncate text-[12px] text-ink-muted">
                        {meal.headcount
                          ? `${meal.headcount}${locale === 'zh' ? '人人均' : '/ea'}`
                          : t('outing.headcount')}
                      </div>
                      <div className="mt-0.5 break-all text-[clamp(14px,3.8vw,17px)] font-bold leading-snug tabular-nums text-role-out">
                        {perCapitaCents != null ? `¥${formatCents(perCapitaCents)}` : '—'}
                      </div>
                    </div>
                    <div className="min-w-0 px-2.5 sm:px-3">
                      <div className="truncate text-[12px] text-ink-muted">
                        {t('outing.paid')}
                      </div>
                      <div className="mt-0.5 break-all text-[clamp(14px,3.8vw,17px)] font-bold leading-snug tabular-nums text-ink">
                        {meal.paidCents != null ? `¥${formatCents(meal.paidCents)}` : '—'}
                      </div>
                    </div>
                  </div>
                )}

                {meal.companions.length > 0 && (
                  <div className="flex items-center gap-2 text-[13px] text-ink-muted">
                    <AvatarStack users={meal.companions} max={5} size="xs" />
                    <span className="truncate font-medium text-ink-secondary">
                      {meal.companions.map((c) => c.name).join(t('common.listSep'))}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Focused Active Workflow Controls (ordering & cooking only; done keeps single primary CTA on Review) */}
          {hasWorkflowButtons && (
            <div className="flex flex-wrap items-center gap-2.5">
              {showActiveCookBtn && (
                <Button
                  variant="secondary"
                  size="md"
                  loading={busyAction === 'cook'}
                  leadingIcon={<ChefHatIcon size={16} />}
                  onClick={() => void handleToggleCook()}
                >
                  {cookButtonLabel}
                </Button>
              )}

              {showStartCookingBtn && (
                <Button
                  variant={detail.canOrder ? 'secondary' : 'primary'}
                  size="md"
                  loading={busyAction === 'status:cooking'}
                  leadingIcon={<FlameIcon size={16} />}
                  onClick={() => void handleSetStatus('cooking')}
                >
                  {t('controls.startCooking')}
                </Button>
              )}

              {showFinishBtn && (
                <Button
                  variant="primary"
                  size="md"
                  loading={busyAction === 'status:done'}
                  leadingIcon={<CheckIcon size={16} />}
                  onClick={() => void handleSetStatus('done')}
                >
                  {t('controls.finish')}
                </Button>
              )}
            </div>
          )}

          {/* Desktop Right Sticky Rail — Review Summary / Recap Entry for Done Meals */}
          {meal.status === 'done' && (
            <section className="hidden space-y-3.5 border-t border-hairline pt-5 lg:block">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-[17px] font-bold tracking-[-0.015em] text-ink">
                  {t('review.title')}
                </h2>
                {detail.reviews.length > 0 && (
                  <span className="text-[13px] tabular-nums text-ink-muted">
                    {locale === 'en'
                      ? `${detail.reviews.length} ${detail.reviews.length === 1 ? 'review' : 'reviews'}`
                      : `${detail.reviews.length} 人评价`}
                  </span>
                )}
              </div>

              {computedFamilyAvg != null && detail.reviews.length > 0 ? (
                <div className="flex items-center gap-3 rounded-[18px] bg-surface-muted/70 px-4 py-3.5">
                  <span className="text-[32px] font-bold leading-none tracking-[-0.04em] tabular-nums text-ink">
                    {formatScoreX10(computedFamilyAvg)}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <HalfStarsDisplay scoreX10={computedFamilyAvg} size={15} showNumber={false} />
                    <p className="truncate text-[12px] text-ink-muted">
                      {detail.myReview
                        ? detail.myReview.comment || t('review.submitted')
                        : locale === 'en'
                          ? 'Add your rating to this meal'
                          : '还没评分，来写一句感受'}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-[13px] leading-relaxed text-ink-muted">
                  {locale === 'en'
                    ? 'Record how this meal tasted with half-stars or the 6-axis flavor radar.'
                    : '用半星快评或六维风味雷达，记下这顿饭的味道。'}
                </p>
              )}

              <Button
                variant={detail.myReview ? 'secondary' : 'primary'}
                size="md"
                fullWidth
                data-desktop-review-edit="true"
                leadingIcon={<StarIcon size={15} />}
                onClick={openReviewComposer}
              >
                {detail.myReview
                  ? t('review.editMine')
                  : locale === 'en'
                    ? 'Write a review'
                    : '去评价这顿饭'}
              </Button>
            </section>
          )}

          {/* Independent Drinks Section linked to this Meal */}
          <div className="border-t border-hairline pt-6">
            <MealDrinksAdapter
              mealId={meal.id}
              date={meal.date}
              readOnly={meal.status === 'cancelled'}
            />
          </div>

          {/* Desktop Right Sticky Rail — Kitchen Roles visible alongside dishes for active home meals */}
          {!isOut && meal.status !== 'done' && (
            <MealRolesCard
              roles={detail.roles}
              myRoles={detail.myRoles}
              pendingKind={pendingDuty}
              onToggleDuty={(kind) => void handleToggleDuty(kind)}
              className="hidden lg:block"
            />
          )}
        </aside>

        {/* 3. Main Story Column (Dishes, Photos, Voting, Roles, Reviews) */}
        <div className="space-y-7 lg:col-start-1 lg:row-start-2">
          {/* Ordered Dishes Summary (Home Mode — Flat V2 Rows) */}
          {!isOut && (
            <section className="space-y-2 border-t border-hairline pt-6 lg:border-t-0 lg:pt-0">
              <div className="flex items-baseline justify-between gap-2">
                <h2 className="text-[21px] font-bold leading-[28px] tracking-[-0.025em] text-ink">
                  {t('detail.who')}
                </h2>
                {detail.orders.length > 0 && (
                  <span className="text-[13px] tabular-nums text-ink-muted">
                    {locale === 'en'
                      ? `${uniqueOrderPeopleCount} ${uniqueOrderPeopleCount === 1 ? 'person' : 'people'} · ${detail.orders.length} ${detail.orders.length === 1 ? 'dish' : 'dishes'}`
                      : t('detail.summary', {
                          p: uniqueOrderPeopleCount,
                          d: detail.orders.length,
                        })}
                  </span>
                )}
              </div>

              {detail.orders.length === 0 ? (
                <div className="rounded-[18px] bg-surface-muted/65 px-4 py-7 text-center">
                  <p className="text-[14px] text-ink-muted">
                    {detail.canOrder
                      ? t('detail.noOrdersOpen')
                      : t('detail.noOrdersClosed')}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-hairline">
                  {detail.orders.map((ord) => {
                    const imgSrc = uploadUrl(ord.dishImagePath);
                    const busy = togglingDishId === ord.dishId;
                    return (
                      <div
                        key={ord.dishId}
                        className="flex min-h-[78px] items-center gap-3.5 py-2.5"
                      >
                        <div className="h-[58px] w-[66px] shrink-0 overflow-hidden rounded-[14px] bg-surface-muted">
                          {imgSrc && !brokenOrderImgs.has(ord.dishId) ? (
                            <img
                              src={imgSrc}
                              alt={ord.dishName}
                              loading="lazy"
                              onError={() =>
                                setBrokenOrderImgs((prev) => new Set(prev).add(ord.dishId))
                              }
                              className="size-full object-cover"
                            />
                          ) : (
                            <div className="flex size-full items-center justify-center text-ink-muted">
                              <SteamBowlIcon size={20} />
                            </div>
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[16px] font-semibold leading-[22px] tracking-[-0.015em] text-ink">
                            {ord.dishName}
                          </div>
                          <div className="mt-1.5 flex items-center gap-2">
                            <AvatarStack users={ord.users} max={4} size="xs" />
                            <span className="truncate text-[13px] text-ink-muted">
                              {ord.users.map((u) => u.name).join(t('common.listSep'))}
                            </span>
                          </div>
                        </div>

                        {detail.canOrder && (
                          <button
                            type="button"
                            data-quick-order={ord.dishId}
                            disabled={busy}
                            aria-pressed={ord.orderedByMe}
                            aria-label={`${ord.dishName} +1`}
                            onClick={() => void handleQuickToggleOrder(ord.dishId)}
                            className="group/plus -my-1 -mr-1 inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-center rounded-[10px] px-1 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)] disabled:opacity-50"
                          >
                            <span
                              data-press-inner="true"
                              className={cn(
                                'inline-flex h-[34px] min-w-[44px] items-center justify-center gap-1 rounded-full px-3 text-[13px] font-semibold transition-[background-color,color,transform,scale] duration-150 ease-[var(--ease-out)] group-active/plus:scale-[0.94] motion-reduce:group-active/plus:scale-100',
                                ord.orderedByMe
                                  ? 'bg-brand text-brand-fg'
                                  : 'bg-surface-muted text-ink group-hover/plus:bg-surface-hover',
                              )}
                            >
                              <AnimatePresence initial={false} mode="popLayout">
                                {ord.orderedByMe && (
                                  <m.span
                                    key="chk"
                                    initial={reduce ? false : { opacity: 0, scale: 0.6 }}
                                    animate={{ opacity: 1, scale: 1 }}
                                    exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
                                    transition={
                                      reduce
                                        ? { duration: 0.08 }
                                        : { duration: 0.16, ease: EASINGS.out }
                                    }
                                    className="inline-flex items-center justify-center"
                                  >
                                    <CheckIcon size={13} strokeWidth={2.6} active={ord.orderedByMe} />
                                  </m.span>
                                )}
                              </AnimatePresence>
                              <span>+1</span>
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Photo Wall + Upload (TableKit MealPhotosSection) */}
          <MealPhotosSection
            mealId={meal.id}
            photos={detail.photos}
            wallShots={wallShots}
            coverKey={coverKey}
            canAdd={Boolean(user)}
            headingRef={photoHeadingRef}
            onOpenPhoto={setActivePhoto}
            onPhotosChanged={fetchDetail}
            onPhotoAdded={handlePhotoAdded}
          />

          {/* Cover Photo Voting (shown when >= 2 photos) */}
          {shots.length >= 2 && (
            <PhotoVoteSection
              photos={detail.photos}
              shots={shots}
              coverKey={coverKey}
              votedKey={votedKey}
              canVote={Boolean(user)}
              onVote={handleVoteByKey}
            />
          )}

          {/* Kitchen Roles (Always visible on mobile; on desktop shown here for done meals) */}
          {!isOut && (
            <MealRolesCard
              roles={detail.roles}
              myRoles={detail.myRoles}
              pendingKind={pendingDuty}
              onToggleDuty={(kind) => void handleToggleDuty(kind)}
              className={meal.status !== 'done' ? 'lg:hidden' : undefined}
            />
          )}

          {/* Dual Half-Star & 6-Axis Radar Review Section (when meal is done) */}
          {meal.status === 'done' && (
            <div id="meal-reviews" className="scroll-mt-6">
              <ReviewSection
                mealId={meal.id}
                reviews={detail.reviews}
                myReview={detail.myReview}
                avgDims={detail.avgDims}
                avgScoreX10={meal.avgScoreX10}
                photos={detail.photos}
                shots={shots}
                currentUser={user}
                onOpenPhoto={setActivePhoto}
                onRefresh={fetchDetail}
                openEditSignal={reviewEditSeq}
              />
            </div>
          )}
        </div>
      </div>

      {/* Shared Meal & Review Live Photo Lightbox (mounted once per meal) */}
      <MealLightbox
        photos={shots}
        active={activePhoto}
        onChange={setActivePhoto}
        muted={liveMuted}
        onMutedChange={setLiveMuted}
        returnFocus={photoHeadingRef}
        onDelete={handleDeletePhotoByKey}
      />

      {/* Outing Form Sheet */}
      <OutingFormSheet
        open={outingOpen}
        onClose={() => setOutingOpen(false)}
        meal={meal}
        venues={detail.venues}
        members={members}
        onSaved={fetchDetail}
      />

      {/* Meal Management Overflow Sheet */}
      <DialogSheet
        open={manageSheetOpen}
        onClose={() => setManageSheetOpen(false)}
        title={locale === 'en' ? 'Meal actions' : '饭局管理'}
        description={`${displayTitle} · ${dateLabel} ${diningHHMM}`}
      >
        <div className="divide-y divide-hairline pb-2">
          {canReopen && (
            <button
              type="button"
              disabled={busyAction === 'status:ordering'}
              onClick={() => void handleSetStatus('ordering')}
              className="flex min-h-[54px] w-full cursor-pointer items-center gap-3.5 py-2 text-left text-[16px] font-medium text-ink transition-opacity active:opacity-70 disabled:opacity-50"
            >
              <RefreshCwIcon size={18} className="shrink-0 text-ink-muted" />
              <span>{reopenLabel}</span>
            </button>
          )}

          {canCancel && (
            <button
              type="button"
              onClick={() => {
                setManageSheetOpen(false);
                setCancelConfirmOpen(true);
              }}
              className="flex min-h-[54px] w-full cursor-pointer items-center gap-3.5 py-2 text-left text-[16px] font-medium text-ink transition-opacity active:opacity-70"
            >
              <XIcon size={18} className="shrink-0 text-ink-muted" />
              <span>{t('controls.cancelMeal')}</span>
            </button>
          )}

          {detail.canDelete && (
            <button
              type="button"
              onClick={() => {
                setManageSheetOpen(false);
                setDeleteConfirmOpen(true);
              }}
              className="flex min-h-[54px] w-full cursor-pointer items-center gap-3.5 py-2 text-left text-[16px] font-semibold text-danger transition-opacity active:opacity-70"
            >
              <Trash2Icon size={18} className="shrink-0" />
              <span>{t('controls.deleteMeal')}</span>
            </button>
          )}
        </div>
      </DialogSheet>

      {/* Cancel Meal Confirm Dialog */}
      <DialogSheet
        open={cancelConfirmOpen}
        onClose={() => setCancelConfirmOpen(false)}
        title={t('controls.cancelMeal')}
        description={
          locale === 'zh'
            ? '取消后家人将无法继续点菜，之后仍可以重新开放。'
            : 'Ordering will be closed. You can reopen it later if needed.'
        }
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={busyAction === 'status:cancelled'}
              onClick={() => setCancelConfirmOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={busyAction === 'status:cancelled'}
              onClick={() => void handleSetStatus('cancelled')}
            >
              {t('common.confirm')}
            </Button>
          </div>
        }
      >
        <p className="text-[14px] text-ink-secondary">
          {displayTitle} · {dateLabel} {diningHHMM}
        </p>
      </DialogSheet>

      {/* Delete Meal Confirm Dialog */}
      <DialogSheet
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        title={t('controls.deleteMeal')}
        description={t('controls.deleteConfirm')}
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={busyAction === 'delete'}
              onClick={() => setDeleteConfirmOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={busyAction === 'delete'}
              onClick={() => void handleDeleteMeal()}
            >
              {t('common.delete')}
            </Button>
          </div>
        }
      >
        <div className="flex items-center gap-2.5 rounded-[16px] bg-danger-bg px-4 py-3 text-[13px] font-medium text-danger">
          <Trash2Icon size={16} className="shrink-0" />
          <span>
            {displayTitle} · {dateLabel} {diningHHMM}
          </span>
        </div>
      </DialogSheet>
    </div>
  );
}
