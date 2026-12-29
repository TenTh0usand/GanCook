import { useState } from 'react';
import { m } from 'motion/react';
import { useKitMotion } from '../shared';
import './meal.css';

export type MealType = 'breakfast' | 'lunch' | 'snack' | 'dinner' | 'late';
export interface MealTitleProps {
  mealType: MealType;
  size?: 'display' | 'inline';
}

const names = {
  breakfast: ['早餐', 'Breakfast'],
  lunch: ['午餐', 'Lunch'],
  snack: ['加餐', 'Snack'],
  dinner: ['晚餐', 'Dinner'],
  late: ['夜宵', 'Late night'],
};

export function MealTitle({ mealType, size = 'display' }: MealTitleProps) {
  const [zh, en] = names[mealType];
  const still = useKitMotion();
  return (
    <m.span key={mealType} className="gc-meal-title inline-flex flex-wrap items-baseline"
      data-size={size} data-gc-meal-still={still}
      initial={still ? false : { opacity: 0.5, y: 4 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: still ? 0 : 0.2 }}>
      <span lang="zh-CN">{zh}</span>
      <span lang="en">{en}</span>
    </m.span>
  );
}

export interface MealGreetingLine {
  lang: string;
  text: string;
}
export interface MealGreetingProps {
  pool?: readonly MealGreetingLine[];
  index?: number;
}

const greetings: readonly MealGreetingLine[] = [
  { lang: 'fr', text: 'Bon Appétit' },
  { lang: 'en', text: 'Enjoy your meal' },
  { lang: 'zh-CN', text: '趁热吃' },
  { lang: 'it', text: 'Buon appetito' },
  { lang: 'es', text: 'Buen provecho' },
  { lang: 'ja', text: '召し上がれ' },
  { lang: 'zh-CN', text: '好好吃饭' },
];

export function MealGreeting({ pool = greetings, index }: MealGreetingProps) {
  const still = useKitMotion();
  const [sample] = useState(() => Math.random());
  const line = pool[index ?? Math.floor(sample * pool.length)];
  if (!line) return null;
  return (
    <m.span className="gc-meal-greeting" lang={line.lang} data-gc-meal-still={still}
      initial={still ? false : { opacity: 0, y: 3 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: still ? 0 : 0.24 }}>
      {line.text}
    </m.span>
  );
}
