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
import {
  DrinkSection,
  MealTitle,
  type Drink,
  type DrinkDraft,
} from '@/kit/meal';
import { persistDrinkDraftAsOrder } from '@/components/meals/MealDrinksAdapter';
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
  const [stagedDrinks, setStagedDrinks] = useState<Drink[]>([]);
  const [savedDrinkMap, setSavedDrinkMap] = useState<Record<string, string>>({});
  const [drinkDraft, setDrinkDraft] = useState<DrinkDraft | null>(null);
  const [drinkError, setDrinkError] = useState<string | undefined>(undefined);
  const [drinkFeedback, setDrinkFeedback] = useState<string | undefined>(undefined);
  const [savingDrinksOnly, setSavingDrinksOnly] = useState(false);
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
    setStagedDrinks([]);
    setSavedDrinkMap({});
    setDrinkDraft(null);
    setDrinkError(undefined);
    setDrinkFeedback(undefined);
    setSavingDrinksOnly(false);
    setSubmitting(false);
  }, [open, defaultDate, today]);

  const handleSelectMealType = (nextType: MealType) => {
    setMealType(nextType);
    const meta = MEAL_TYPE_MAP[nextType];
    setDiningTime(meta.defaultDining);
    setDeadline(meta.defaultDeadline);
  };

  const handleSaveDrinkDraft = (draft: DrinkDraft) => {
    setDrinkError(undefined);
    if (draft.id) {
      if (savedDrinkMap[draft.id]) return;
      setStagedDrinks((prev) =>
        prev.map((d) => (d.id === draft.id ? { ...draft, id: draft.id } : d)),
      );
      setDrinkFeedback(
        locale === 'en' ? `Updated ${draft.name}` : `已更新「${draft.name}」`,
      );
    } else {
      const id = `draft-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setStagedDrinks((prev) => [...prev, { ...draft, id }]);
      setDrinkFeedback(
        locale === 'en' ? `Added ${draft.name}` : `已添加「${draft.name}」`,
      );
    }
    setDrinkDraft(null);
  };

  const handleDeleteStagedDrink = (id: string) => {
    if (savedDrinkMap[id]) return;
    setStagedDrinks((prev) => prev.filter((d) => d.id !== id));
    setDrinkFeedback(locale === 'en' ? 'Removed' : '已移除饮品');
  };

  const pendingStagedDrinks = stagedDrinks.filter((d) => !savedDrinkMap[d.id]);
  const savedDrinkCount = stagedDrinks.length - pendingStagedDrinks.length;

  const handleSaveDrinksOnly = async () => {
    if (savingDrinksOnly || submitting || pendingStagedDrinks.length === 0) return;
    setSavingDrinksOnly(true);
    setDrinkError(undefined);
    const localSaved: Record<string, string> = { ...savedDrinkMap };
    let failedCount = 0;
    let lastErrMsg = '';
    try {
      let catalog = (await api.drinks.list()).drinks;
      for (const d of stagedDrinks) {
        if (localSaved[d.id]) continue;
        try {
          const res = await persistDrinkDraftAsOrder(d, {
            mealId: null,
            date: date || today,
            existingCatalog: catalog,
          });
          catalog = res.catalog;
          localSaved[d.id] = res.order.id;
          setSavedDrinkMap({ ...localSaved });
        } catch (err) {
          failedCount += 1;
          lastErrMsg = err instanceof Error ? err.message : t('err.network');
        }
      }
      if (failedCount === 0) {
        toast.success(
          locale === 'en'
            ? `Saved ${stagedDrinks.length} drink(s)`
            : `已单独记下 ${stagedDrinks.length} 杯饮品`,
        );
        onClose();
      } else {
        const doneNow = Object.keys(localSaved).length;
        const msg =
          locale === 'en'
            ? doneNow > 0
              ? `${doneNow} saved, ${failedCount} failed. Retry will only resend failed drinks.`
              : `${failedCount} drink(s) failed: ${lastErrMsg}`
            : doneNow > 0
              ? `已保存 ${doneNow} 杯，${failedCount} 杯失败，重试将仅补传未保存的饮品`
              : `${failedCount} 杯保存失败：${lastErrMsg}`;
        setDrinkError(msg);
        toast.error(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : t('err.network');
      setDrinkError(msg);
      toast.error(msg);
    } finally {
      setSavingDrinksOnly(false);
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (submitting || savingDrinksOnly) return;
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
      const unsaved = stagedDrinks.filter((d) => !savedDrinkMap[d.id]);
      if (unsaved.length > 0) {
        let failed = 0;
        try {
          let catalog = (await api.drinks.list()).drinks;
          for (const d of unsaved) {
            try {
              const created = await persistDrinkDraftAsOrder(d, {
                mealId: res.id,
                date,
                existingCatalog: catalog,
              });
              catalog = created.catalog;
            } catch {
              failed += 1;
            }
          }
        } catch {
          failed = unsaved.length;
        }
        if (failed > 0) {
          toast.error(
            locale === 'en'
              ? 'Meal created, but some drinks failed to save'
              : '饭局已创建，部分饮品保存失败，可在详情页补记',
          );
        }
      }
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
      dismissible={!submitting && !savingDrinksOnly}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={onClose}
            disabled={submitting || savingDrinksOnly}
            className="flex-1"
          >
            {t('common.cancel')}
          </Button>
          {pendingStagedDrinks.length > 0 && (
            <Button
              variant="secondary"
              loading={savingDrinksOnly}
              disabled={submitting}
              data-save-drinks-only="true"
              onClick={() => void handleSaveDrinksOnly()}
              className="flex-1"
            >
              {savedDrinkCount > 0
                ? locale === 'en'
                  ? `Retry failed (${pendingStagedDrinks.length})`
                  : `重试未保存 (${pendingStagedDrinks.length})`
                : locale === 'en'
                  ? 'Drinks only'
                  : '仅记饮品'}
            </Button>
          )}
          <Button
            variant="primary"
            loading={submitting}
            disabled={savingDrinksOnly}
            onClick={() => void handleSubmit()}
            className="flex-[1.5]"
          >
            {t('create.submit')}
          </Button>
        </div>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex items-baseline justify-between gap-2 pb-1">
          <MealTitle mealType={mealType} size="inline" />
        </div>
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

        {/* Independent Drinks Module (attach to meal or save drinks standalone) */}
        <div className="border-t border-hairline pt-4">
          <DrinkSection
            drinks={stagedDrinks.map((d) => {
              const saved = Boolean(savedDrinkMap[d.id]);
              return {
                ...d,
                note: saved
                  ? `${d.note ? `${d.note} · ` : ''}${locale === 'en' ? 'Saved' : '已保存'}`
                  : d.note,
                canEdit: !saved,
                canDelete: !saved,
              };
            })}
            draft={drinkDraft}
            onDraftChange={setDrinkDraft}
            onSave={handleSaveDrinkDraft}
            onDelete={handleDeleteStagedDrink}
            saving={savingDrinksOnly || submitting}
            error={drinkError}
            onRetry={
              drinkError && pendingStagedDrinks.length > 0
                ? () => void handleSaveDrinksOnly()
                : undefined
            }
            feedback={drinkFeedback}
          />
        </div>
      </form>
    </DialogSheet>
  );
}
