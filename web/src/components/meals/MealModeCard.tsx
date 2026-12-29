import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, m } from 'motion/react';
import {
  ChevronRightIcon,
  CoinsIcon,
  StoreIcon,
  UtensilsIcon,
  type AnimatedIconHandle,
} from '@/components/icons';
import { Button, DialogSheet, useToast } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
import type { MealDetail, MealKind } from '@/lib/types';

export interface MealModeCardProps {
  meal: MealDetail['meal'];
  canOrder: boolean;
  dishCount: number;
  myOrderCount: number;
  onKindChanged: (nextKind: MealKind) => void;
  onOpenOutingForm: () => void;
  onRefresh?: () => Promise<void> | void;
}

export function MealModeCard({
  meal,
  canOrder,
  dishCount,
  myOrderCount,
  onKindChanged,
  onOpenOutingForm,
  onRefresh,
}: MealModeCardProps) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const reduce = useLiveReducedMotion();

  const iconBtnRef = useRef<HTMLButtonElement>(null);
  const iconHandleRef = useRef<AnimatedIconHandle>(null);
  const switchTimerRef = useRef<number | null>(null);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [flipSeq, setFlipSeq] = useState(0);

  useEffect(() => {
    return () => {
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
      }
    };
  }, []);

  const isOut = meal.kind === 'out';
  const nextKind: MealKind = isOut ? 'home' : 'out';

  const handleConfirmSwitch = () => {
    if (switching) return;
    setConfirmOpen(false);
    setSwitching(true);

    const prevKind = meal.kind;
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current);
    }

    // Wait 120ms after dialog begins closing so the backdrop clears before icon flip
    switchTimerRef.current = window.setTimeout(async () => {
      switchTimerRef.current = null;
      onKindChanged(nextKind);
      setFlipSeq((s) => s + 1);
      window.setTimeout(() => iconHandleRef.current?.startAnimation(), 95);

      try {
        await api.meals.setKind(meal.id, nextKind);
        await onRefresh?.();
      } catch (err) {
        onKindChanged(prevKind);
        const msg = err instanceof ApiError ? err.message : t('err.network');
        toast.error(msg);
      } finally {
        setSwitching(false);
      }
    }, 120);
  };

  // Home 3-state heading & concise subtitle (never shows "点你想吃的 / 点菜已结束" on cooking/done)
  const homeTitle = canOrder
    ? t('detail.pick')
    : dishCount > 0
      ? locale === 'en'
        ? `${dishCount} dishes ordered`
        : `本餐已点 ${dishCount} 道菜`
      : locale === 'en'
        ? 'Home meal'
        : '在家做饭';

  const homeSubtitle = canOrder
    ? t('order.cta')
    : meal.status === 'cancelled'
      ? t('detail.orderCancelled')
      : myOrderCount > 0
        ? locale === 'en'
          ? `You picked ${myOrderCount}`
          : `我点了 ${myOrderCount} 道`
        : meal.status === 'cooking'
          ? locale === 'en'
            ? 'Cooking in progress'
            : '正在做饭中'
          : locale === 'en'
            ? 'Meal completed'
            : '本餐已完成';

  // Outing venue card shows ONLY place + single category tag (no duplicated spend/per-capita here)
  const hasOutingDetails = Boolean(
    meal.venueName?.trim() ||
      meal.outCategory ||
      meal.totalCents != null ||
      meal.paidCents != null,
  );
  const outSubtitle = meal.outCategory
    ? t(`outing.cat.${meal.outCategory}`)
    : !hasOutingDetails
      ? t('detail.outSub')
      : null;

  // Combined two-half flip totals ~190ms (95ms exit + 95ms enter), icon-only
  const flipInitial = reduce
    ? { opacity: 0 }
    : { opacity: 0, rotateY: -90, scale: 0.82 };
  const flipAnimate = reduce
    ? { opacity: 1, transition: { duration: 0.08 } }
    : {
        opacity: 1,
        rotateY: 0,
        scale: 1,
        transition: { duration: 0.095, ease: EASINGS.out },
      };
  const flipExit = reduce
    ? { opacity: 0, transition: { duration: 0.08 } }
    : {
        opacity: 0,
        rotateY: 90,
        scale: 0.82,
        transition: { duration: 0.095, ease: EASINGS.exit },
      };

  return (
    <>
      <section
        aria-label={isOut ? t('outing.label') : homeTitle}
        className={cn(
          'relative overflow-hidden rounded-[22px] p-4 transition-colors duration-300 ease-[var(--ease-out)]',
          isOut ? 'bg-role-out-bg' : 'bg-surface-muted',
        )}
      >
        <div className="relative z-10 space-y-3.5">
          <div className="flex items-start gap-3">
            {/* Clickable 44x44 flip mode icon chip (only icon flips; outer 44x44 hitbox never shrinks) */}
            <button
              ref={iconBtnRef}
              type="button"
              disabled={switching}
              onClick={() => setConfirmOpen(true)}
              aria-label={isOut ? t('mode.toHome') : t('mode.toOut')}
              title={isOut ? t('mode.toHome') : t('mode.toOut')}
              style={{ perspective: '240px' }}
              className={cn(
                'group/mode relative flex size-11 shrink-0 cursor-pointer select-none items-center justify-center rounded-[14px] bg-canvas',
                'transition-colors duration-150 ease-[var(--ease-out)]',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                'disabled:opacity-60',
                isOut ? 'text-role-out' : 'text-brand-text',
              )}
            >
              <span
                data-press-inner="true"
                className="flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/mode:scale-[0.94] motion-reduce:group-active/mode:scale-100"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <m.span
                    key={`${meal.kind}-${flipSeq}`}
                    data-mode-flip-icon={meal.kind}
                    initial={flipInitial}
                    animate={flipAnimate}
                    exit={flipExit}
                    className="flex items-center justify-center"
                  >
                    {isOut ? (
                      <StoreIcon ref={iconHandleRef} size={22} strokeWidth={2} />
                    ) : (
                      <UtensilsIcon ref={iconHandleRef} size={22} strokeWidth={2} />
                    )}
                  </m.span>
                </AnimatePresence>
              </span>
            </button>

            {/* Title, Place/Order Summary & >=44x44 Mode Switch Trigger */}
            <div className="min-w-0 flex-1">
              <div className="flex items-start justify-between gap-2">
                <m.div
                  key={`mode-copy-${meal.kind}`}
                  initial={reduce ? false : { opacity: 0.72, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={reduce ? { duration: 0.08 } : { duration: 0.2, ease: EASINGS.out }}
                  className="min-w-0 flex-1 pt-0.5"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="line-clamp-2 break-words text-[16px] font-semibold leading-[22px] tracking-[-0.015em] text-ink">
                      {isOut
                        ? meal.venueName?.trim() || t('detail.outTitle')
                        : homeTitle}
                    </h2>
                    {!isOut && canOrder && myOrderCount > 0 && (
                      <span className="shrink-0 rounded-full bg-brand-wash px-2 py-0.5 text-[11px] font-semibold tabular-nums text-brand-text">
                        {locale === 'en' ? `${myOrderCount} picked` : `已点 ${myOrderCount} 道`}
                      </span>
                    )}
                  </div>
                  {(isOut ? outSubtitle : homeSubtitle) && (
                    <p
                      className={cn(
                        'mt-1 text-[13px] leading-[19px] tabular-nums',
                        isOut && meal.outCategory
                          ? 'font-medium text-role-out'
                          : 'text-ink-muted',
                      )}
                    >
                      {isOut ? outSubtitle : homeSubtitle}
                    </p>
                  )}
                </m.div>

                <button
                  type="button"
                  data-mode-switch="true"
                  disabled={switching}
                  onClick={() => setConfirmOpen(true)}
                  className={cn(
                    '-my-2 -mr-2 inline-flex min-h-[44px] min-w-[44px] shrink-0 cursor-pointer items-center justify-end rounded-[10px] px-2 text-[12px] font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]',
                    isOut ? 'text-role-out/90' : 'text-brand-text',
                  )}
                >
                  {isOut ? t('mode.toHome') : t('mode.toOut')}
                </button>
              </div>
            </div>
          </div>

          {/* Dedicated Single Primary Action Bar (Home Ordering OR Outing Edit Entry) */}
          <m.div
            key={`mode-cta-${meal.kind}`}
            initial={reduce ? false : { opacity: 0.72, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduce ? { duration: 0.08 } : { duration: 0.2, ease: EASINGS.out }}
          >
          {isOut ? (
            <Button
              variant={meal.status === 'done' && hasOutingDetails ? 'secondary' : 'outing'}
              size="md"
              fullWidth
              leadingIcon={<CoinsIcon size={16} />}
              onClick={onOpenOutingForm}
              className={
                meal.status === 'done' && hasOutingDetails
                  ? 'bg-canvas text-role-out hover:bg-canvas/85'
                  : undefined
              }
            >
              {t('outing.log')}
            </Button>
          ) : canOrder ? (
            <Link
              to={`/meals/${meal.id}/order`}
              className={cn(
                'group/go flex min-h-[46px] w-full select-none items-center justify-center gap-1.5 rounded-full bg-action px-5 text-[15px] font-semibold text-action-fg',
                'transition-colors duration-150 ease-[var(--ease-out)] hover:bg-action-hover',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
              )}
            >
              <span
                data-press-inner="true"
                className="inline-flex items-center gap-1.5 transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/go:scale-[0.96] motion-reduce:group-active/go:scale-100"
              >
                <span>{myOrderCount > 0 ? t('order.edit') : t('order.go')}</span>
                <ChevronRightIcon
                  size={16}
                  strokeWidth={2.2}
                  className="transition-transform duration-150 ease-[var(--ease-out)] group-hover/go:translate-x-[2px] motion-reduce:group-hover/go:translate-x-0"
                />
              </span>
            </Link>
          ) : null}
          </m.div>
        </div>
      </section>

      {/* Switch Confirmation DialogSheet */}
      <DialogSheet
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title={isOut ? t('mode.confirmHomeTitle') : t('mode.confirmOutTitle')}
        description={
          isOut
            ? locale === 'zh'
              ? '之前在「在家做」模式下点过的菜都会自动恢复。'
              : 'Any dishes ordered while in Home mode will be restored automatically.'
            : dishCount > 0
              ? t('mode.confirmOutOrders', { n: dishCount })
              : locale === 'zh'
                ? '随时可以点击左侧图标切回在家吃。'
                : 'You can switch back to eating at home anytime by tapping the icon.'
        }
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
              {t('common.cancel')}
            </Button>
            <Button
              variant={isOut ? 'primary' : 'outing'}
              onClick={handleConfirmSwitch}
            >
              {isOut ? t('mode.confirmHomeDo') : t('mode.confirmOutDo')}
            </Button>
          </div>
        }
      >
        <div className="flex items-center gap-3.5 rounded-[18px] bg-surface-muted p-4 text-sm text-ink-body">
          <span
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-canvas',
              isOut ? 'text-brand-text' : 'text-role-out',
            )}
          >
            {isOut ? <UtensilsIcon size={20} /> : <StoreIcon size={20} />}
          </span>
          <p className="text-[13px] leading-[1.6] text-ink-secondary">
            {isOut
              ? locale === 'zh'
                ? '切回在家吃后，可继续使用菜单点菜、认领主厨和记录厨房分工。'
                : 'Back at home, you can pick dishes from the menu, claim chef duty, and track kitchen roles.'
              : locale === 'zh'
                ? '外出模式下可随手记下店名、分类、总价、人均和同行家人，全部选填不强迫。'
                : 'In Dining Out mode, optionally jot down the venue, category, spend, and who joined.'}
          </p>
        </div>
      </DialogSheet>
    </>
  );
}
