export type MealType = 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'late';
export type MealStatus = 'ordering' | 'cooking' | 'done' | 'cancelled';
export type MealKind = 'home' | 'out';
export type OutCategory = 'meal' | 'drink' | 'dessert' | 'snack';
export type RoleKind = 'prep' | 'cook' | 'order' | 'clean';
export type DutyKind = 'prep' | 'cook' | 'clean';
export type PrepSource = 'bought' | 'fridge' | 'other';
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

export interface DishItem {
  id: string;
  name: string;
  description: string | null;
  imagePath: string | null;
  tags: string[];
  status: 'active' | 'archived';
  category: string | null;
  subcategory: string | null;
  pinned: boolean;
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
