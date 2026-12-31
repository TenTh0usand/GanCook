export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'late';
export type MealStatus = 'ordering' | 'cooking' | 'done' | 'cancelled';
export type MealKind = 'home' | 'out';
export type OutCategory = 'meal' | 'drink' | 'dessert' | 'snack';
export type RoleKind = 'prep' | 'cook' | 'order' | 'clean';
export type DutyKind = 'prep' | 'cook' | 'clean';
export type PrepSource = 'bought' | 'fridge' | 'other';
export type MenuStage = 'formal' | 'prep';
export type PrepKind = 'wishlist' | 'learning' | 'learned';
export type JournalSection = 'shijing' | 'shouza';
export type JournalNoteType = 'daily' | 'recipe' | 'practice' | 'tip';
export type JournalNoteGroup = JournalNoteType | 'unclassified';
export type JournalNoteQuick = 'all' | 'daily' | 'insights';
export type DrinkOrderStatus = 'ordered' | 'making' | 'done' | 'cancelled';
export type ReviewMode = 'simple' | 'sci';
export type FlavorDimKey =
  | 'taste'
  | 'texture'
  | 'look'
  | 'portion'
  | 'value'
  | 'experience';

export type ColorSchemePref = 'system' | 'light' | 'dark';
export type AccentTheme = 'amber' | 'green' | 'sky';
export type Locale = 'zh' | 'en';

export interface UserSummary {
  id: string;
  name: string;
  avatarPath: string | null;
  isAdmin: boolean;
}

export interface HealthResponse {
  ok: boolean;
  version: string;
  engine: string;
  dbOk: boolean;
  uptimeSec: number;
}

export interface BootstrapData {
  version: string;
  setupNeeded: boolean;
  familyName: string;
  registrationOpen: boolean;
  hasJoinCode: boolean;
  timezone: string;
  today: string;
  user: UserSummary | null;
  members: UserSummary[];
  upcomingCount: number;
  todayPrepCount: number;
}

export interface MealListItem {
  id: string;
  title: string | null;
  mealType: MealType;
  date: string;
  diningTime: number;
  orderDeadline: number;
  status: MealStatus;
  kind: MealKind;
  isAuto: boolean;
  cooks: UserSummary[];
  orderCount: number;
  dishNames: string[];
  avgScoreX10: number | null;
  reviewCount: number;
  photoCount: number;
  coverThumbPath: string | null;
  outCategory: OutCategory | null;
  venueName: string | null;
  totalCents: number | null;
  headcount: number | null;
  paidCents: number | null;
  companions: UserSummary[];
}

export interface MealsListResponse {
  today: string;
  meals: MealListItem[];
}

export interface MealOrderItem {
  dishId: string;
  dishName: string;
  dishImagePath: string | null;
  dishCategory: string | null;
  users: UserSummary[];
  orderedByMe: boolean;
}

export interface MealPhotoItem {
  id: string;
  userId: string | null;
  userName: string | null;
  userAvatarPath: string | null;
  source: 'meal' | 'review';
  path: string;
  thumbPath: string;
  kind?: 'image' | 'live_photo';
  mediaAssetId?: string | null;
  liveVideoPath?: string | null;
  liveVideoMime?: string | null;
  liveDurationMs?: number | null;
  width: number | null;
  height: number | null;
  createdAt: number;
  votes: number;
  voters: UserSummary[];
  votedByMe: boolean;
  canDelete: boolean;
}

export interface ReviewItem {
  id: string;
  userId: string;
  userName: string;
  userAvatarPath: string | null;
  rating: number;
  scoreX10: number;
  mode: ReviewMode;
  dims: Partial<Record<FlavorDimKey, number>> | null;
  comment: string | null;
  createdAt: number;
}

export interface MealDetail {
  meal: MealListItem & { createdBy: string | null; createdAt: number };
  canManage: boolean;
  canDelete: boolean;
  canOrder: boolean;
  orders: MealOrderItem[];
  myOrderDishIds: string[];
  roles: {
    prep: UserSummary[];
    cook: UserSummary[];
    clean: UserSummary[];
  };
  myRoles: {
    prep: boolean;
    cook: boolean;
    clean: boolean;
  };
  photos: MealPhotoItem[];
  coverPhotoId: string | null;
  myVotePhotoId: string | null;
  reviews: ReviewItem[];
  myReview: ReviewItem | null;
  avgDims: Partial<Record<FlavorDimKey, number>> | null;
  venues: string[];
}

export interface CategoryItem {
  id: string;
  name: string;
  parentId: string | null;
  badge: string | null;
  sort: number;
  dishCount?: number;
}

export interface DishCookLogItem {
  id: string;
  dishId?: string;
  userId: string | null;
  userName: string | null;
  date: string;
  createdAt: number;
}

export interface DishPhotoItem {
  id: string;
  dishId: string;
  imagePath: string;
  thumbPath: string | null;
  kind?: 'image' | 'live_photo';
  mediaAssetId: string | null;
  liveVideoPath: string | null;
  liveVideoMime: string | null;
  liveDurationMs?: number | null;
  isCover: boolean;
  sort: number;
  createdBy: string | null;
  createdAt: number;
  canDelete: boolean;
}

export interface DishItem {
  id: string;
  name: string;
  description: string | null;
  imagePath: string | null;
  photos: DishPhotoItem[];
  tags: string[];
  status: 'active' | 'archived';
  category: string | null;
  subcategory: string | null;
  pinned: boolean;
  menuStage: MenuStage;
  prepKind: PrepKind | null;
  recipeMd: string | null;
  sourceUrl: string | null;
  promotedBy: string | null;
  promotedAt: number | null;
  createdBy: string | null;
  createdAt: number;
  cookTotal: number;
  cookRecent90: number;
  cookMealCount?: number;
  cookLogCount?: number;
  lastCookedDate?: string | null;
  isNew: boolean;
  canEdit: boolean;
  recentLogs: DishCookLogItem[];
}

export interface MediaAsset {
  id: string;
  kind: 'image' | 'live_photo';
  imagePath: string;
  thumbPath: string;
  liveVideoPath: string | null;
  liveVideoMime: string | null;
  liveDurationMs: number | null;
  width: number | null;
  height: number | null;
  sizeBytes: number | null;
  uploadedBy: string | null;
  createdAt: number;
  canDelete: boolean;
}

export interface DrinkCategoryItem {
  id: string;
  name: string;
  parentId: string | null;
  badge: string | null;
  sort: number;
  createdAt: number;
  drinkCount: number;
}

export interface DrinkItem {
  id: string;
  name: string;
  description: string | null;
  recipeMd: string | null;
  imagePath: string | null;
  tags: string[];
  category: string | null;
  subcategory: string | null;
  tempOptions: string[];
  sugarOptions: string[];
  defaultTemp: string | null;
  defaultSugar: string | null;
  status: 'active' | 'archived';
  pinned: boolean;
  createdBy: string | null;
  createdAt: number;
  updatedAt: number;
  orderTotal: number;
  orderRecent90: number;
  isNew: boolean;
  canEdit: boolean;
}

export interface DrinkOrderItem {
  id: string;
  drinkId: string;
  drinkName: string;
  drinkImagePath: string | null;
  userId: string;
  userName: string;
  userAvatarPath: string | null;
  makerId: string | null;
  makerName: string | null;
  mealId: string | null;
  date: string;
  temp: string | null;
  sugar: string | null;
  note: string | null;
  status: DrinkOrderStatus;
  createdAt: number;
  canEdit: boolean;
  canDelete: boolean;
}

export interface DrinksListResponse {
  today: string;
  categories: DrinkCategoryItem[];
  drinks: DrinkItem[];
  recentOrders: DrinkOrderItem[];
}

export interface DrinkOrdersResponse {
  today: string;
  orders: DrinkOrderItem[];
}

export interface JournalMediaItem {
  id: string;
  mediaId: string;
  caption: string | null;
  sort: number;
  media: MediaAsset;
}

export interface JournalDishRef {
  id: string;
  name: string;
  imagePath: string | null;
  menuStage: MenuStage;
}

export interface JournalSummary {
  id: string;
  section: JournalSection;
  noteType?: JournalNoteType | null;
  title: string;
  subtitle: string | null;
  excerpt: string;
  visitedAt: string;
  venueId: string | null;
  venueName: string | null;
  city: string | null;
  district: string | null;
  cuisineCategory: string | null;
  tags: string[];
  scoreX10: number | null;
  costCents: number | null;
  headcount: number | null;
  mealId: string | null;
  coverMedia: MediaAsset | null;
  mediaCount: number;
  hasLivePhoto: boolean;
  dishes: JournalDishRef[];
  pinned: boolean;
  status: 'published' | 'draft';
  author: UserSummary | null;
  createdAt: number;
  updatedAt: number;
  canEdit: boolean;
  canDelete: boolean;
}

export interface JournalDetail extends JournalSummary {
  bodyMd: string;
}

export interface SameVenueHistoryItem {
  id: string;
  section: JournalSection;
  title: string;
  visitedAt: string;
  scoreX10: number | null;
  costCents: number | null;
  coverThumbPath: string | null;
}

export interface FacetCount {
  name: string;
  count: number;
}

export interface VenueFacet {
  name: string;
  visitCount: number;
}

export interface YearFacet {
  year: string;
  count: number;
}

export interface DishFacet {
  id: string;
  name: string;
  count: number;
}

export interface NoteTypeCounts {
  daily: number;
  recipe: number;
  practice: number;
  tip: number;
  unclassified: number;
}

export interface JournalFacets {
  cities: FacetCount[];
  categories: FacetCount[];
  venues: VenueFacet[];
  years: YearFacet[];
  tags?: FacetCount[];
  dishes?: DishFacet[];
  noteTypeCounts?: NoteTypeCounts;
}

export interface ListJournalsResponse {
  total: number;
  journals: JournalSummary[];
  facets: JournalFacets;
}

export interface JournalDetailResponse {
  journal: JournalDetail;
  media: JournalMediaItem[];
  dishes: JournalDishRef[];
  sameVenueHistory: SameVenueHistoryItem[];
}

export interface PosterItem {
  id: string;
  dishId: string;
  dishName: string;
  title: string | null;
  posterPath: string | null;
  dishImagePath: string | null;
  cookCount: number;
  isAuto: boolean;
}

export interface MenuData {
  categories: CategoryItem[];
  dishes: DishItem[];
  posters: PosterItem[];
  topDishes: DishItem[];
  everydayFallbackAll: boolean;
}

export interface PrepItemEntry {
  id?: string;
  name: string;
  source: PrepSource;
  qty: string | null;
  priceCents: number | null;
  sort?: number;
}

export interface PrepLogItem {
  id: string;
  userId: string | null;
  user: UserSummary | null;
  date: string;
  slot: MealType;
  mealId: string | null;
  note: string | null;
  imagePath: string | null;
  createdAt: number;
  canEdit: boolean;
  items: PrepItemEntry[];
}

export interface PrepData {
  date: string;
  today: string;
  daySpentCents: number;
  weekSpentCents: number;
  prepMembers: UserSummary[];
  logs: PrepLogItem[];
  suggestions: string[];
}

export interface DutySlotState {
  prep: boolean;
  cook: boolean;
  order?: boolean;
  clean: boolean;
}

export interface DutiesData {
  today: string;
  yesterday: string;
  todaySlots: Record<MealType, DutySlotState>;
  yesterdaySlots: Record<MealType, DutySlotState>;
  counts: {
    prep: number;
    cook: number;
    order: number;
    clean: number;
  };
}

export interface StatsDayEntry {
  prep: number;
  prepRaw: number;
  cook: number;
  order: number;
  clean: number;
  cleanRaw: number;
}

export interface MemberStatsItem {
  user: UserSummary;
  streak: number;
  totals: {
    prep: number;
    cook: number;
    order: number;
    clean: number;
    all: number;
  };
  days: Record<string, StatsDayEntry>;
}

export interface StatsData {
  today: string;
  weeks: number;
  members: MemberStatsItem[];
}

export interface AdminSettings {
  familyName: string;
  registrationOpen: boolean;
  joinCode: string;
  timezone: string;
}

export interface MealScheduleItem {
  id: string;
  name: string;
  mealType: MealType;
  enabled: boolean;
  diningTime: string;
  createLeadHours: number;
  deadlineLeadMinutes: number;
  deadlineTime: string | null;
  weekdays: number[];
}

export interface MenuFeatureItem {
  id: string;
  dishId: string;
  dishName?: string;
  dishImagePath?: string | null;
  title: string | null;
  posterPath: string | null;
  startDate: string | null;
  endDate: string | null;
  sort: number;
}

export interface StorageS3Config {
  provider: 'r2' | 's3';
  accountId: string;
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey?: string;
  hasSecret?: boolean;
  secretTail?: string | null;
  publicBase: string;
  prefix: string;
}

export interface StorageSettingsData {
  driver: 'local' | 's3';
  s3: StorageS3Config;
}

export type TokenPreset = 'readonly' | 'recorder' | 'manager' | 'custom';

export interface ScopedApiTokenItem {
  id: string;
  name: string;
  prefix: string;
  preset: TokenPreset;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
  expiresAt: number | null;
  userId?: string;
  userName?: string | null;
}

export interface AgentAuditLogItem {
  id: string;
  tokenId: string | null;
  tokenName: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  summary: string;
  status: string;
  createdAt: number;
}

export interface MyTokensResponse {
  tokens: ScopedApiTokenItem[];
  auditLogs: AgentAuditLogItem[];
  presets?: Array<{ id: TokenPreset; scopes: string[] }>;
}

/** @deprecated Prefer ScopedApiTokenItem */
export type ApiTokenItem = ScopedApiTokenItem;

export interface AdminOverviewData {
  settings: AdminSettings;
  schedules: MealScheduleItem[];
  categories: CategoryItem[];
  features: MenuFeatureItem[];
  members: UserSummary[];
  storage: StorageSettingsData;
  apiTokens: ScopedApiTokenItem[];
  version: string;
}

export interface ScheduleRunResult {
  created: number;
  started: number;
  finished: number;
  purged: number;
}

export interface StorageTestResult {
  ok: boolean;
  step?: string;
  message?: string;
  latencyMs?: number;
}

export interface BackupImportResult {
  ok: boolean;
  summary?: {
    kind?: 'full' | 'dishes';
    records?: number;
    files?: number;
    added?: number;
    skipped?: number;
  };
}

// ── Fridge / Cold Storage Inventory ──

export type FridgeZone = 'freezer' | 'chilled' | 'crisper' | 'door' | 'pantry';

export type FridgeCategory =
  | 'vegetable'
  | 'meat'
  | 'seafood'
  | 'fruit'
  | 'dairy_egg'
  | 'drink'
  | 'condiment'
  | 'cooked'
  | 'other';

export type FridgeStatus = 'in_stock' | 'consumed' | 'discarded';

export type FridgeSource = 'prep_list' | 'manual' | 'agent_crop' | 'photo';

export type FridgeExpiryState = 'expired' | 'soon' | 'fresh' | 'none';

export type FridgeThemeMode = 'fridge' | 'cold_storage';

export type FridgeViewMode = 'cabinet' | 'list';

export type FridgeAssetMode = 'photo_first' | 'sticker_only';

export interface FridgeItem {
  id: string;
  familyId: string;
  name: string;
  category: FridgeCategory;
  zone: FridgeZone;
  quantity: string;
  status: FridgeStatus;
  imagePath: string | null;
  thumbPath: string | null;
  mediaAssetId: string | null;
  stickerKey: string | null;
  source: FridgeSource;
  sourcePrepDate: string | null;
  sourceBatchId: string | null;
  boughtAt: string;
  expiresAt: string | null;
  note: string | null;
  addedBy: string;
  addedByName?: string | null;
  consumedAt: number | null;
  createdAt: number;
  updatedAt: number;
  daysRemaining: number | null;
  expiryState: FridgeExpiryState;
  canDelete?: boolean;
}

export interface FridgeSummary {
  totalInStock: number;
  expiringSoonCount: number;
  expiredCount: number;
  consumedTodayCount: number;
  byZone: Record<FridgeZone, number>;
}

export interface FridgeListResponse {
  items: FridgeItem[];
  summary: FridgeSummary;
}

export interface CreateFridgeItemInput {
  name: string;
  category?: FridgeCategory;
  zone?: FridgeZone;
  quantity?: string;
  status?: FridgeStatus;
  boughtAt?: string;
  expiresAt?: string | null;
  autoEstimateExpiry?: boolean;
  note?: string | null;
  source?: FridgeSource;
  sourcePrepDate?: string | null;
  sourceBatchId?: string | null;
  mediaAssetId?: string | null;
  stickerKey?: string | null;
  imageBase64?: string | null;
  image?: File | null;
}

export interface UpdateFridgeItemInput {
  name?: string;
  category?: FridgeCategory;
  zone?: FridgeZone;
  quantity?: string;
  boughtAt?: string;
  expiresAt?: string | null;
  clearExpiresAt?: boolean;
  extendDays?: number;
  note?: string | null;
  status?: FridgeStatus;
  mediaAssetId?: string | null;
  stickerKey?: string | null;
  imageBase64?: string | null;
  image?: File | null;
  removeImage?: boolean;
}
