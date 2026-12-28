import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  CalendarIcon,
  CheckIcon,
  ChefHatIcon,
  FlameIcon,
  RefreshCwIcon,
  StoreIcon,
  Trash2Icon,
  UtensilsIcon,
  XIcon,
} from '@/components/icons';
import { PageHeader } from '@/components/AppShell';
import { MealLifecycleRail } from '@/components/meals/MealLifecycleRail';
import { MealModeCard } from '@/components/meals/MealModeCard';
import { MealPhotosSection } from '@/components/meals/MealPhotosSection';
import { MealRolesCard } from '@/components/meals/MealRolesCard';
import { OutingFormSheet } from '@/components/meals/OutingFormSheet';
import { PhotoVoteSection } from '@/components/meals/PhotoVoteSection';
import { ReviewSection } from '@/components/meals/ReviewSection';
import {
  AvatarStack,
  Badge,
  Button,
  Card,
  CardSkeleton,
  DialogSheet,
  EmptyState,
  HalfStarsDisplay,
  useToast,
  type BadgeTone,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import {
  cn,
  formatCents,
  formatDateLabel,
  formatDeadlineCountdown,
  formatTimeHHMM,
  uploadUrl,
} from '@/lib/format';
import { MEAL_TYPE_MAP } from '@/lib/roles';
import type {
  DutyKind,
  MealDetail,
  MealKind,
  MealPhotoItem,
  MealStatus,
} from '@/lib/types';

function statusBadgeTone(status: MealStatus): BadgeTone {
  switch (status) {
    case 'ordering':
      return 'order';
    case 'cooking':
      return 'cook';
    case 'done':
      return 'success';
    case 'cancelled':
      return 'neutral';
  }
}

export default function MealDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user, members, today, timezone } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();

  const [detail, setDetail] = useState<MealDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [outingOpen, setOutingOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [pendingDuty, setPendingDuty] = useState<DutyKind | null>(null);
  const [togglingDishId, setTogglingDishId] = useState<string | null>(null);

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

  if (loading && !detail) {
    return (
      <div className="space-y-4">
        <PageHeader title={t('meals.title')} backTo="/meals" />
        <CardSkeleton rows={3} />
        <CardSkeleton rows={2} />
        <CardSkeleton rows={3} />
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

    // Optimistic update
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

    // Optimistic update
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
      // Re-elect optimistic cover leader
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

  return (
    <div className="space-y-4">
      {/* Page Header */}
      <PageHeader
        backTo="/meals"
        title={
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true">{mealMeta.emoji}</span>
            <span className="truncate">{displayTitle}</span>
          </span>
        }
        subtitle={
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
            <CalendarIcon size={12} />
            <span>{t('detail.eatAt', { date: dateLabel, time: diningHHMM })}</span>
          </span>
        }
        right={
          <Badge tone={statusBadgeTone(meal.status)} size="md">
            {t(`status.${meal.status}`)}
          </Badge>
        }
      />

      {/* Status Info Card (Home vs Outing specifics + Lifecycle Rail) */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {meal.isAuto && (
              <Badge tone="neutral" size="xs">
                {t('mealcard.auto')}
              </Badge>
            )}
            {isOut ? (
              <>
                <Badge tone="out" size="sm" icon={<StoreIcon size={12} />}>
                  {t('outing.label')}
                </Badge>
                {meal.outCategory && (
                  <Badge tone="neutral" size="sm">
                    {t(`outing.cat.${meal.outCategory}`)}
                  </Badge>
                )}
              </>
            ) : meal.status === 'ordering' ? (
              <span className="font-mono text-xs font-medium tabular-nums text-brand-text">
                {formatDeadlineCountdown(
                  meal.orderDeadline,
                  t,
                  timezone,
                  today,
                )}
              </span>
            ) : (
              <span className="text-xs text-ink-muted">
                {meal.status === 'cancelled'
                  ? t('detail.orderCancelled')
                  : t('detail.orderEnded')}
              </span>
            )}
          </div>

          {meal.avgScoreX10 != null && meal.reviewCount > 0 && (
            <HalfStarsDisplay scoreX10={meal.avgScoreX10} size={14} />
          )}
        </div>

        {/* Meal Lifecycle Stepper */}
        <MealLifecycleRail kind={meal.kind} status={meal.status} />

        {/* Home Details: Cooks */}
        {!isOut && (
          <div className="flex items-center justify-between gap-3 rounded-xl bg-surface-muted/60 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] border border-[var(--role-cook-border)] bg-role-cook-bg text-role-cook shadow-[var(--sheen-top)]">
                <ChefHatIcon size={17} duotone />
              </span>
              {detail.roles.cook.length > 0 ? (
                <div className="flex min-w-0 items-center gap-2">
                  <AvatarStack users={detail.roles.cook} max={4} size="xs" />
                  <span className="truncate text-sm font-semibold text-ink">
                    {t('detail.cook', {
                      name: detail.roles.cook
                        .map((u) => u.name)
                        .join(t('common.listSep')),
                    })}
                  </span>
                </div>
              ) : (
                <span className="text-sm text-ink-muted">{t('detail.noCook')}</span>
              )}
            </div>
          </div>
        )}

        {/* Outing Details: Venue, Money Metrics in IBM Plex Mono, Companions */}
        {isOut && (
          <div className="space-y-3">
            {meal.venueName && (
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <StoreIcon size={16} className="shrink-0 text-role-out" />
                  <span className="truncate text-sm font-semibold text-ink">
                    {meal.venueName}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setOutingOpen(true)}
                  className="shrink-0 cursor-pointer text-xs font-semibold text-role-out hover:underline"
                >
                  {t('outing.log')}
                </button>
              </div>
            )}

            {(meal.totalCents != null ||
              perCapitaCents != null ||
              meal.paidCents != null) && (
              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-hairline-soft bg-surface-muted/50 px-3 py-2">
                  <div className="text-[11px] font-medium text-ink-muted">
                    {t('outing.total')}
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-ink">
                    {meal.totalCents != null ? `¥${formatCents(meal.totalCents)}` : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-hairline-soft bg-surface-muted/50 px-3 py-2">
                  <div className="text-[11px] font-medium text-ink-muted">
                    {meal.headcount ? `${meal.headcount}${locale === 'zh' ? '人人均' : '/ea'}` : t('outing.headcount')}
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-role-out">
                    {perCapitaCents != null ? `¥${formatCents(perCapitaCents)}` : '—'}
                  </div>
                </div>
                <div className="rounded-xl border border-hairline-soft bg-surface-muted/50 px-3 py-2">
                  <div className="text-[11px] font-medium text-ink-muted">
                    {t('outing.paid')}
                  </div>
                  <div className="mt-0.5 font-mono text-base font-bold tabular-nums text-ink">
                    {meal.paidCents != null ? `¥${formatCents(meal.paidCents)}` : '—'}
                  </div>
                </div>
              </div>
            )}

            {meal.companions.length > 0 && (
              <div className="flex items-center gap-2 text-xs text-ink-secondary">
                <AvatarStack users={meal.companions} max={5} size="xs" />
                <span className="truncate font-medium">
                  {meal.companions.map((c) => c.name).join(t('common.listSep'))}
                </span>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Signature Home <-> Outing 3D Flip + Money-Burst Mode Card */}
      <MealModeCard
        meal={meal}
        canOrder={detail.canOrder}
        dishCount={detail.orders.length}
        myOrderCount={detail.myOrderDishIds.length}
        onKindChanged={handleKindOptimistic}
        onOpenOutingForm={() => setOutingOpen(true)}
        onRefresh={fetchDetail}
      />

      {/* Quick Meal Controls */}
      <div className="flex flex-wrap items-center gap-2">
        {!isOut && meal.status !== 'cancelled' && (
          <Button
            variant={detail.myRoles.cook ? 'secondary' : 'brand'}
            size="sm"
            loading={busyAction === 'cook'}
            leadingIcon={<ChefHatIcon size={15} />}
            onClick={() => void handleToggleCook()}
          >
            {cookButtonLabel}
          </Button>
        )}

        {meal.status === 'ordering' && !isOut && (
          <Button
            variant="primary"
            size="sm"
            loading={busyAction === 'status:cooking'}
            leadingIcon={<FlameIcon size={15} />}
            onClick={() => void handleSetStatus('cooking')}
          >
            {t('controls.startCooking')}
          </Button>
        )}

        {(meal.status === 'cooking' || (meal.status === 'ordering' && isOut)) && (
          <Button
            variant="primary"
            size="sm"
            loading={busyAction === 'status:done'}
            leadingIcon={<CheckIcon size={15} />}
            onClick={() => void handleSetStatus('done')}
          >
            {t('controls.finish')}
          </Button>
        )}

        {meal.status !== 'ordering' && detail.canManage && (
          <Button
            variant="secondary"
            size="sm"
            loading={busyAction === 'status:ordering'}
            leadingIcon={<RefreshCwIcon size={14} />}
            onClick={() => void handleSetStatus('ordering')}
          >
            {reopenLabel}
          </Button>
        )}

        {meal.status !== 'cancelled' && meal.status !== 'done' && detail.canManage && (
          <Button
            variant="secondary"
            size="sm"
            leadingIcon={<XIcon size={14} />}
            onClick={() => setCancelConfirmOpen(true)}
          >
            {t('controls.cancelMeal')}
          </Button>
        )}

        {detail.canDelete && (
          <Button
            variant="danger"
            size="sm"
            leadingIcon={<Trash2Icon size={14} />}
            onClick={() => setDeleteConfirmOpen(true)}
          >
            {t('controls.deleteMeal')}
          </Button>
        )}
      </div>

      {/* Ordered Dishes Summary (Home Mode) */}
      {!isOut && (
        <Card className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[16px] font-semibold leading-6 tracking-[-0.015em] text-ink">
              {t('detail.who')}
            </h2>
            {detail.orders.length > 0 && (
              <span className="font-mono text-xs font-semibold tabular-nums text-ink-secondary">
                {t('detail.summary', {
                  p: uniqueOrderPeopleCount,
                  d: detail.orders.length,
                })}
              </span>
            )}
          </div>

          {detail.orders.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-hairline-strong bg-surface-muted/35 px-4 py-6 text-center">
              <p className="text-xs font-medium text-ink-muted">
                {detail.canOrder
                  ? t('detail.noOrdersOpen')
                  : t('detail.noOrdersClosed')}
              </p>
              {detail.canOrder && (
                <Link
                  to={`/meals/${meal.id}/order`}
                  className="mt-3 inline-flex min-h-[36px] items-center justify-center rounded-full bg-brand px-4 text-xs font-semibold text-brand-fg shadow-[var(--sheen-top)] transition-transform duration-150 active:scale-[0.96]"
                >
                  {t('order.go')}
                </Link>
              )}
            </div>
          ) : (
            <div className="divide-y divide-hairline-soft">
              {detail.orders.map((ord) => {
                const imgSrc = uploadUrl(ord.dishImagePath);
                const busy = togglingDishId === ord.dishId;
                return (
                  <div
                    key={ord.dishId}
                    className="flex items-center gap-3 py-2.5 first:pt-0.5 last:pb-0.5"
                  >
                    {imgSrc ? (
                      <img
                        src={imgSrc}
                        alt={ord.dishName}
                        loading="lazy"
                        className="size-11 shrink-0 rounded-xl bg-surface-muted object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                      />
                    ) : (
                      <div className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-ink-subtle">
                        <UtensilsIcon size={17} />
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-ink">
                        {ord.dishName}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5">
                        <AvatarStack users={ord.users} max={4} size="xs" />
                        <span className="truncate text-xs text-ink-muted">
                          {ord.users.map((u) => u.name).join(t('common.listSep'))}
                        </span>
                      </div>
                    </div>

                    {detail.canOrder && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleQuickToggleOrder(ord.dishId)}
                        className={cn(
                          'inline-flex min-h-[36px] shrink-0 cursor-pointer items-center gap-1 rounded-full border px-3 text-xs font-semibold',
                          'transition-[transform,background-color,border-color,color] duration-150 not-disabled:active:scale-[0.95] disabled:opacity-50',
                          ord.orderedByMe
                            ? 'border-[var(--role-order-border)] bg-role-order-bg text-role-order'
                            : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                        )}
                      >
                        {ord.orderedByMe ? (
                          <>
                            <CheckIcon size={13} strokeWidth={2.4} />
                            <span>+1</span>
                          </>
                        ) : (
                          <span>+1</span>
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}

      {/* Photo Wall + Upload + Lightbox */}
      <MealPhotosSection
        mealId={meal.id}
        photos={detail.photos}
        coverPhotoId={detail.coverPhotoId}
        onPhotosChanged={fetchDetail}
        onPhotoAdded={handlePhotoAdded}
        onPhotoDeleted={handlePhotoDeleted}
      />

      {/* Cover Photo Voting (shown when >= 2 photos) */}
      {detail.photos.length >= 2 && (
        <PhotoVoteSection
          mealId={meal.id}
          photos={detail.photos}
          coverPhotoId={detail.coverPhotoId}
          myVotePhotoId={detail.myVotePhotoId}
          onOptimisticVote={handleOptimisticVote}
          onVoteSettled={handleVoteSettled}
          onVoteFailed={() => void fetchDetail()}
        />
      )}

      {/* Kitchen Roles Card (Home Meals) */}
      {!isOut && (
        <MealRolesCard
          roles={detail.roles}
          myRoles={detail.myRoles}
          pendingKind={pendingDuty}
          onToggleDuty={(kind) => void handleToggleDuty(kind)}
        />
      )}

      {/* Dual Half-Star & 6-Axis Radar Review Section (when meal is done) */}
      {meal.status === 'done' && (
        <ReviewSection
          mealId={meal.id}
          reviews={detail.reviews}
          myReview={detail.myReview}
          avgDims={detail.avgDims}
          avgScoreX10={meal.avgScoreX10}
          photos={detail.photos}
          currentUser={user}
          onRefresh={fetchDetail}
        />
      )}

      {/* Outing Form Sheet */}
      <OutingFormSheet
        open={outingOpen}
        onClose={() => setOutingOpen(false)}
        meal={meal}
        venues={detail.venues}
        members={members}
        onSaved={fetchDetail}
      />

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
        <p className="text-sm text-ink-secondary">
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
        <div className="flex items-center gap-2.5 rounded-xl border border-[var(--tone-danger-border)] bg-danger-bg px-3.5 py-2.5 text-xs font-medium text-danger">
          <Trash2Icon size={16} className="shrink-0" />
          <span>
            {displayTitle} · {dateLabel} {diningHHMM}
          </span>
        </div>
      </DialogSheet>
    </div>
  );
}
