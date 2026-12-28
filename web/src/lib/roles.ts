import type {
  DutyKind,
  FlavorDimKey,
  MealType,
  OutCategory,
  PrepSource,
  RoleKind,
} from './types';

export interface MealTypeMeta {
  key: MealType;
  emoji: string;
  labelKey: string;
  defaultDining: string;
  defaultDeadline: string;
}

export const MEAL_TYPES: readonly MealTypeMeta[] = [
  { key: 'breakfast', emoji: '🌅', labelKey: 'meal.breakfast', defaultDining: '07:30', defaultDeadline: '10:30' },
  { key: 'lunch', emoji: '🍱', labelKey: 'meal.lunch', defaultDining: '12:00', defaultDeadline: '14:30' },
  { key: 'snack', emoji: '🧁', labelKey: 'meal.snack', defaultDining: '15:30', defaultDeadline: '17:30' },
  { key: 'dinner', emoji: '🍲', labelKey: 'meal.dinner', defaultDining: '18:30', defaultDeadline: '21:30' },
  { key: 'late', emoji: '🌙', labelKey: 'meal.late', defaultDining: '22:00', defaultDeadline: '01:30' },
] as const;

export const MEAL_TYPE_MAP: Record<MealType, MealTypeMeta> = {
  breakfast: MEAL_TYPES[0],
  lunch: MEAL_TYPES[1],
  snack: MEAL_TYPES[2],
  dinner: MEAL_TYPES[3],
  late: MEAL_TYPES[4],
};

export function guessMealType(hour: number, min = 0): MealType {
  const hm = hour * 60 + min;
  if (hm >= 120 && hm < 600) return 'breakfast';
  if (hm >= 600 && hm < 870) return 'lunch';
  if (hm >= 870 && hm < 1020) return 'snack';
  if (hm >= 1020 && hm < 1260) return 'dinner';
  return 'late';
}

export interface RoleMeta {
  key: RoleKind;
  labelKey: string;
  shortKey: string;
  rgbVar: string;
  bgClass: string;
  borderClass: string;
  fgClass: string;
  dotColor: string;
}

export const ROLE_KINDS: readonly RoleKind[] = ['prep', 'cook', 'order', 'clean'] as const;
export const DUTY_KINDS: readonly DutyKind[] = ['prep', 'cook', 'clean'] as const;

export const ROLE_META: Record<RoleKind, RoleMeta> = {
  prep: {
    key: 'prep',
    labelKey: 'role.prep',
    shortKey: 'role.prep.short',
    rgbVar: '--role-prep-rgb',
    bgClass: 'bg-role-prep-bg',
    borderClass: 'border-[var(--role-prep-border)]',
    fgClass: 'text-role-prep',
    dotColor: 'rgb(var(--role-prep-rgb))',
  },
  cook: {
    key: 'cook',
    labelKey: 'role.cook',
    shortKey: 'role.cook.short',
    rgbVar: '--role-cook-rgb',
    bgClass: 'bg-role-cook-bg',
    borderClass: 'border-[var(--role-cook-border)]',
    fgClass: 'text-role-cook',
    dotColor: 'rgb(var(--role-cook-rgb))',
  },
  order: {
    key: 'order',
    labelKey: 'role.order',
    shortKey: 'role.order.short',
    rgbVar: '--role-order-rgb',
    bgClass: 'bg-role-order-bg',
    borderClass: 'border-[var(--role-order-border)]',
    fgClass: 'text-role-order',
    dotColor: 'rgb(var(--role-order-rgb))',
  },
  clean: {
    key: 'clean',
    labelKey: 'role.clean',
    shortKey: 'role.clean.short',
    rgbVar: '--role-clean-rgb',
    bgClass: 'bg-role-clean-bg',
    borderClass: 'border-[var(--role-clean-border)]',
    fgClass: 'text-role-clean',
    dotColor: 'rgb(var(--role-clean-rgb))',
  },
};

export const FLAVOR_DIMS: readonly { key: FlavorDimKey; labelKey: string }[] = [
  { key: 'taste', labelKey: 'score.dim.taste' },
  { key: 'texture', labelKey: 'score.dim.texture' },
  { key: 'look', labelKey: 'score.dim.look' },
  { key: 'portion', labelKey: 'score.dim.portion' },
  { key: 'value', labelKey: 'score.dim.value' },
  { key: 'experience', labelKey: 'score.dim.experience' },
] as const;

export const OUT_CATEGORIES: readonly { key: OutCategory; labelKey: string }[] = [
  { key: 'meal', labelKey: 'outing.cat.meal' },
  { key: 'drink', labelKey: 'outing.cat.drink' },
  { key: 'dessert', labelKey: 'outing.cat.dessert' },
  { key: 'snack', labelKey: 'outing.cat.snack' },
] as const;

export const PREP_SOURCES: readonly { key: PrepSource; labelKey: string }[] = [
  { key: 'bought', labelKey: 'prep.src.bought' },
  { key: 'fridge', labelKey: 'prep.src.fridge' },
  { key: 'other', labelKey: 'prep.src.other' },
] as const;

const AVATAR_TONES = [
  'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  'bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200',
  'bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200',
  'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
  'bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200',
] as const;

export function getAvatarToneClass(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_TONES[hash % AVATAR_TONES.length];
}

const CJK_AFFECTIONATE_PREFIXES = new Set(['小', '老', '大', '阿']);

export function getInitials(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '?';
  const chars = Array.from(trimmed);
  const firstCode = chars[0].charCodeAt(0);
  if (firstCode < 128) {
    const words = trimmed.split(/\s+/);
    if (words.length >= 2) {
      return (words[0][0] + words[1][0]).toUpperCase();
    }
    return chars.slice(0, 2).join('').toUpperCase();
  }
  // For CJK nicknames like 小杜 / 小林 / 老王, use the distinctive single character
  if (chars.length === 2 && CJK_AFFECTIONATE_PREFIXES.has(chars[0])) {
    return chars[1];
  }
  return chars[0];
}
