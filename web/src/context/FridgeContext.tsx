import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useApp } from '@/context/AppContext';
import {
  FridgeGuideDrawer,
  FridgeImageContext,
  createFridgeSession,
  resolveSticker,
  type Appearance,
  type FridgeAssetMode,
  type FridgeCategory,
  type FridgeItem as KitFridgeItem,
  type FridgeSession,
  type FridgeSummary,
  type FridgeThemeMode,
  type FridgeViewMode,
  type FridgeZone,
  type ImageShape,
  type IntakeResult,
  type Mutation,
  type Purchase,
  type Receipt,
  type StickerKey,
} from '@/kit/fridge';
import { useKitLocale, useKitMotion } from '@/kit/shared';
import { api } from '@/lib/api';
import { shiftDateYMD, uploadUrl } from '@/lib/format';
import {
  getFridgeAssetMode,
  getFridgeThemeMode,
  getFridgeViewMode,
  getStockedPurchaseIds,
  markPurchasesStocked,
  queueFridgeDrop,
  setFridgeAssetMode,
  setFridgeThemeMode,
  setFridgeViewMode,
} from '@/lib/fridge-store';
import type {
  CreateFridgeItemInput,
  FridgeItem as ApiFridgeItem,
} from '@/lib/types';

const MAX_BATCH_CHUNK = 50;

const EMPTY_SUMMARY: FridgeSummary = {
  totalInStock: 0,
  expiringSoonCount: 0,
  expiredCount: 0,
  consumedTodayCount: 0,
  byZone: {
    freezer: 0,
    chilled: 0,
    crisper: 0,
    door: 0,
    pantry: 0,
  },
};

function secToIso(sec: number): string {
  const ms = sec > 1e12 ? sec : sec * 1000;
  return new Date(ms).toISOString();
}

export function toKitFridgeItem(item: ApiFridgeItem): KitFridgeItem {
  return {
    id: item.id,
    name: item.name,
    category: item.category,
    zone: item.zone,
    quantity: item.quantity || '1 份',
    status: item.status,
    stickerKey: item.stickerKey ?? null,
    imagePath: uploadUrl(item.imagePath) ?? undefined,
    thumbPath: uploadUrl(item.thumbPath) ?? undefined,
    mediaAssetId: item.mediaAssetId ?? undefined,
    source: item.source,
    sourcePrepDate: item.sourcePrepDate ?? undefined,
    sourceBatchId: item.sourceBatchId ?? undefined,
    boughtAt: item.boughtAt,
    expiresAt: item.expiresAt ?? undefined,
    note: item.note ?? undefined,
    daysRemaining: item.daysRemaining ?? null,
    expiryState: item.expiryState,
    addedBy: item.addedBy,
    consumedAt: item.consumedAt != null ? secToIso(item.consumedAt) : undefined,
    createdAt: secToIso(item.createdAt),
    updatedAt: secToIso(item.updatedAt),
  };
}

const STICKER_META: Record<
  StickerKey,
  { category: FridgeCategory; zone: FridgeZone }
> = {
  tomato: { category: 'vegetable', zone: 'crisper' },
  broccoli: { category: 'vegetable', zone: 'crisper' },
  lettuce: { category: 'vegetable', zone: 'crisper' },
  bok_choy: { category: 'vegetable', zone: 'crisper' },
  carrot: { category: 'vegetable', zone: 'crisper' },
  potato: { category: 'vegetable', zone: 'pantry' },
  eggplant: { category: 'vegetable', zone: 'crisper' },
  green_pepper: { category: 'vegetable', zone: 'crisper' },
  red_pepper: { category: 'vegetable', zone: 'crisper' },
  yellow_pepper: { category: 'vegetable', zone: 'crisper' },
  scallion: { category: 'vegetable', zone: 'crisper' },
  ginger: { category: 'vegetable', zone: 'pantry' },
  garlic: { category: 'vegetable', zone: 'pantry' },
  cucumber: { category: 'vegetable', zone: 'crisper' },
  corn: { category: 'vegetable', zone: 'crisper' },
  daikon: { category: 'vegetable', zone: 'crisper' },
  mushroom: { category: 'vegetable', zone: 'crisper' },
  egg: { category: 'dairy_egg', zone: 'door' },
  milk: { category: 'dairy_egg', zone: 'door' },
  cheese: { category: 'dairy_egg', zone: 'chilled' },
  pork: { category: 'meat', zone: 'chilled' },
  beef: { category: 'meat', zone: 'chilled' },
  chicken: { category: 'meat', zone: 'chilled' },
  fish: { category: 'seafood', zone: 'chilled' },
  shrimp: { category: 'seafood', zone: 'chilled' },
  salmon: { category: 'seafood', zone: 'chilled' },
  tofu: { category: 'other', zone: 'chilled' },
  apple: { category: 'fruit', zone: 'crisper' },
  lemon: { category: 'fruit', zone: 'door' },
  avocado: { category: 'fruit', zone: 'crisper' },
  strawberry: { category: 'fruit', zone: 'crisper' },
  grapes: { category: 'fruit', zone: 'crisper' },
  orange: { category: 'fruit', zone: 'crisper' },
  juice: { category: 'drink', zone: 'door' },
  tea: { category: 'drink', zone: 'door' },
  soy: { category: 'condiment', zone: 'door' },
  honey: { category: 'condiment', zone: 'pantry' },
  leftovers: { category: 'cooked', zone: 'chilled' },
  dumplings: { category: 'cooked', zone: 'freezer' },
  rice: { category: 'other', zone: 'pantry' },
};

export function defaultShelfLifeDays(
  category: FridgeCategory,
  zone: FridgeZone,
): number {
  if (zone === 'freezer') return 30;
  if (zone === 'pantry' || category === 'condiment') return 90;
  switch (category) {
    case 'vegetable':
      return 3;
    case 'meat':
    case 'seafood':
      return 2;
    case 'fruit':
      return 5;
    case 'dairy_egg':
      return 7;
    case 'cooked':
      return 2;
    case 'drink':
      return 14;
    default:
      return 7;
  }
}

export function classifyPurchase(
  name: string,
  boughtAt: string,
): {
  category: FridgeCategory;
  zone: FridgeZone;
  stickerKey: StickerKey;
  expiresAt: string;
} {
  const stickerKey = resolveSticker({ name, category: 'other' });
  const base = STICKER_META[stickerKey] ?? {
    category: 'other' as FridgeCategory,
    zone: 'chilled' as FridgeZone,
  };
  const isFrozenName = /冻|冰|速冻|雪糕|冰淇淋|frozen/i.test(name);
  const zone: FridgeZone = isFrozenName ? 'freezer' : base.zone;
  const days = defaultShelfLifeDays(base.category, zone);
  return {
    category: base.category,
    zone,
    stickerKey,
    expiresAt: shiftDateYMD(boughtAt, days),
  };
}

export interface FridgeContextValue {
  session: FridgeSession;
  items: KitFridgeItem[];
  recent: KitFridgeItem[];
  summary: FridgeSummary;
  loading: boolean;
  error: string | null;
  mode: FridgeThemeMode;
  setMode: (next: FridgeThemeMode) => void;
  view: FridgeViewMode;
  setView: (next: FridgeViewMode) => void;
  assetMode: FridgeAssetMode;
  setAssetMode: (next: FridgeAssetMode) => void;
  appearance: Appearance;
  stockedPurchaseIds: ReadonlySet<string>;
  guideOpen: boolean;
  openGuide: () => void;
  closeGuide: () => void;
  refresh: () => Promise<void>;
  mutate: (request: Mutation) => Promise<Receipt>;
  intake: (request: {
    batchId: string;
    purchases: Purchase[];
  }) => Promise<readonly IntakeResult[]>;
  addItem: (
    input: CreateFridgeItemInput,
    options?: { enqueueArrival?: boolean },
  ) => Promise<KitFridgeItem>;
}

const FridgeContext = createContext<FridgeContextValue | null>(null);

function FridgeProviderInner({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user, isDark } = useApp();
  const locale = useKitLocale();
  const reducedMotion = useKitMotion();

  const [session] = useState<FridgeSession>(() => createFridgeSession());
  const [items, setItems] = useState<KitFridgeItem[]>([]);
  const [summary, setSummary] = useState<FridgeSummary>(EMPTY_SUMMARY);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [mode, setModeState] = useState<FridgeThemeMode>(getFridgeThemeMode);
  const [view, setViewState] = useState<FridgeViewMode>(getFridgeViewMode);
  const [assetMode, setAssetModeState] =
    useState<FridgeAssetMode>(getFridgeAssetMode);
  const [guideOpen, setGuideOpen] = useState(false);
  const [stockedPurchaseIds, setStockedPurchaseIds] = useState<ReadonlySet<string>>(
    () => getStockedPurchaseIds(),
  );

  const itemsRef = useRef<KitFridgeItem[]>(items);
  itemsRef.current = items;
  const loadGenRef = useRef(0);
  const consumedPositionsRef = useRef(new Map<string, number>());
  const shapeByUrlRef = useRef(new Map<string, ImageShape>());

  const setMode = useCallback((next: FridgeThemeMode) => {
    setModeState(next);
    setFridgeThemeMode(next);
  }, []);

  const setView = useCallback((next: FridgeViewMode) => {
    setViewState(next);
    setFridgeViewMode(next);
  }, []);

  const setAssetMode = useCallback((next: FridgeAssetMode) => {
    setAssetModeState(next);
    setFridgeAssetMode(next);
  }, []);

  const openGuide = useCallback(() => setGuideOpen(true), []);
  const closeGuide = useCallback(() => setGuideOpen(false), []);

  const refresh = useCallback(async () => {
    if (!user) return;
    const gen = ++loadGenRef.current;
    try {
      const res = await api.fridge.list({ status: 'in_stock' });
      if (gen !== loadGenRef.current) return;
      setItems(res.items.map(toKitFridgeItem));
      setSummary(res.summary);
      setError(null);
    } catch (err) {
      if (gen !== loadGenRef.current) return;
      setError(err instanceof Error ? err.message : 'Failed to load fridge');
    } finally {
      if (gen === loadGenRef.current) {
        setLoading(false);
      }
    }
  }, [user]);

  useEffect(() => {
    if (!user) return;
    void refresh();
  }, [user, refresh]);

  const mutate = useCallback(
    async (request: Mutation): Promise<Receipt> => {
      const { item, change, requestId } = request;
      const snapshot = itemsRef.current;

      if (change.type !== 'undo') {
        const live = snapshot.find((x) => x.id === item.id);
        if (!live || live.updatedAt !== item.updatedAt) {
          throw new Error('ITEM_STALE');
        }
      }

      if (change.type === 'consume') {
        const idx = snapshot.findIndex((x) => x.id === item.id);
        if (idx >= 0) consumedPositionsRef.current.set(item.id, idx);
        const res = await api.fridge.update(item.id, { status: 'consumed' });
        setItems((prev) => prev.filter((x) => x.id !== item.id));
        setSummary(res.summary);
        return { receipt: requestId };
      }

      if (change.type === 'discard') {
        const res = await api.fridge.update(item.id, { status: 'discarded' });
        setItems((prev) => prev.filter((x) => x.id !== item.id));
        setSummary(res.summary);
        return { receipt: requestId };
      }

      if (change.type === 'undo') {
        const res = await api.fridge.update(item.id, { status: 'in_stock' });
        const restored = toKitFridgeItem(res.item);
        const savedPos = consumedPositionsRef.current.get(item.id);
        consumedPositionsRef.current.delete(item.id);
        setItems((prev) => {
          const filtered = prev.filter((x) => x.id !== restored.id);
          const pos =
            savedPos != null
              ? Math.max(0, Math.min(savedPos, filtered.length))
              : 0;
          filtered.splice(pos, 0, restored);
          return filtered;
        });
        setSummary(res.summary);
        return { receipt: requestId };
      }

      if (change.type === 'freeze') {
        const res = await api.fridge.update(item.id, {
          zone: 'freezer',
          extendDays: change.addDays,
        });
        const nextItem = toKitFridgeItem(res.item);
        setItems((prev) =>
          prev.map((x) => (x.id === nextItem.id ? nextItem : x)),
        );
        setSummary(res.summary);
        return { receipt: requestId };
      }

      if (change.type === 'extend') {
        const res = await api.fridge.update(item.id, {
          extendDays: change.addDays,
        });
        const nextItem = toKitFridgeItem(res.item);
        setItems((prev) =>
          prev.map((x) => (x.id === nextItem.id ? nextItem : x)),
        );
        setSummary(res.summary);
        return { receipt: requestId };
      }

      if (change.type === 'move') {
        const res = await api.fridge.update(item.id, { zone: change.zone });
        const nextItem = toKitFridgeItem(res.item);
        setItems((prev) =>
          prev.map((x) => (x.id === nextItem.id ? nextItem : x)),
        );
        setSummary(res.summary);
        return { receipt: requestId };
      }

      if (change.type === 'edit') {
        const res = await api.fridge.update(item.id, {
          name: change.name,
          quantity: change.quantity,
          note: change.note,
          ...(change.expiresAt === null
            ? { clearExpiresAt: true }
            : { expiresAt: change.expiresAt }),
        });
        const nextItem = toKitFridgeItem(res.item);
        setItems((prev) =>
          prev.map((x) => (x.id === nextItem.id ? nextItem : x)),
        );
        setSummary(res.summary);
        return { receipt: requestId };
      }

      throw new Error('UNSUPPORTED_CHANGE');
    },
    [],
  );

  const intake = useCallback(
    async ({
      batchId,
      purchases,
    }: {
      batchId: string;
      purchases: Purchase[];
    }): Promise<readonly IntakeResult[]> => {
      const results: IntakeResult[] = [];
      const succeededPurchaseIds: string[] = [];
      const newlyCreatedKit: KitFridgeItem[] = [];
      let latestSummary: FridgeSummary | null = null;

      // Strictly chunk into <=50 items per request to honor backend TOO_MANY_ITEMS guardrail
      for (let offset = 0; offset < purchases.length; offset += MAX_BATCH_CHUNK) {
        const chunk = purchases.slice(offset, offset + MAX_BATCH_CHUNK);
        const chunkIndex = Math.floor(offset / MAX_BATCH_CHUNK);
        const payloads: CreateFridgeItemInput[] = chunk.map((p) => ({
          name: p.name,
          category: p.category,
          zone: p.zone,
          quantity: p.quantity,
          boughtAt: p.boughtAt,
          expiresAt: p.expiresAt ?? undefined,
          source: 'prep_list',
          sourcePrepDate: p.sourcePrepDate ?? undefined,
          sourceBatchId: batchId,
          mediaAssetId: p.mediaAssetId ?? undefined,
          stickerKey: p.stickerKey ?? undefined,
        }));

        try {
          const res = await api.fridge.createBatch(payloads, {
            idempotencyKey: `fridge-intake:${batchId}:${chunkIndex}`,
          });
          latestSummary = res.summary;
          for (let i = 0; i < chunk.length; i++) {
            const p = chunk[i];
            const created = res.items[i];
            if (created) {
              const kitItem = toKitFridgeItem(created);
              results.push({ purchaseId: p.purchaseId, item: kitItem });
              succeededPurchaseIds.push(p.purchaseId);
              newlyCreatedKit.push(kitItem);
            } else {
              results.push({
                purchaseId: p.purchaseId,
                error: 'Missing created item in response',
              });
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Intake failed';
          for (const p of chunk) {
            results.push({ purchaseId: p.purchaseId, error: msg });
          }
        }
      }

      if (succeededPurchaseIds.length > 0) {
        setStockedPurchaseIds(markPurchasesStocked(succeededPurchaseIds));
        queueFridgeDrop(
          newlyCreatedKit.map((it) => ({
            id: it.id,
            name: it.name,
            category: it.category,
            zone: it.zone,
            quantity: it.quantity,
            stickerKey: it.stickerKey ?? null,
            imagePath: it.imagePath ?? null,
            thumbPath: it.thumbPath ?? null,
          })),
        );
        if (latestSummary) setSummary(latestSummary);
        await refresh();
      }

      return results;
    },
    [refresh],
  );

  const addItem = useCallback(
    async (
      input: CreateFridgeItemInput,
      options?: { enqueueArrival?: boolean },
    ): Promise<KitFridgeItem> => {
      const res = input.image
        ? await api.fridge.upload({ ...input, file: input.image })
        : await api.fridge.create(input);
      const created = toKitFridgeItem(res.item);
      setSummary(res.summary);
      await refresh();
      if (options?.enqueueArrival) {
        session.enqueue(created.sourceBatchId ?? created.id, [created]);
      }
      return created;
    },
    [refresh, session],
  );

  const recent = useMemo(() => {
    return [...items]
      .filter((i) => i.status === 'in_stock')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [items]);

  const appearance = useMemo<Appearance>(
    () => ({
      locale,
      theme: isDark ? 'dark' : 'light',
      reducedMotion,
      assetMode,
    }),
    [locale, isDark, reducedMotion, assetMode],
  );

  const classifyImageShape = useCallback(
    (url: string): ImageShape | undefined => shapeByUrlRef.current.get(url),
    [],
  );

  const value = useMemo<FridgeContextValue>(
    () => ({
      session,
      items,
      recent,
      summary,
      loading,
      error,
      mode,
      setMode,
      view,
      setView,
      assetMode,
      setAssetMode,
      appearance,
      stockedPurchaseIds,
      guideOpen,
      openGuide,
      closeGuide,
      refresh,
      mutate,
      intake,
      addItem,
    }),
    [
      session,
      items,
      recent,
      summary,
      loading,
      error,
      mode,
      setMode,
      view,
      setView,
      assetMode,
      setAssetMode,
      appearance,
      stockedPurchaseIds,
      guideOpen,
      openGuide,
      closeGuide,
      refresh,
      mutate,
      intake,
      addItem,
    ],
  );

  return (
    <FridgeContext.Provider value={value}>
      <FridgeImageContext.Provider value={classifyImageShape}>
        {children}
        <FridgeGuideDrawer
          {...appearance}
          open={guideOpen}
          onClose={closeGuide}
        />
      </FridgeImageContext.Provider>
    </FridgeContext.Provider>
  );
}

/**
 * Household-scoped Fridge Provider. Re-keys on user/family change so logout or household switch
 * cleanly destroys old FridgeSession instances and cancels stale state writes.
 */
export function FridgeProvider({ children }: { children: React.ReactNode }) {
  const { user, familyName } = useApp();
  const providerKey = user ? `${user.id}:${familyName}` : 'guest';
  return <FridgeProviderInner key={providerKey}>{children}</FridgeProviderInner>;
}

export function useFridge(): FridgeContextValue {
  const ctx = useContext(FridgeContext);
  if (!ctx) {
    throw new Error('useFridge must be used inside FridgeProvider');
  }
  return ctx;
}

export function useOptionalFridge(): FridgeContextValue | null {
  return useContext(FridgeContext);
}
