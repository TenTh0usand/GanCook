import React, { useMemo, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import {
  AnimatePresence,
  m,
  useReducedMotion,
  useScroll,
  useTransform,
} from 'motion/react';
import {
  CameraIcon,
  ChartBarBigIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  CrownIcon,
  FlameIcon,
  HeartIcon,
  KeyIcon,
  MoonIcon,
  RadarIcon,
  SparklesIcon,
  StoreIcon,
  SunIcon,
  UtensilsIcon,
  type AnimatedIconHandle,
} from '@/components/icons';
import {
  Badge,
  Card,
  HalfStarsDisplay,
  RadarChart,
  Segmented,
  buttonClassName,
  type BadgeTone,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { cn } from '@/lib/format';
import { fireMoneyBurst } from '@/lib/money-burst';
import { DURATIONS, EASINGS, SPRINGS } from '@/lib/motion';
import type { FlavorDimKey } from '@/lib/types';

type StageTab = 'mode' | 'vote' | 'radar';

const FAMILY_AVG_DIMS: Record<FlavorDimKey, number> = {
  taste: 44,
  texture: 42,
  look: 41,
  portion: 45,
  value: 43,
  experience: 44,
};

const RADAR_PRESETS: ReadonlyArray<{
  id: string;
  labelKey: string;
  scoreX10: number;
  dims: Record<FlavorDimKey, number>;
}> = [
  {
    id: 'fish',
    labelKey: 'landing.stageRadarPreset1',
    scoreX10: 48,
    dims: { taste: 50, texture: 48, look: 46, portion: 47, value: 45, experience: 49 },
  },
  {
    id: 'bass',
    labelKey: 'landing.stageRadarPreset2',
    scoreX10: 46,
    dims: { taste: 46, texture: 49, look: 48, portion: 42, value: 44, experience: 47 },
  },
  {
    id: 'beef',
    labelKey: 'landing.stageRadarPreset3',
    scoreX10: 49,
    dims: { taste: 49, texture: 48, look: 47, portion: 50, value: 49, experience: 50 },
  },
];

const MINI_HEATMAP_ROWS: ReadonlyArray<{
  rgbVar: string;
  levels: readonly number[];
}> = [
  { rgbVar: '--role-cook-rgb', levels: [0, 2, 3, 1, 4, 2, 0, 3, 4, 2, 1, 3, 2, 4] },
  { rgbVar: '--role-prep-rgb', levels: [1, 0, 2, 3, 1, 0, 2, 4, 2, 1, 3, 0, 2, 3] },
  { rgbVar: '--role-order-rgb', levels: [2, 3, 1, 4, 2, 3, 1, 2, 3, 4, 2, 3, 1, 2] },
  { rgbVar: '--role-clean-rgb', levels: [0, 1, 2, 0, 3, 2, 1, 0, 2, 3, 1, 2, 3, 1] },
];

const HEATMAP_OPACITY = [0, 0.35, 0.56, 0.78, 1] as const;

function TrailingArrow({ size = 16 }: { size?: number }) {
  return (
    <span className="inline-flex shrink-0 transition-transform duration-150 ease-[var(--ease-out)] group-hover/btn:translate-x-0.5 motion-reduce:transform-none">
      <ChevronRightIcon size={size} />
    </span>
  );
}

/**
 * Shotreel-inspired Concentric Live Interactive Preview Stage
 * Reuses real GanCook primitives: fireMoneyBurst, CrownIcon + .gc-glint, RadarChart + HalfStarsDisplay
 */
function LandingInteractiveStage({ pills }: { pills: readonly string[] }) {
  const { t } = useI18n();
  const reduce = useReducedMotion();

  const [tab, setTab] = useState<StageTab>('mode');

  // Scene 1: Live Home <-> Outing mode switch with real WAAPI Money-Burst
  const [isOut, setIsOut] = useState(false);
  const modeBtnRef = useRef<HTMLButtonElement>(null);
  const modeIconRef = useRef<AnimatedIconHandle>(null);

  const toggleDemoMode = () => {
    const nextOut = !isOut;
    setIsOut(nextOut);
    fireMoneyBurst(modeBtnRef.current, nextOut ? 'spend' : 'save', t('mode.saved'));
    window.setTimeout(() => modeIconRef.current?.startAnimation(), 80);
  };

  // Scene 2: Live Cover Vote with CrownIcon pop & .gc-glint sweep
  const [myVote, setMyVote] = useState<string>('shrimp');
  const [glintTick, setGlintTick] = useState(0);
  const crownRef = useRef<AnimatedIconHandle>(null);

  const voteDishes = useMemo(
    () => [
      {
        id: 'pork',
        emoji: '🥘',
        name: t('landing.stageDish1'),
        baseVotes: 2,
        toneBg: 'bg-brand-wash border-brand-wash-border',
      },
      {
        id: 'shrimp',
        emoji: '🍤',
        name: t('landing.stageDish3'),
        baseVotes: 2,
        toneBg: 'bg-role-order-bg border-[var(--role-order-border)]',
      },
      {
        id: 'eggs',
        emoji: '🍅',
        name: t('landing.stageDish2'),
        baseVotes: 1,
        toneBg: 'bg-role-cook-bg border-[var(--role-cook-border)]',
      },
    ],
    [t],
  );

  const voteTotals = useMemo(() => {
    const map: Record<string, number> = {};
    for (const d of voteDishes) {
      map[d.id] = d.baseVotes + (myVote === d.id ? 1 : 0);
    }
    return map;
  }, [voteDishes, myVote]);

  const winnerId = useMemo(() => {
    let best = voteDishes[0].id;
    let bestCount = -1;
    for (const d of voteDishes) {
      const c = voteTotals[d.id] ?? 0;
      if (c > bestCount) {
        best = d.id;
        bestCount = c;
      }
    }
    return best;
  }, [voteDishes, voteTotals]);

  const handleVote = (id: string) => {
    setMyVote((prev) => (prev === id ? '' : id));
    setGlintTick((n) => n + 1);
    window.setTimeout(() => crownRef.current?.startAnimation(), 60);
  };

  // Scene 3: Live 6-Axis Radar Morph
  const [presetId, setPresetId] = useState<string>(RADAR_PRESETS[0].id);
  const activePreset =
    RADAR_PRESETS.find((p) => p.id === presetId) ?? RADAR_PRESETS[0];

  return (
    <m.div
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, delay: 0.2, ease: EASINGS.out }}
      className="gc-stage-bezel mx-auto mt-7 max-w-3xl rounded-[24px] p-1.5 sm:mt-8 sm:rounded-[28px] sm:p-2"
    >
      <div className="overflow-hidden rounded-[18px] border border-transparent bg-surface shadow-[var(--shadow-elev-1)] sm:rounded-[20px]">
        {/* Stage Header Bar */}
        <div className="flex flex-col gap-2.5 border-b border-hairline-soft bg-surface-muted/45 px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <span className="relative flex size-2 shrink-0" aria-hidden="true">
              <span className="absolute inline-flex size-full rounded-full bg-role-cook opacity-60 motion-safe:animate-ping" />
              <span className="relative inline-flex size-2 rounded-full bg-role-cook" />
            </span>
            <span className="font-mono text-[11px] font-semibold tracking-wide text-ink-secondary">
              {t('landing.stageLabel')}
            </span>
          </div>

          <Segmented
            value={tab}
            onChange={setTab}
            layoutId="landing-stage-tab"
            ariaLabel={t('landing.stageLabel')}
            size="sm"
            fullWidth={false}
            className="w-full sm:w-auto sm:min-w-[300px]"
            options={[
              { value: 'mode', label: t('landing.stageTabMode') },
              { value: 'vote', label: t('landing.stageTabVote') },
              { value: 'radar', label: t('landing.stageTabRadar') },
            ]}
          />
        </div>

        {/* Stage Interactive Canvas */}
        <div className="min-h-[228px] p-4 sm:p-5">
          <AnimatePresence mode="wait" initial={false}>
            {tab === 'mode' && (
              <m.div
                key="scene-mode"
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
                transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
                className="grid grid-cols-1 items-stretch gap-3.5 sm:grid-cols-12"
              >
                {/* Left: Clickable Mode Card */}
                <div
                  className={cn(
                    'relative flex flex-col justify-between overflow-hidden rounded-[16px] border p-4 transition-colors duration-300 ease-[var(--ease-out)] sm:col-span-7',
                    isOut
                      ? 'border-[var(--role-out-border)] bg-role-out-bg/75'
                      : 'border-brand-wash-border bg-brand-wash/65',
                  )}
                >
                  <div className="flex items-start gap-3">
                    <button
                      ref={modeBtnRef}
                      type="button"
                      onClick={toggleDemoMode}
                      aria-label={isOut ? t('mode.toHome') : t('mode.toOut')}
                      className={cn(
                        'relative flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-[14px] border shadow-[var(--sheen-top),var(--shadow-elev-1)]',
                        'transition-[transform,background-color,border-color] duration-150 ease-[var(--ease-out)] active:scale-[0.94]',
                        isOut
                          ? 'border-[var(--role-out-border)] bg-surface text-role-out'
                          : 'border-brand-wash-border bg-surface text-brand-text',
                      )}
                    >
                      <m.span
                        key={isOut ? 'out-icon' : 'home-icon'}
                        initial={reduce ? { opacity: 0 } : { opacity: 0, rotateY: -90, scale: 0.78 }}
                        animate={{ opacity: 1, rotateY: 0, scale: 1 }}
                        transition={reduce ? { duration: 0.12 } : SPRINGS.bouncy}
                        className="inline-flex items-center justify-center"
                      >
                        {isOut ? (
                          <StoreIcon ref={modeIconRef} size={22} duotone />
                        ) : (
                          <UtensilsIcon ref={modeIconRef} size={22} duotone />
                        )}
                      </m.span>
                    </button>

                    <div className="min-w-0 flex-1 text-left">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[15px] font-bold tracking-[-0.015em] text-ink">
                          {isOut
                            ? t('landing.stageModeOutLabel')
                            : t('landing.stageModeHomeLabel')}
                        </span>
                        <Badge tone={isOut ? 'out' : 'brand'} size="xs">
                          {isOut ? t('outing.label') : t('status.ordering')}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                        {t('landing.stageModeHint')}
                      </p>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-hairline-soft pt-3">
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                      18:30 · {t('meal.dinner')}
                    </span>
                    <button
                      type="button"
                      onClick={toggleDemoMode}
                      className={cn(
                        'inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-[transform,opacity] duration-150 active:scale-[0.96]',
                        isOut
                          ? 'bg-action text-action-fg'
                          : 'bg-role-out-solid text-white',
                      )}
                    >
                      {isOut ? t('mode.toHome') : t('mode.toOut')}
                    </button>
                  </div>
                </div>

                {/* Right: Reactive Home Dishes <-> Outing Receipt */}
                <div className="flex flex-col justify-between rounded-[16px] border border-hairline bg-surface-muted/45 p-4 text-left sm:col-span-5">
                  <AnimatePresence mode="wait" initial={false}>
                    {isOut ? (
                      <m.div
                        key="preview-out"
                        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
                        transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
                        className="flex h-full flex-col justify-between gap-3"
                      >
                        <div>
                          <Badge tone="out" size="xs" shape="tag" className="font-mono">
                            {t('outing.cat.meal')}
                          </Badge>
                          <div className="mt-2 text-sm font-bold text-ink">
                            {t('landing.stageOutVenue')}
                          </div>
                          <div className="mt-1 font-mono text-xs tabular-nums text-ink-secondary">
                            {t('landing.stageOutMeta')}
                          </div>
                        </div>
                        <div className="flex items-baseline justify-between border-t border-hairline-soft pt-2.5">
                          <span className="text-xs text-ink-muted">{t('outing.total')}</span>
                          <span className="font-mono text-lg font-bold tabular-nums text-role-out">
                            ¥135
                          </span>
                        </div>
                      </m.div>
                    ) : (
                      <m.div
                        key="preview-home"
                        initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
                        transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
                        className="flex h-full flex-col justify-between gap-2.5"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-ink-secondary">
                            {t('detail.who')}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                            3
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {[
                            t('landing.stageDish1'),
                            t('landing.stageDish2'),
                            t('landing.stageDish3'),
                          ].map((dish) => (
                            <span
                              key={dish}
                              className="inline-flex items-center rounded-lg border border-hairline bg-surface px-2.5 py-1 text-xs font-medium text-ink shadow-[var(--shadow-card)]"
                            >
                              {dish}
                            </span>
                          ))}
                        </div>
                        <div className="border-t border-hairline-soft pt-2 font-mono text-[11px] text-role-cook">
                          ✓ {t('mode.saved')}
                        </div>
                      </m.div>
                    )}
                  </AnimatePresence>
                </div>
              </m.div>
            )}

            {tab === 'vote' && (
              <m.div
                key="scene-vote"
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
                transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
                className="space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-left">
                  <span className="text-xs font-medium text-ink-secondary">
                    {t('landing.stageVoteHint')}
                  </span>
                  <Badge tone="brand" size="xs" className="font-mono tabular-nums">
                    {t('vote.voters', { n: myVote ? 6 : 5 })}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {voteDishes.map((dish) => {
                    const isWinner = dish.id === winnerId;
                    const voted = myVote === dish.id;
                    const count = voteTotals[dish.id] ?? 0;

                    return (
                      <button
                        key={dish.id}
                        type="button"
                        onClick={() => handleVote(dish.id)}
                        className={cn(
                          'gc-lift group relative flex cursor-pointer flex-col justify-between overflow-hidden rounded-[16px] border p-3.5 text-left transition-[transform,border-color,box-shadow] duration-150 active:scale-[0.97]',
                          dish.toneBg,
                          isWinner && 'ring-2 ring-brand/70 shadow-[var(--shadow-elev-1)]',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-3xl leading-none select-none" aria-hidden="true">
                            {dish.emoji}
                          </span>
                          {isWinner && (
                            <m.span
                              key={`crown-${winnerId}-${glintTick}`}
                              initial={reduce ? { opacity: 1 } : { scale: 0.6, rotate: -12 }}
                              animate={{ scale: 1, rotate: 0 }}
                              transition={reduce ? { duration: 0 } : SPRINGS.bouncy}
                              className="gc-glint inline-flex items-center gap-1 rounded-full bg-brand px-2 py-0.5 text-[11px] font-bold text-brand-fg shadow-xs"
                            >
                              <CrownIcon ref={crownRef} size={13} duotone />
                              <span>TOP</span>
                            </m.span>
                          )}
                        </div>

                        <div className="mt-4 flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-ink">
                            {dish.name}
                          </span>
                          <span
                            className={cn(
                              'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums',
                              voted
                                ? 'border-[var(--role-order-border)] bg-surface text-role-order'
                                : 'border-hairline bg-surface/90 text-ink-secondary',
                            )}
                          >
                            <HeartIcon size={11} />
                            {count}
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </m.div>
            )}

            {tab === 'radar' && (
              <m.div
                key="scene-radar"
                initial={reduce ? { opacity: 0 } : { opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6 }}
                transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
                className="grid grid-cols-1 items-center gap-4 sm:grid-cols-12"
              >
                <div className="flex justify-center sm:col-span-6">
                  <RadarChart
                    values={activePreset.dims}
                    compareValues={FAMILY_AVG_DIMS}
                    size={196}
                  />
                </div>
                <div className="space-y-2.5 text-left sm:col-span-6">
                  <p className="text-xs font-medium text-ink-secondary">
                    {t('landing.stageRadarHint')}
                  </p>
                  <div className="space-y-2">
                    {RADAR_PRESETS.map((preset) => {
                      const active = preset.id === activePreset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setPresetId(preset.id)}
                          className={cn(
                            'flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-[transform,border-color,background-color] duration-150 active:scale-[0.98]',
                            active
                              ? 'border-brand-wash-border bg-brand-wash/75 shadow-[var(--shadow-card)]'
                              : 'border-hairline bg-surface-muted/40 hover:border-hairline-strong hover:bg-surface',
                          )}
                        >
                          <span className="truncate text-sm font-semibold text-ink">
                            {t(preset.labelKey)}
                          </span>
                          <HalfStarsDisplay scoreX10={preset.scoreX10} size={13} />
                        </button>
                      );
                    })}
                  </div>
                  <p className="font-mono text-[11px] text-ink-muted">
                    {t('score.radarLegend')}
                  </p>
                </div>
              </m.div>
            )}
          </AnimatePresence>
        </div>

        {/* Stage Footer: Compact Capability Strip */}
        <div className="gc-wrap-balance items-center justify-center gap-2 border-t border-hairline-soft bg-surface-muted/35 px-3.5 py-2.5">
          {pills.map((pill) => (
            <span
              key={pill}
              className="gc-micro-chip inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium"
            >
              {pill}
            </span>
          ))}
        </div>
      </div>
    </m.div>
  );
}

interface FeatureSpec {
  key: string;
  colSpanClass: string;
  accentCardClass?: string;
  hoverBorderClass: string;
  tone: BadgeTone;
  iconToneClass: string;
  icon: (ref: React.RefObject<AnimatedIconHandle | null>) => React.ReactNode;
  tag: string;
  title: string;
  desc: string;
  chips: string[];
  extra?: React.ReactNode;
  horizontal?: boolean;
}

function BentoFeatureCard({
  spec,
  index,
}: {
  spec: FeatureSpec;
  index: number;
}) {
  const iconRef = useRef<AnimatedIconHandle>(null);
  const reduce = useReducedMotion();

  return (
    <m.article
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{
        duration: DURATIONS.base,
        delay: Math.min(index * 0.04, 0.2),
        ease: EASINGS.out,
      }}
      onPointerEnter={() => iconRef.current?.startAnimation()}
      onPointerDown={() => iconRef.current?.startAnimation()}
      className={cn(
        'gc-card gc-lift relative flex flex-col justify-between gap-4 rounded-[20px] border bg-surface p-5 shadow-[var(--shadow-elev-1)]',
        'transition-[box-shadow,transform,border-color] duration-150 ease-[var(--ease-out)] hover:shadow-[var(--shadow-elev-hover)] active:scale-[0.99]',
        spec.accentCardClass ?? 'border-transparent',
        spec.hoverBorderClass,
        spec.colSpanClass,
      )}
    >
      {spec.horizontal ? (
        <div className="flex flex-col justify-between gap-5 md:flex-row md:items-center">
          <div className="min-w-0 flex-1 space-y-3">
            <div className="flex items-center gap-2.5">
              <div
                className={cn(
                  'inline-flex size-10 shrink-0 items-center justify-center rounded-[12px] border shadow-[var(--sheen-top)]',
                  spec.iconToneClass,
                )}
              >
                {spec.icon(iconRef)}
              </div>
              <Badge
                tone={spec.tone}
                size="xs"
                shape="tag"
                className="font-mono"
                icon={<span className="size-1.5 rounded-full bg-current" aria-hidden="true" />}
              >
                {spec.tag}
              </Badge>
            </div>
            <div>
              <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-ink">
                {spec.title}
              </h3>
              <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-ink-secondary">
                {spec.desc}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {spec.chips.map((chip) => (
                <span
                  key={chip}
                  className="gc-micro-chip inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium"
                >
                  {chip}
                </span>
              ))}
            </div>
          </div>

          {/* Right HF-style dark mono CLI preview */}
          {spec.extra}
        </div>
      ) : (
        <>
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div
                className={cn(
                  'inline-flex size-10 items-center justify-center rounded-[12px] border shadow-[var(--sheen-top)]',
                  spec.iconToneClass,
                )}
              >
                {spec.icon(iconRef)}
              </div>
              <Badge
                tone={spec.tone}
                size="xs"
                shape="tag"
                className="font-mono"
                icon={<span className="size-1.5 rounded-full bg-current" aria-hidden="true" />}
              >
                {spec.tag}
              </Badge>
            </div>
            <div>
              <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-ink">
                {spec.title}
              </h3>
              <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
                {spec.desc}
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {spec.extra}
            <div className="flex flex-wrap items-center gap-1.5 border-t border-hairline-soft pt-3">
              {spec.chips.map((chip) => (
                <span
                  key={chip}
                  className="gc-micro-chip inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium"
                >
                  {chip}
                </span>
              ))}
            </div>
          </div>
        </>
      )}
    </m.article>
  );
}

interface StepSpec {
  num: string;
  tone: BadgeTone;
  toneClass: string;
  icon: (ref: React.RefObject<AnimatedIconHandle | null>) => React.ReactNode;
  title: string;
  desc: string;
  badge: string;
}

function FlowStepCard({ step, index }: { step: StepSpec; index: number }) {
  const iconRef = useRef<AnimatedIconHandle>(null);
  const reduce = useReducedMotion();

  return (
    <m.article
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: DURATIONS.base, delay: index * 0.06, ease: EASINGS.out }}
      onPointerEnter={() => iconRef.current?.startAnimation()}
      onPointerDown={() => iconRef.current?.startAnimation()}
      className="gc-card gc-lift relative z-10 flex flex-col justify-between gap-4 rounded-[20px] border border-transparent bg-surface p-5 shadow-[var(--shadow-elev-1)] transition-[box-shadow,transform] duration-150 ease-[var(--ease-out)] hover:shadow-[var(--shadow-elev-hover)]"
    >
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div
            className={cn(
              'inline-flex size-10 items-center justify-center rounded-[12px] border shadow-[var(--sheen-top)]',
              step.toneClass,
            )}
          >
            {step.icon(iconRef)}
          </div>
          <span className="rounded-full border border-hairline bg-surface-muted/70 px-2.5 py-0.5 font-mono text-[11px] font-semibold tracking-wider text-ink-secondary">
            STEP {step.num}
          </span>
        </div>
        <div>
          <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">
            {step.title}
          </h3>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
            {step.desc}
          </p>
        </div>
      </div>

      <div className="border-t border-hairline-soft pt-3">
        <Badge tone={step.tone} size="xs" shape="tag" className="font-mono">
          {step.badge}
        </Badge>
      </div>
    </m.article>
  );
}

export default function LandingPage() {
  const { loading, user, setupNeeded, familyName, isDark, toggleDarkLight } = useApp();
  const { locale, toggleLocale, t } = useI18n();
  const reduce = useReducedMotion();

  const flowRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: flowRef,
    offset: ['start 85%', 'center 55%'],
  });
  const connectorScaleX = useTransform(scrollYProgress, [0, 1], [0, 1]);

  // Authenticated users bypass Landing immediately to /home
  if (!loading && user) {
    return <Navigate to="/home" replace />;
  }

  const primaryHref = setupNeeded ? '/setup' : '/login';
  const primaryLabel = setupNeeded ? t('landing.startSetup') : t('landing.enterKitchen');
  const bottomCtaLabel = setupNeeded ? t('landing.ctaSetupBtn') : t('landing.ctaBtn');

  const stage = (delay: number) => ({
    initial: reduce ? { opacity: 0 } : { opacity: 0, y: 10 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.28, delay, ease: EASINGS.out },
  });

  const pills = [
    t('landing.pillRust'),
    t('landing.pillPwa'),
    t('landing.pillR2'),
    t('landing.pillAgent'),
  ];

  const features: FeatureSpec[] = [
    {
      key: 'feat1',
      colSpanClass: 'lg:col-span-7',
      hoverBorderClass: 'hover:border-brand-wash-border',
      tone: 'brand',
      iconToneClass: 'border-brand-wash-border bg-brand-wash text-brand-wash-fg',
      icon: (ref) => <UtensilsIcon ref={ref} size={20} duotone />,
      tag: t('landing.feat1Tag'),
      title: t('landing.feat1Title'),
      desc: t('landing.feat1Desc'),
      chips: t('landing.feat1Chips').split('|'),
      extra: (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand-wash-border/70 bg-brand-wash/55 px-3 py-2 font-mono text-[11px] font-semibold tabular-nums text-brand-wash-fg">
          <span className="size-1.5 rounded-full bg-brand-text" aria-hidden="true" />
          <span>{t('landing.stageScheduleBar')}</span>
        </div>
      ),
    },
    {
      key: 'feat2',
      colSpanClass: 'lg:col-span-5',
      accentCardClass: 'border-[var(--role-out-border)]/75',
      hoverBorderClass: 'hover:border-[var(--role-out-border)]',
      tone: 'out',
      iconToneClass: 'border-[var(--role-out-border)] bg-role-out-bg text-role-out',
      icon: (ref) => <StoreIcon ref={ref} size={20} duotone />,
      tag: t('landing.feat2Tag'),
      title: t('landing.feat2Title'),
      desc: t('landing.feat2Desc'),
      chips: t('landing.feat2Chips').split('|'),
    },
    {
      key: 'feat3',
      colSpanClass: 'lg:col-span-4',
      hoverBorderClass: 'hover:border-[var(--role-order-border)]',
      tone: 'order',
      iconToneClass: 'border-[var(--role-order-border)] bg-role-order-bg text-role-order',
      icon: (ref) => <CameraIcon ref={ref} size={20} duotone />,
      tag: t('landing.feat3Tag'),
      title: t('landing.feat3Title'),
      desc: t('landing.feat3Desc'),
      chips: t('landing.feat3Chips').split('|'),
    },
    {
      key: 'feat4',
      colSpanClass: 'lg:col-span-4',
      hoverBorderClass: 'hover:border-[var(--role-prep-border)]',
      tone: 'prep',
      iconToneClass: 'border-[var(--role-prep-border)] bg-role-prep-bg text-role-prep',
      icon: (ref) => <RadarIcon ref={ref} size={20} duotone />,
      tag: t('landing.feat4Tag'),
      title: t('landing.feat4Title'),
      desc: t('landing.feat4Desc'),
      chips: t('landing.feat4Chips').split('|'),
    },
    {
      key: 'feat5',
      colSpanClass: 'lg:col-span-4',
      hoverBorderClass: 'hover:border-[var(--role-cook-border)]',
      tone: 'cook',
      iconToneClass: 'border-[var(--role-cook-border)] bg-role-cook-bg text-role-cook',
      icon: (ref) => <ChartBarBigIcon ref={ref} size={20} duotone />,
      tag: t('landing.feat5Tag'),
      title: t('landing.feat5Title'),
      desc: t('landing.feat5Desc'),
      chips: t('landing.feat5Chips').split('|'),
      extra: (
        <div
          aria-hidden="true"
          className="space-y-1 rounded-xl border border-hairline-soft bg-surface-muted/45 p-2.5"
        >
          {MINI_HEATMAP_ROWS.map((row) => (
            <div key={row.rgbVar} className="grid grid-cols-14 gap-1">
              {row.levels.map((lvl, ci) => (
                <span
                  key={ci}
                  className="aspect-square rounded-[2.5px]"
                  style={{
                    backgroundColor:
                      lvl === 0
                        ? 'var(--bg-surface-muted)'
                        : `rgb(var(${row.rgbVar}) / ${HEATMAP_OPACITY[lvl]})`,
                  }}
                />
              ))}
            </div>
          ))}
        </div>
      ),
    },
    {
      key: 'feat6',
      colSpanClass: 'sm:col-span-2 lg:col-span-12',
      hoverBorderClass: 'hover:border-[var(--role-clean-border)]',
      tone: 'clean',
      iconToneClass: 'border-[var(--role-clean-border)] bg-role-clean-bg text-role-clean',
      icon: (ref) => <KeyIcon ref={ref} size={20} duotone />,
      tag: t('landing.feat6Tag'),
      title: t('landing.feat6Title'),
      desc: t('landing.feat6Desc'),
      chips: t('landing.feat6Chips').split('|'),
      horizontal: true,
      extra: (
        <div className="w-full shrink-0 rounded-xl bg-hero-dark px-4 py-3.5 font-mono text-xs leading-relaxed text-[var(--ink-on-dark)] shadow-[inset_0_1px_0_oklch(1_0_0/0.10)] ring-1 ring-white/10 md:w-[340px]">
          <div className="mb-2 flex items-center gap-1.5 text-[10px] text-[var(--ink-on-dark-muted)]">
            <span className="size-2 rounded-full bg-role-cook" aria-hidden="true" />
            <span>gancook-cli · /api/mcp</span>
          </div>
          <div className="truncate text-white">
            <span className="text-brand">$</span> gancook context --json
          </div>
          <div className="mt-1 truncate text-[var(--ink-on-dark-muted)]">
            → meals: 2 today · prep: 3 · mcp: ready
          </div>
        </div>
      ),
    },
  ];

  const steps: StepSpec[] = [
    {
      num: '01',
      tone: 'brand',
      toneClass: 'border-brand-wash-border bg-brand-wash text-brand-wash-fg',
      icon: (ref) => <ClipboardListIcon ref={ref} size={20} duotone />,
      title: t('landing.step1Title'),
      desc: t('landing.step1Desc'),
      badge: t('landing.step1Badge'),
    },
    {
      num: '02',
      tone: 'order',
      toneClass: 'border-[var(--role-order-border)] bg-role-order-bg text-role-order',
      icon: (ref) => <CrownIcon ref={ref} size={20} duotone />,
      title: t('landing.step2Title'),
      desc: t('landing.step2Desc'),
      badge: t('landing.step2Badge'),
    },
    {
      num: '03',
      tone: 'cook',
      toneClass: 'border-[var(--role-cook-border)] bg-role-cook-bg text-role-cook',
      icon: (ref) => <FlameIcon ref={ref} size={20} duotone />,
      title: t('landing.step3Title'),
      desc: t('landing.step3Desc'),
      badge: t('landing.step3Badge'),
    },
  ];

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-clip bg-canvas text-ink">
      {/* Atmospheric Dot-Grid + Restrained Warm Radial Halo */}
      <div
        aria-hidden="true"
        className="gc-dot-grid pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />
      <div
        aria-hidden="true"
        className="gc-hero-glow pointer-events-none absolute inset-x-0 top-0 h-[500px]"
      />

      {/* Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-hairline-soft bg-[var(--bg-glass)] backdrop-blur-md backdrop-saturate-[1.8]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 text-[15px] font-bold tracking-[-0.015em] text-ink"
          >
            <img
              src="/logo.webp"
              alt="GanCook"
              width={28}
              height={28}
              className="block size-7 rounded-lg object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
            />
            <span>{setupNeeded ? 'GanCook' : familyName}</span>
          </Link>

          <div className="flex items-center gap-1.5">
            <a
              href="#features"
              className="hidden h-9 items-center rounded-full px-3 text-xs font-semibold text-ink-secondary transition-colors duration-150 hover:bg-surface-muted hover:text-ink sm:inline-flex"
            >
              {t('landing.learnMore')}
            </a>

            <button
              type="button"
              onClick={toggleLocale}
              className="inline-flex h-9 cursor-pointer select-none items-center justify-center rounded-full px-2.5 font-mono text-xs font-semibold text-ink-secondary transition-colors duration-150 hover:bg-surface-muted hover:text-ink active:scale-[0.96]"
              aria-label={t('me.language')}
            >
              {locale === 'zh' ? 'EN' : '中文'}
            </button>

            <button
              type="button"
              onClick={toggleDarkLight}
              aria-label={isDark ? t('me.schemeLight') : t('me.schemeDark')}
              className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-ink-secondary transition-colors duration-150 hover:bg-surface-muted hover:text-ink active:scale-[0.96]"
            >
              {isDark ? <SunIcon size={18} /> : <MoonIcon size={18} />}
            </button>

            <Link
              to={primaryHref}
              className={buttonClassName({ variant: 'primary', size: 'sm' })}
            >
              {setupNeeded ? t('setup.next') : t('landing.loginBtn')}
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 pb-16 pt-7 sm:px-6 sm:pb-24 sm:pt-11">
        {/* Hero */}
        <section className="mx-auto w-full text-center">
          <div className="mx-auto max-w-2xl">
            <m.div {...stage(0)} className="mb-4 flex justify-center">
              <Badge
                tone="brand"
                size="md"
                icon={<SparklesIcon size={13} />}
                className="shadow-[var(--sheen-top)]"
              >
                {t('landing.badge')}
              </Badge>
            </m.div>

            <m.h1
              {...stage(0.06)}
              className="text-balance text-[clamp(2.125rem,1.4rem+3vw,3.125rem)] font-bold leading-[1.12] tracking-[-0.028em] text-ink"
            >
              {t('landing.heroLine1')}
              <br />
              <span className="text-brand-text">{t('landing.heroLine2')}</span>
            </m.h1>

            <m.p
              {...stage(0.12)}
              className="mx-auto mt-3.5 max-w-xl text-balance text-[15px] leading-relaxed text-ink-secondary sm:text-[17px]"
            >
              {t('landing.subtitle')}
            </m.p>

            <m.div
              {...stage(0.18)}
              className="mt-5 flex flex-wrap items-center justify-center gap-3"
            >
              <Link
                to={primaryHref}
                className={buttonClassName({
                  variant: 'primary',
                  size: 'lg',
                  hasTrailingIcon: true,
                })}
              >
                <span>{primaryLabel}</span>
                <TrailingArrow size={17} />
              </Link>
              <a
                href="#workflow"
                className={buttonClassName({ variant: 'secondary', size: 'lg' })}
              >
                {t('landing.learnMore')}
              </a>
            </m.div>

            <m.p
              {...stage(0.22)}
              className="mt-3 text-balance font-mono text-[11px] font-medium text-ink-muted"
            >
              {t('landing.heroHint')}
            </m.p>
          </div>

          {/* Shotreel Concentric Live Interactive Preview Stage */}
          <LandingInteractiveStage pills={pills} />
        </section>

        {/* Asymmetric 12-Col Bento #features */}
        <section
          id="features"
          aria-labelledby="features-heading"
          className="mt-16 scroll-mt-20 border-t border-hairline-soft pt-14 sm:mt-20 sm:pt-16"
        >
          <div className="mx-auto max-w-2xl text-center">
            <p className="font-mono text-xs font-semibold tracking-[0.08em] text-brand-text uppercase">
              {t('landing.featuresEyebrow')}
            </p>
            <h2
              id="features-heading"
              className="mt-2 text-balance text-[clamp(1.5rem,1.1rem+1.5vw,2rem)] font-bold leading-[1.2] tracking-[-0.022em] text-ink"
            >
              {t('landing.featuresTitle')}
            </h2>
            <p className="mx-auto mt-2.5 max-w-lg text-balance text-sm leading-relaxed text-ink-secondary sm:text-[15px]">
              {t('landing.featuresSubtitle')}
            </p>
          </div>

          <div className="mt-9 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12">
            {features.map((spec, idx) => (
              <BentoFeatureCard key={spec.key} spec={spec} index={idx} />
            ))}
          </div>
        </section>

        {/* Wedoflow-style Connected 3-Step Workflow */}
        <section
          id="workflow"
          aria-labelledby="workflow-heading"
          className="mt-16 scroll-mt-20 sm:mt-20"
        >
          <div className="mb-6 flex items-center gap-3">
            <div className="shrink-0">
              <p className="font-mono text-xs font-semibold tracking-[0.08em] text-ink-muted uppercase">
                {t('landing.flowEyebrow')}
              </p>
              <h2
                id="workflow-heading"
                className="mt-1 text-balance text-xl font-bold tracking-[-0.02em] text-ink"
              >
                {t('landing.flowTitle')}
              </h2>
            </div>
            <div className="hidden h-px flex-1 bg-hairline-soft sm:block" aria-hidden="true" />
          </div>

          <div ref={flowRef} className="relative">
            {/* Desktop horizontal dashed rail + scroll-linked progress beam */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-[16.67%] top-10 hidden h-px border-t border-dashed border-hairline-strong sm:block"
            >
              <m.div
                style={{ scaleX: reduce ? 1 : connectorScaleX }}
                className="h-[2px] -translate-y-[1px] origin-left rounded-full bg-gradient-to-r from-[var(--brand-solid)] via-[var(--role-order-fg)] to-[var(--role-cook-fg)]"
              />
            </div>

            {/* Mobile vertical dashed timeline rail */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-8 start-9 w-px border-s border-dashed border-hairline-strong sm:hidden"
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {steps.map((step, idx) => (
                <FlowStepCard key={step.num} step={step} index={idx} />
              ))}
            </div>
          </div>
        </section>

        {/* Dark Editorial Closing CTA Card */}
        <section className="mt-14 sm:mt-16">
          <Card
            variant="dark"
            padding="lg"
            className="overflow-hidden rounded-[24px] shadow-[inset_0_1px_0_oklch(1_0_0/0.12),var(--shadow-elev-1)] sm:px-8 sm:py-7"
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 end-0 size-72 rounded-full bg-brand/15 blur-3xl"
            />
            <div className="relative z-10 flex flex-col items-start justify-between gap-5 sm:flex-row sm:items-center">
              <div className="min-w-0">
                <h2 className="text-balance text-xl font-bold tracking-[-0.02em] text-white sm:text-2xl">
                  {t('landing.ctaTitle')}
                </h2>
                <p className="mt-1.5 text-balance text-sm text-[var(--ink-on-dark-muted)]">
                  {t('landing.ctaDesc')}
                </p>
              </div>
              <Link
                to={primaryHref}
                className={buttonClassName({
                  variant: 'brand',
                  size: 'lg',
                  hasTrailingIcon: true,
                  className: 'shrink-0',
                })}
              >
                <span>{bottomCtaLabel}</span>
                <TrailingArrow size={17} />
              </Link>
            </div>
          </Card>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="relative z-10 border-t border-hairline-soft py-6">
        <p className="mx-auto max-w-5xl px-4 text-center font-mono text-xs text-ink-muted sm:px-6">
          {t('landing.footer')}
        </p>
      </footer>
    </div>
  );
}
