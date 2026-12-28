import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Button,
  DialogSheet,
  FieldLabel,
  Input,
  isEnterSubmit,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { api } from '@/lib/api';
import { cn, shiftDateYMD } from '@/lib/format';
import { guessMealType, MEAL_TYPE_MAP, MEAL_TYPES } from '@/lib/roles';
import type { MealListItem, MealType } from '@/lib/types';

export interface CreateMealSheetProps {
  open: boolean;
  onClose: () => void;
  defaultDate?: string;
  onCreated?: (meal: MealListItem) => void;
  navigateOnCreate?: boolean;
}

const SHEET_MEAL_ORDER: readonly MealType[] = [
  'breakfast',
  'lunch',
  'dinner',
  'snack',
  'late',
];

export function CreateMealSheet({
  open,
  onClose,
  defaultDate,
  onCreated,
  navigateOnCreate = true,
}: CreateMealSheetProps) {
  const { today } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();

  const [mealType, setMealType] = useState<MealType>('dinner');
  const [date, setDate] = useState<string>(defaultDate || today);
  const [diningTime, setDiningTime] = useState<string>('18:30');
  const [deadline, setDeadline] = useState<string>('21:30');
  const [title, setTitle] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  const tomorrow = shiftDateYMD(today, 1);

  useEffect(() => {
    if (!open) return;
    const now = new Date();
    const guessed = guessMealType(now.getHours(), now.getMinutes());
    const meta = MEAL_TYPE_MAP[guessed];
    setMealType(guessed);
    setDate(defaultDate || today);
    setDiningTime(meta.defaultDining);
    setDeadline(meta.defaultDeadline);
    setTitle('');
    setSubmitting(false);
  }, [open, defaultDate, today]);

  const handleSelectMealType = (nextType: MealType) => {
    setMealType(nextType);
    const meta = MEAL_TYPE_MAP[nextType];
    setDiningTime(meta.defaultDining);
    setDeadline(meta.defaultDeadline);
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (submitting) return;
    if (!date || !diningTime || !deadline) {
      toast.error(t('err.badInput'));
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.meals.create({
        mealType,
        date,
        diningTime,
        deadline,
        title: title.trim() || undefined,
      });
      onCreated?.(res.meal);
      onClose();
      if (navigateOnCreate) {
        navigate(`/meals/${res.id}`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setSubmitting(false);
    }
  };

  const orderedTypes = SHEET_MEAL_ORDER.map(
    (k) => MEAL_TYPES.find((m) => m.key === k) ?? MEAL_TYPE_MAP[k],
  );

  return (
    <DialogSheet
      open={open}
      onClose={onClose}
      title={t('create.title')}
      dismissible={!submitting}
      footer={
        <div className="flex items-center gap-2.5">
          <Button
            variant="secondary"
            onClick={onClose}
            disabled={submitting}
            className="flex-1"
          >
            {t('common.cancel')}
          </Button>
          <Button
            variant="primary"
            loading={submitting}
            onClick={() => void handleSubmit()}
            className="flex-[1.6]"
          >
            {t('create.submit')}
          </Button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* 5 Meal-Type Pills */}
        <div>
          <FieldLabel>{t('create.mealType')}</FieldLabel>
          <div className="grid grid-cols-5 gap-1.5">
            {orderedTypes.map((meta) => {
              const active = mealType === meta.key;
              return (
                <button
                  key={meta.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => handleSelectMealType(meta.key)}
                  className={cn(
                    'flex min-h-[56px] cursor-pointer select-none flex-col items-center justify-center gap-1 rounded-xl border px-1 py-2 text-xs font-semibold',
                    'transition-[background-color,border-color,transform,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                    active
                      ? 'border-brand-wash-border bg-brand-wash text-brand-wash-fg shadow-[var(--sheen-top)]'
                      : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                  )}
                >
                  <span className="text-lg leading-none" aria-hidden="true">
                    {meta.emoji}
                  </span>
                  <span className="leading-none">{t(meta.labelKey)}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Date Picker with Today / Tomorrow shortcuts */}
        <div>
          <FieldLabel htmlFor="create-meal-date">{t('create.date')}</FieldLabel>
          <div className="flex items-center gap-2">
            <div className="flex shrink-0 items-center gap-1.5">
              {[
                { label: t('create.today'), val: today },
                { label: t('create.tomorrow'), val: tomorrow },
              ].map((opt) => {
                const active = date === opt.val;
                return (
                  <button
                    key={opt.val}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setDate(opt.val)}
                    className={cn(
                      'min-h-[var(--ctl-h-md)] cursor-pointer select-none rounded-lg border px-3 text-xs font-semibold',
                      'transition-[background-color,border-color,transform,color] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                      active
                        ? 'border-transparent bg-action text-action-fg'
                        : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong',
                    )}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <Input
              id="create-meal-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="min-w-0 flex-1 font-mono tabular-nums"
              required
            />
          </div>
        </div>

        {/* Dining Time & Deadline */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <FieldLabel htmlFor="create-meal-dining">
              {t('create.diningTime')}
            </FieldLabel>
            <Input
              id="create-meal-dining"
              type="time"
              value={diningTime}
              onChange={(e) => setDiningTime(e.target.value)}
              className="font-mono tabular-nums"
              required
            />
          </div>
          <div>
            <FieldLabel htmlFor="create-meal-deadline">
              {t('create.deadline')}
            </FieldLabel>
            <Input
              id="create-meal-deadline"
              type="time"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className="font-mono tabular-nums"
              required
            />
          </div>
        </div>

        {/* Optional Title */}
        <div>
          <FieldLabel
            htmlFor="create-meal-title"
            hint={locale === 'en' ? 'Optional' : '选填'}
          >
            {locale === 'en' ? 'Meal title' : '饭局名称'}
          </FieldLabel>
          <Input
            id="create-meal-title"
            type="text"
            maxLength={30}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (isEnterSubmit(e)) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={
              locale === 'en'
                ? `Default: ${t(MEAL_TYPE_MAP[mealType].labelKey)}`
                : `留空默认显示「${t(MEAL_TYPE_MAP[mealType].labelKey)}」`
            }
          />
        </div>
      </form>
    </DialogSheet>
  );
}
