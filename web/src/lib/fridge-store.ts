import type {
  FridgeAssetMode,
  FridgeCategory,
  FridgeThemeMode,
  FridgeViewMode,
  FridgeZone,
} from './types';

const KEY_PENDING_DROPS = 'gancook.fridge.pendingDrops.v1';
const KEY_THEME_MODE = 'gancook.fridge.themeMode.v1';
const KEY_VIEW_MODE = 'gancook.fridge.viewMode.v1';
const KEY_ASSET_MODE = 'gancook.fridge.assetMode.v1';
const KEY_STOCKED_PURCHASES = 'gancook.fridge.stockedPurchases.v1';
const MAX_STOCKED_PURCHASES = 400;

/** Auto-expire abandoned drop animations after 10 minutes so stale items never replay unexpectedly. */
const PENDING_DROP_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_DROPS = 30;

export interface PendingFridgeDropItem {
  id?: string;
  name: string;
  category?: FridgeCategory;
  zone?: FridgeZone;
  quantity?: string;
  stickerKey?: string | null;
  imagePath?: string | null;
  thumbPath?: string | null;
  queuedAt?: number;
}

let memoryDrops: PendingFridgeDropItem[] = [];
let memoryThemeMode: FridgeThemeMode = 'fridge';
let memoryViewMode: FridgeViewMode = 'cabinet';
let memoryAssetMode: FridgeAssetMode = 'photo_first';

function getSessionStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return window.sessionStorage;
    }
  } catch {
    // Ignore storage access errors (private browsing / restricted context)
  }
  return null;
}

function getLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors
  }
  return null;
}

function dedupeKey(item: PendingFridgeDropItem): string {
  if (item.id && item.id.trim()) {
    return `id:${item.id.trim()}`;
  }
  return `name:${item.name.trim().toLowerCase()}|zone:${item.zone ?? 'chilled'}`;
}

function filterFresh(items: PendingFridgeDropItem[], now: number): PendingFridgeDropItem[] {
  return items.filter((it) => {
    if (!it || typeof it.name !== 'string' || !it.name.trim()) return false;
    if (typeof it.queuedAt === 'number' && now - it.queuedAt > PENDING_DROP_TTL_MS) {
      return false;
    }
    return true;
  });
}

function readRawDrops(): PendingFridgeDropItem[] {
  const now = Date.now();
  const ss = getSessionStorage();
  if (!ss) {
    memoryDrops = filterFresh(memoryDrops, now);
    return [...memoryDrops];
  }
  try {
    const raw = ss.getItem(KEY_PENDING_DROPS);
    if (!raw) {
      memoryDrops = [];
      return [];
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      ss.removeItem(KEY_PENDING_DROPS);
      memoryDrops = [];
      return [];
    }
    const fresh = filterFresh(parsed as PendingFridgeDropItem[], now);
    if (fresh.length !== parsed.length) {
      if (fresh.length === 0) {
        ss.removeItem(KEY_PENDING_DROPS);
      } else {
        ss.setItem(KEY_PENDING_DROPS, JSON.stringify(fresh));
      }
    }
    memoryDrops = fresh;
    return [...fresh];
  } catch {
    memoryDrops = [];
    return [];
  }
}

function writeRawDrops(items: PendingFridgeDropItem[]): void {
  memoryDrops = [...items];
  const ss = getSessionStorage();
  if (!ss) return;
  try {
    if (items.length === 0) {
      ss.removeItem(KEY_PENDING_DROPS);
    } else {
      ss.setItem(KEY_PENDING_DROPS, JSON.stringify(items));
    }
  } catch {
    // Fallback already stored in memoryDrops
  }
}

/**
 * Enqueue newly added fridge items (e.g. from Prep page) so the Home page can play
 * the "toss into fridge" animation once after navigation, without duplicate replay.
 */
export function queueFridgeDrop(
  input: PendingFridgeDropItem | PendingFridgeDropItem[],
): void {
  const incoming = Array.isArray(input) ? input : [input];
  if (incoming.length === 0) return;

  const now = Date.now();
  const current = readRawDrops();
  const seen = new Set(current.map(dedupeKey));
  const merged = [...current];

  for (const raw of incoming) {
    if (!raw || typeof raw.name !== 'string') continue;
    const trimmedName = raw.name.trim();
    if (!trimmedName) continue;
    const normalized: PendingFridgeDropItem = {
      ...raw,
      name: trimmedName,
      queuedAt: typeof raw.queuedAt === 'number' ? raw.queuedAt : now,
    };
    const key = dedupeKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(normalized);
  }

  writeRawDrops(merged.slice(-MAX_PENDING_DROPS));
}

/** Inspect pending fridge drop items without clearing the queue. */
export function peekPendingFridgeDrops(): PendingFridgeDropItem[] {
  return readRawDrops();
}

/** Atomically read and clear pending fridge drop items so the animation plays at most once. */
export function consumePendingFridgeDrops(): PendingFridgeDropItem[] {
  const items = readRawDrops();
  if (items.length > 0) {
    writeRawDrops([]);
  }
  return items;
}

/** Explicitly clear any pending fridge drop animation items. */
export function clearPendingFridgeDrops(): void {
  writeRawDrops([]);
}

export function getFridgeThemeMode(): FridgeThemeMode {
  const ls = getLocalStorage();
  if (!ls) return memoryThemeMode;
  try {
    const val = ls.getItem(KEY_THEME_MODE);
    if (val === 'fridge' || val === 'cold_storage') {
      memoryThemeMode = val;
      return val;
    }
  } catch {
    // Ignore
  }
  return memoryThemeMode;
}

export function setFridgeThemeMode(mode: FridgeThemeMode): void {
  const normalized: FridgeThemeMode = mode === 'cold_storage' ? 'cold_storage' : 'fridge';
  memoryThemeMode = normalized;
  const ls = getLocalStorage();
  if (!ls) return;
  try {
    ls.setItem(KEY_THEME_MODE, normalized);
  } catch {
    // Ignore
  }
}

export function getFridgeViewMode(): FridgeViewMode {
  const ls = getLocalStorage();
  if (!ls) return memoryViewMode;
  try {
    const val = ls.getItem(KEY_VIEW_MODE);
    if (val === 'cabinet' || val === 'list') {
      memoryViewMode = val;
      return val;
    }
  } catch {
    // Ignore
  }
  return memoryViewMode;
}

export function setFridgeViewMode(mode: FridgeViewMode): void {
  const normalized: FridgeViewMode = mode === 'list' ? 'list' : 'cabinet';
  memoryViewMode = normalized;
  const ls = getLocalStorage();
  if (!ls) return;
  try {
    ls.setItem(KEY_VIEW_MODE, normalized);
  } catch {
    // Ignore
  }
}

export function getFridgeAssetMode(): FridgeAssetMode {
  const ls = getLocalStorage();
  if (!ls) return memoryAssetMode;
  try {
    const val = ls.getItem(KEY_ASSET_MODE);
    if (val === 'photo_first' || val === 'sticker_only') {
      memoryAssetMode = val;
      return val;
    }
  } catch {
    // Ignore
  }
  return memoryAssetMode;
}

export function setFridgeAssetMode(mode: FridgeAssetMode): void {
  const normalized: FridgeAssetMode =
    mode === 'sticker_only' ? 'sticker_only' : 'photo_first';
  memoryAssetMode = normalized;
  const ls = getLocalStorage();
  if (!ls) return;
  try {
    ls.setItem(KEY_ASSET_MODE, normalized);
  } catch {
    // Ignore
  }
}

let memoryStockedPurchaseIds: string[] = [];

export function getStockedPurchaseIds(): Set<string> {
  const ls = getLocalStorage();
  if (!ls) return new Set(memoryStockedPurchaseIds);
  try {
    const raw = ls.getItem(KEY_STOCKED_PURCHASES);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const valid = parsed.filter((x): x is string => typeof x === 'string' && x.length > 0);
    memoryStockedPurchaseIds = valid;
    return new Set(valid);
  } catch {
    return new Set(memoryStockedPurchaseIds);
  }
}

export function markPurchasesStocked(ids: readonly string[]): Set<string> {
  const current = [...getStockedPurchaseIds()];
  const seen = new Set(current);
  for (const id of ids) {
    if (id && !seen.has(id)) {
      seen.add(id);
      current.push(id);
    }
  }
  const trimmed = current.slice(-MAX_STOCKED_PURCHASES);
  memoryStockedPurchaseIds = trimmed;
  const ls = getLocalStorage();
  if (ls) {
    try {
      ls.setItem(KEY_STOCKED_PURCHASES, JSON.stringify(trimmed));
    } catch {
      // Ignore
    }
  }
  return new Set(trimmed);
}
