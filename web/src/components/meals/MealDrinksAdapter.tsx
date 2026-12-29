import React, { useCallback, useEffect, useState } from 'react';
import {
  DrinkSection,
  type Drink,
  type DrinkDraft,
  type DrinkKind,
} from '@/kit/meal';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import type { DrinkItem, DrinkOrderItem } from '@/lib/types';

export function categoryToDrinkKind(category?: string | null): DrinkKind {
  switch (category) {
    case 'coffee':
      return 'coffee';
    case 'milk_tea':
      return 'milkTea';
    case 'tea':
      return 'tea';
    case 'alcohol':
      return 'alcohol';
    default:
      return 'special';
  }
}

export function drinkKindToCategory(kind: DrinkKind): string {
  switch (kind) {
    case 'coffee':
      return 'coffee';
    case 'milkTea':
      return 'milk_tea';
    case 'tea':
      return 'tea';
    case 'alcohol':
      return 'alcohol';
    case 'special':
    default:
      return 'juice';
  }
}

export function backendTempToKit(
  temp?: string | null,
): DrinkDraft['temperature'] {
  switch (temp?.toLowerCase()) {
    case 'ice':
    case 'iced':
    case '冰':
    case '少冰':
      return 'iced';
    case 'room':
    case '常温':
      return 'room';
    case 'hot':
    case '热':
      return 'hot';
    default:
      return 'unspecified';
  }
}

export function kitTempToBackend(
  temp: DrinkDraft['temperature'],
): string | undefined {
  switch (temp) {
    case 'iced':
      return 'ice';
    case 'room':
      return 'room';
    case 'hot':
      return 'hot';
    default:
      return undefined;
  }
}

export function isDefaultMealTitle(
  title: string | null | undefined,
): boolean {
  const trimmed = title?.trim();
  if (!trimmed) return true;
  return /^(每日)?(早安|早餐|午餐|晚餐|加餐|夜宵|breakfast|lunch|dinner|snack|late(\s+night)?)$/i.test(
    trimmed,
  );
}

/**
 * Find or create a catalog drink entry matching BOTH normalized name and category,
 * preventing cross-category collisions when the same name exists under two kinds.
 */
export async function resolveOrCreateCatalogDrink(
  draft: DrinkDraft,
  existingCatalog?: DrinkItem[],
): Promise<{ drink: DrinkItem; catalog: DrinkItem[] }> {
  const cleanName = draft.name.trim();
  const category = drinkKindToCategory(draft.kind);
  const temp = kitTempToBackend(draft.temperature);

  const catalog = existingCatalog ? [...existingCatalog] : (await api.drinks.list()).drinks;
  let matched = catalog.find(
    (d) =>
      d.name.trim().toLowerCase() === cleanName.toLowerCase() &&
      (d.category ?? 'other') === category,
  );
  if (!matched) {
    const created = await api.drinks.create({
      name: cleanName,
      category,
      defaultTemp: temp ?? 'ice',
    });
    matched = created.drink;
    catalog.push(matched);
  }
  return { drink: matched, catalog };
}

/**
 * Find or create a catalog drink entry matching the draft name & kind,
 * then create a drink order linked to `mealId` (or standalone when null).
 */
export async function persistDrinkDraftAsOrder(
  draft: DrinkDraft,
  opts: { mealId?: string | null; date: string; existingCatalog?: DrinkItem[] },
): Promise<{ order: DrinkOrderItem; catalog: DrinkItem[] }> {
  const temp = kitTempToBackend(draft.temperature);
  const { drink, catalog } = await resolveOrCreateCatalogDrink(
    draft,
    opts.existingCatalog,
  );

  const orderRes = await api.drinkOrders.create({
    drinkId: drink.id,
    mealId: opts.mealId ?? null,
    date: opts.date,
    temp,
    note: draft.note.trim() || undefined,
  });
  return { order: orderRes.order, catalog };
}

export interface MealDrinksAdapterProps {
  mealId?: string | null;
  date: string;
  readOnly?: boolean;
}

export function MealDrinksAdapter({
  mealId,
  date,
  readOnly = false,
}: MealDrinksAdapterProps) {
  const { locale, t } = useI18n();
  const [catalog, setCatalog] = useState<DrinkItem[]>([]);
  const [orders, setOrders] = useState<DrinkOrderItem[]>([]);
  const [draft, setDraft] = useState<DrinkDraft | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [feedback, setFeedback] = useState<string | undefined>(undefined);

  const loadData = useCallback(async () => {
    setError(undefined);
    try {
      const [catRes, ordRes] = await Promise.all([
        api.drinks.list(),
        api.drinkOrders.list(mealId ? { mealId } : { date }),
      ]);
      setCatalog(Array.isArray(catRes?.drinks) ? catRes.drinks : []);
      setOrders(Array.isArray(ordRes?.orders) ? ordRes.orders : []);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setCatalog([]);
        setOrders([]);
      } else {
        setError(err instanceof ApiError ? err.message : t('err.network'));
      }
    } finally {
      setLoading(false);
    }
  }, [date, mealId, t]);

  useEffect(() => {
    setLoading(true);
    void loadData();
  }, [loadData]);

  const catById = new Map(catalog.map((d) => [d.id, d.category]));
  const kitDrinks: Drink[] = orders.map((o) => ({
    id: o.id,
    kind: categoryToDrinkKind(catById.get(o.drinkId)),
    name: o.drinkName,
    temperature: backendTempToKit(o.temp),
    note: o.note ?? '',
    canEdit: o.canEdit,
    canDelete: o.canDelete,
  }));

  const handleSave = async (nextDraft: DrinkDraft) => {
    if (saving) return;
    setSaving(true);
    setError(undefined);
    setFeedback(undefined);
    try {
      if (nextDraft.id) {
        const existing = orders.find((o) => o.id === nextDraft.id);
        if (!existing || !existing.canEdit) {
          throw new Error(
            locale === 'en'
              ? 'You do not have permission to edit this drink order'
              : '只有下单人或管理员可以编辑这条饮品记录',
          );
        }
        const { drink, catalog: nextCatalog } = await resolveOrCreateCatalogDrink(
          nextDraft,
          catalog,
        );
        setCatalog(nextCatalog);
        const updatedRes = await api.drinkOrders.update(existing.id, {
          drinkId: drink.id,
          temp: kitTempToBackend(nextDraft.temperature) ?? '',
          note: nextDraft.note.trim(),
        });
        const updated = updatedRes.order;
        setOrders((prev) =>
          prev.map((o) => (o.id === existing.id ? updated : o)),
        );
        setFeedback(
          locale === 'en'
            ? `Updated ${updated.drinkName}`
            : `已更新「${updated.drinkName}」`,
        );
      } else {
        const { order: created, catalog: nextCatalog } =
          await persistDrinkDraftAsOrder(nextDraft, {
            mealId,
            date,
            existingCatalog: catalog,
          });
        setCatalog(nextCatalog);
        setOrders((prev) => [created, ...prev]);
        setFeedback(
          locale === 'en'
            ? `Added ${created.drinkName}`
            : `已记下「${created.drinkName}」`,
        );
      }
      setDraft(null);
      await loadData();
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : t('err.network'),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (orderId: string) => {
    if (saving) return;
    setSaving(true);
    setError(undefined);
    setFeedback(undefined);
    try {
      await api.drinkOrders.delete(orderId);
      setOrders((prev) => prev.filter((o) => o.id !== orderId));
      setFeedback(locale === 'en' ? 'Drink removed' : '已删除饮品');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div data-meal-drinks-section="true">
      <DrinkSection
        drinks={kitDrinks}
        draft={draft}
        onDraftChange={setDraft}
        onSave={(d) => void handleSave(d)}
        onDelete={(id) => void handleDelete(id)}
        loading={loading}
        saving={saving}
        readOnly={readOnly}
        error={error}
        feedback={feedback}
        onRetry={() => {
          setLoading(true);
          void loadData();
        }}
      />
    </div>
  );
}
