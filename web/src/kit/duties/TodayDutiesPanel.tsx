import { useId } from 'react';
import { LayoutGroup, m } from 'motion/react';
import { useKitLocale, useKitMotion } from '../shared';
import { ContributionCard, DutyPill, type DutyKind, type DutyPillProps, type DutySlot, type RoleKind } from './Controls';

export type DutyDay = 'today' | 'yesterday';
export interface DutySnapshot {
  date: string;
  slots: Record<DutySlot, Record<DutyKind, boolean>>;
  counts: Record<RoleKind, number> | null;
  feedback?: string;
  error?: string;
}
export interface TodayDutiesPanelProps {
  day: DutyDay;
  days: Record<DutyDay, DutySnapshot | null>;
  onDayChange: (day: DutyDay) => void;
  onToggle: (date: string, slot: DutySlot, kind: DutyKind, next: boolean) => void;
  onHaptic?: DutyPillProps['onHaptic'];
  pendingKey?: string | null;
  loading?: boolean;
  readOnly?: boolean;
  loadError?: string;
  onRetry?: (day: DutyDay) => void;
}

const meals = ['breakfast', 'lunch', 'snack', 'dinner', 'late'] as const;
const switches = ['prep', 'cook', 'clean'] as const;
const cards = ['prep', 'cook', 'order', 'clean'] as const;
const tabs = ['today', 'yesterday'] as const;
const labels = {
  zh: {
    today: '今天', yesterday: '昨天', heading: ['今天的家务', '昨天的家务'],
    meals: ['早餐', '午餐', '加餐', '晚餐', '夜宵'],
    summary: ['今天我的贡献', '昨天我的贡献'], empty: '还没有记录',
    loading: '正在读取家务…', pending: '保存中…', retry: '重试', missing: '暂无数据',
    locked: '仅可查看', done: '家务全部完成', totals: '暂无当日统计', group: '选择日期',
  },
  en: {
    today: 'Today', yesterday: 'Yesterday', heading: ["Today’s chores", "Yesterday’s chores"],
    meals: ['Breakfast', 'Lunch', 'Snack', 'Dinner', 'Late night'],
    summary: ['My contributions today', 'My contributions yesterday'], empty: 'No entries yet',
    loading: 'Loading chores…', pending: 'Saving…', retry: 'Retry', missing: 'No data available',
    locked: 'View only', done: 'All chores complete', totals: 'Daily counts unavailable', group: 'Choose day',
  },
};

export function TodayDutiesPanel({
  day, days, onDayChange, onToggle, onHaptic, pendingKey, loading, readOnly, loadError, onRetry,
}: TodayDutiesPanelProps) {
  const id = useId();
  const still = useKitMotion();
  const locale = useKitLocale();
  const t = labels[locale];
  const index = tabs.indexOf(day);
  const snapshot = days[day];
  const counts = snapshot?.counts;
  const error = loadError || snapshot?.error;
  const complete = snapshot && meals.every(slot => switches.every(kind => snapshot.slots[slot][kind]));
  const empty = counts && cards.every(kind => counts[kind] === 0)
    && meals.every(slot => switches.every(kind => !snapshot?.slots[slot][kind]));
  const saving = snapshot && pendingKey?.startsWith(snapshot.date + ':');

  return (
    <section className="gcd-panel" data-gcd-still={still} aria-labelledby={id}>
      <header className="gcd-head flex flex-wrap items-center justify-between">
        <div>
          <h2 id={id}>{t.heading[index]}</h2>
          {snapshot && <time dateTime={snapshot.date}>{snapshot.date}</time>}
        </div>
        <LayoutGroup id={id}>
          <div role="group" aria-label={t.group} className="gcd-tabs grid grid-cols-2">
            {tabs.map(tab => (
              <button className="gcd-button" key={tab} type="button" aria-pressed={tab === day}
                onClick={() => onDayChange(tab)}>
                {tab === day && (still ? <span className="gcd-tab-bg" /> :
                  <m.span layoutId="gcd-day" className="gcd-tab-bg"
                    transition={{ type: 'spring', duration: 0.32, bounce: 0.14 }} />)}
                <span className="gcd-press">{t[tab]}</span>
              </button>
            ))}
          </div>
        </LayoutGroup>
      </header>
      {error && (
        <div className="gcd-error flex flex-wrap items-center justify-between" role="alert">
          <span>{error}</span>
          {onRetry && <button className="gcd-button" type="button" disabled={loading}
            onClick={() => onRetry(day)}><span className="gcd-press">{t.retry}</span></button>}
        </div>
      )}
      {loading && <p role="status">{t.loading}</p>}
      {!snapshot && !loading && !error && <p role="status">{t.missing}</p>}
      {snapshot && (
        <m.div key={day + snapshot.date} initial={still ? false : { opacity: 0.55, x: index ? -5 : 5 }}
          animate={{ opacity: 1, x: 0 }} transition={{ duration: still ? 0 : 0.19 }}>
          {meals.map((slot, i) => (
            <div key={slot} className="gcd-row flex flex-wrap items-center justify-between">
              <span>{t.meals[i]}</span>
              <div className="gcd-switches flex flex-wrap">
                {switches.map(kind => (
                  <DutyPill key={kind} kind={kind} slotLabel={t.meals[i]}
                    checked={snapshot.slots[slot][kind]}
                    pending={pendingKey === [snapshot.date, slot, kind].join(':')}
                    disabled={readOnly || loading || !!pendingKey || !snapshot.date || !!loadError}
                    onChange={next => onToggle(snapshot.date, slot, kind, next)}
                    onHaptic={onHaptic} />
                ))}
              </div>
            </div>
          ))}
          <div className="gcd-summary flex flex-wrap items-baseline justify-between">
            <h3>{t.summary[index]}</h3>
            <span role="status" aria-atomic="true">
              {readOnly ? t.locked : saving ? t.pending : !error && (complete ? t.done : snapshot.feedback)}
              {!counts ? ' ' + t.totals : empty && !snapshot.feedback && !error ? ' ' + t.empty : null}
            </span>
          </div>
          <div className="gcd-cards grid grid-cols-4 gap-2" aria-label={t.summary[index]} role="group">
            {cards.map(kind => <ContributionCard key={kind} kind={kind} count={counts?.[kind] ?? null} />)}
          </div>
        </m.div>
      )}
    </section>
  );
}
