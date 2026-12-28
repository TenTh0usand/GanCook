import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import {
  ChevronRightIcon,
  CoinsIcon,
  StoreIcon,
  UtensilsIcon,
  type AnimatedIconHandle,
} from '@/components/icons';
import { Badge, Button, DialogSheet, useToast } from '@/components/ui';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { cn, formatCents } from '@/lib/format';
import { fireMoneyBurst } from '@/lib/money-burst';
import { SPRINGS } from '@/lib/motion';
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
  const reduce = useReducedMotion();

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

    // Wait 180ms after dialog begins closing so the backdrop clears before particles erupt
    switchTimerRef.current = window.setTimeout(async () => {
      switchTimerRef.current = null;
      onKindChanged(nextKind);
      setFlipSeq((s) => s + 1);
      window.setTimeout(() => iconHandleRef.current?.startAnimation(), 60);
      fireMoneyBurst(
        iconBtnRef.current,
        nextKind === 'out' ? 'spend' : 'save',
        t('mode.saved'),
      );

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
    }, 180);
  };

  // Outing quick summary line when money/category already recorded
  const outMetaParts: string[] = [];
  if (meal.outCategory) {
    outMetaParts.push(t(`outing.cat.${meal.outCategory}`));
  }
  if (meal.totalCents != null) {
    outMetaParts.push(t('outing.totalShort', { n: formatCents(meal.totalCents) }));
  }
  if (meal.totalCents != null && meal.headcount && meal.headcount > 0) {
    outMetaParts.push(
      t('outing.perShort', {
        n: formatCents(Math.round(meal.totalCents / meal.headcount)),
      }),
    );
  }

  const homeSubtitle = canOrder
    ? t('order.cta')
    : meal.status === 'cancelled'
      ? t('detail.orderCancelled')
      : t('detail.orderEnded');

  const outSubtitle =
    outMetaParts.length > 0 ? outMetaParts.join(' · ') : t('detail.outSub');

  const flipInitial = reduce
    ? { opacity: 0 }
    : { opacity: 0, rotateY: -90, scale: 0.75 };
  const flipAnimate = reduce
    ? { opacity: 1 }
    : { opacity: 1, rotateY: 0, scale: 1 };
  const flipExit = reduce
    ? { opacity: 0 }
    : { opacity: 0, rotateY: 90, scale: 0.75 };

  return (
    <>
      <section
        aria-label={isOut ? t('outing.label') : t('detail.pick')}
        className={cn(
          'gc-card relative overflow-hidden rounded-[20px] border p-4 shadow-[var(--shadow-elev-1)]',
          'transition-[border-color] duration-300 ease-[var(--ease-out)]',
          isOut ? 'border-[var(--role-out-border)] bg-surface' : 'border-brand-wash-border bg-surface',
        )}
      >
        {/* Home warm wash */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 bg-brand-wash/65 transition-opacity duration-[400ms] ease-[var(--ease-out)]',
            isOut ? 'opacity-0' : 'opacity-100',
          )}
        />
        {/* Outing berry-rose tonal wash */}
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 bg-role-out-bg/90 transition-opacity duration-[400ms] ease-[var(--ease-out)]',
            isOut ? 'opacity-100' : 'opacity-0',
          )}
        />

        <div className="relative z-10 flex items-center gap-3">
          {/* Clickable 44x44 3D flip mode icon chip */}
          <button
            ref={iconBtnRef}
            type="button"
            disabled={switching}
            onClick={() => setConfirmOpen(true)}
            aria-label={isOut ? t('mode.toHome') : t('mode.toOut')}
            title={isOut ? t('mode.toHome') : t('mode.toOut')}
            style={{ perspective: '240px' }}
            className={cn(
              'relative flex size-11 shrink-0 cursor-pointer select-none items-center justify-center rounded-2xl border shadow-[var(--sheen-top)]',
              'transition-[transform,background-color,border-color,color] duration-150 ease-[var(--ease-out)]',
              'not-disabled:active:scale-[0.94] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
              'disabled:opacity-60',
              isOut
                ? 'border-[var(--role-out-border)] bg-surface text-role-out'
                : 'border-brand-wash-border bg-surface text-brand-text',
            )}
          >
            <AnimatePresence mode="wait" initial={false}>
              <m.span
                key={`${meal.kind}-${flipSeq}`}
                initial={flipInitial}
                animate={flipAnimate}
                exit={flipExit}
                transition={SPRINGS.bouncy}
                className="flex items-center justify-center"
              >
                {isOut ? (
                  <StoreIcon ref={iconHandleRef} size={22} strokeWidth={2} />
                ) : (
                  <UtensilsIcon ref={iconHandleRef} size={22} strokeWidth={2} />
                )}
              </m.span>
            </AnimatePresence>
          </button>

          {/* Title & Subtitle */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="truncate text-[16px] font-semibold leading-6 tracking-[-0.015em] text-ink">
                {isOut
                  ? meal.venueName || t('detail.outTitle')
                  : t('detail.pick')}
              </h2>
              {!isOut && myOrderCount > 0 && (
                <span className="font-mono text-xs font-semibold tabular-nums text-brand-text">
                  {t('detail.picked', { n: myOrderCount })}
                </span>
              )}
              {isOut && (
                <Badge tone="out" size="xs">
                  {t('outing.label')}
                </Badge>
              )}
            </div>
            <p
              className={cn(
                'mt-0.5 truncate text-xs leading-4',
                isOut && outMetaParts.length > 0
                  ? 'font-mono font-medium tabular-nums text-role-out'
                  : 'text-ink-secondary',
              )}
            >
              {isOut ? outSubtitle : homeSubtitle}
            </p>
            <button
              type="button"
              disabled={switching}
              onClick={() => setConfirmOpen(true)}
              className={cn(
                'mt-1 inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold underline-offset-2 hover:underline',
                isOut ? 'text-role-out/85' : 'text-brand-wash-fg/85',
              )}
            >
              {isOut ? t('mode.toHome') : t('mode.toOut')}
            </button>
          </div>

          {/* Right Primary Action */}
          <div className="shrink-0">
            {isOut ? (
              <Button
                variant="outing"
                size="sm"
                leadingIcon={<CoinsIcon size={15} />}
                onClick={onOpenOutingForm}
              >
                {t('outing.log')}
              </Button>
            ) : canOrder ? (
              <Link
                to={`/meals/${meal.id}/order`}
                className={cn(
                  'inline-flex min-h-[var(--ctl-h-sm)] select-none items-center justify-center gap-1 rounded-full bg-brand ps-3.5 pe-2.5 text-xs font-semibold text-brand-fg shadow-[var(--sheen-top)]',
                  'transition-[transform,background-color] duration-150 ease-[var(--ease-out)] hover:bg-brand-strong active:scale-[0.96]',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                )}
              >
                <span>{myOrderCount > 0 ? t('order.edit') : t('order.go')}</span>
                <ChevronRightIcon size={15} />
              </Link>
            ) : null}
          </div>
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
              variant={isOut ? 'brand' : 'outing'}
              onClick={handleConfirmSwitch}
            >
              {isOut ? t('mode.confirmHomeDo') : t('mode.confirmOutDo')}
            </Button>
          </div>
        }
      >
        <div className="flex items-center gap-3 rounded-2xl border border-hairline bg-surface-muted/60 p-3.5 text-sm text-ink-body">
          <span
            className={cn(
              'flex size-10 shrink-0 items-center justify-center rounded-xl border bg-surface',
              isOut
                ? 'border-brand-wash-border text-brand-text'
                : 'border-[var(--role-out-border)] text-role-out',
            )}
          >
            {isOut ? <UtensilsIcon size={20} /> : <StoreIcon size={20} />}
          </span>
          <p className="text-xs leading-relaxed text-ink-secondary">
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
