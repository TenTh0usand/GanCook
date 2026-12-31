export type FridgeZone = 'freezer' | 'chilled' | 'crisper' | 'door' | 'pantry'
export type FridgeCategory =
  'vegetable' | 'meat' | 'seafood' | 'fruit' | 'dairy_egg' | 'drink' | 'condiment' | 'cooked' | 'other'
export type FridgeAssetMode = 'photo_first' | 'sticker_only'
export type FridgeStatus = 'in_stock' | 'consumed' | 'discarded'
export type FridgeThemeMode = 'fridge' | 'cold_storage'
export type FridgeViewMode = 'cabinet' | 'list'

export interface FridgeItem {
  id: string
  name: string
  category: FridgeCategory
  zone: FridgeZone
  quantity: string
  status: FridgeStatus
  stickerKey?: string | null
  imagePath?: string
  thumbPath?: string
  mediaAssetId?: string
  source: 'prep_list' | 'manual' | 'agent_crop' | 'photo'
  sourcePrepDate?: string
  sourceBatchId?: string
  boughtAt: string
  expiresAt?: string
  note?: string
  daysRemaining?: number | null
  expiryState: 'fresh' | 'soon' | 'expired' | 'none'
  addedBy: string
  consumedAt?: string
  createdAt: string
  updatedAt: string
}

export interface FridgeSummary {
  totalInStock: number
  expiringSoonCount: number
  expiredCount: number
  consumedTodayCount: number
  byZone: Record<FridgeZone, number>
}

export interface Appearance {
  locale: 'zh' | 'en'
  theme: 'light' | 'dark'
  reducedMotion: boolean
  assetMode?: FridgeAssetMode
}

export type Change =
  | { type: 'consume' | 'discard' }
  | { type: 'undo'; receipt: string }
  | { type: 'freeze'; addDays: 30 }
  | { type: 'extend'; addDays: 3 }
  | { type: 'move'; zone: FridgeZone }
  | { type: 'edit'; name: string; quantity: string; note: string; expiresAt: string | null }

export interface Mutation {
  item: FridgeItem
  change: Change
  requestId: string
}

export type Receipt = { receipt: string }
export type Mutate = (request: Mutation) => Promise<Receipt>

export interface Purchase extends Pick<
  FridgeItem,
  | 'name'
  | 'category'
  | 'quantity'
  | 'zone'
  | 'stickerKey'
  | 'imagePath'
  | 'thumbPath'
  | 'mediaAssetId'
  | 'sourcePrepDate'
  | 'boughtAt'
  | 'expiresAt'
> {
  purchaseId: string
  stocked?: boolean
}

export type IntakeResult =
  { purchaseId: string; item: FridgeItem; alreadyStocked?: boolean } | { purchaseId: string; error: string }

export type Intake = (request: { batchId: string; purchases: Purchase[] }) => Promise<readonly IntakeResult[]>

export const prepLinks = [
  { id: 'prep', zh: '备菜清单', en: 'Prep list' },
  { id: 'fridge', zh: '我的冰箱', en: 'My fridge' },
] as const
export const prepRoutes = { prep: '/prep', fridge: '/prep/fridge' } as const

export const zones: Record<FridgeZone, [string, string]> = {
  freezer: ['冷冻室', 'Freezer'],
  chilled: ['冷藏室', 'Chilled'],
  crisper: ['蔬果抽屉', 'Crisper'],
  door: ['门搁架', 'Door'],
  pantry: ['干货区', 'Pantry'],
}
export const zoneKeys = Object.keys(zones) as FridgeZone[]

export function expiryLabel(item: FridgeItem, en: boolean) {
  const days = item.daysRemaining
  const labels = {
    fresh: en ? 'Fresh' : '新鲜',
    soon: en ? 'Use soon' : '临期',
    expired: en ? 'Expired' : '已过期',
    none: en ? 'Undated' : '未设日期',
  }
  const state = labels[item.expiryState]
  if (days == null || item.expiryState === 'none') return state
  if (days === 0) return en ? 'Expires today' : '今日到期'
  if (days < 0) return state + ' ' + Math.abs(days) + (en ? 'd' : ' 天')
  return state + (en ? ' · ' + days + 'd left' : ' · 还剩 ' + days + ' 天')
}
