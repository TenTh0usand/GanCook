import React, { useRef } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { m, useReducedMotion } from 'motion/react';
import {
  CameraIcon,
  ChartBarBigIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  CrownIcon,
  FlameIcon,
  KeyIcon,
  MoonIcon,
  RadarIcon,
  SparklesIcon,
  StoreIcon,
  SunIcon,
  UtensilsIcon,
  type AnimatedIconHandle,
} from '@/components/icons';
import { Badge, Button, Card, type BadgeTone } from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { DURATIONS, EASINGS } from '@/lib/motion';

interface FeatureSpec {
  key: string;
  tone: BadgeTone;
  iconToneClass: string;
  icon: (ref: React.RefObject<AnimatedIconHandle | null>) => React.ReactNode;
  tag: string;
  title: string;
  desc: string;
  chips: string[];
}

function FeatureCard({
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
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 14 }}
      whileInView={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{
        duration: DURATIONS.base,
        delay: Math.min(index * 0.05, 0.25),
        ease: EASINGS.out,
      }}
      onPointerEnter={() => iconRef.current?.startAnimation()}
      onPointerDown={() => iconRef.current?.startAnimation()}
      className="gc-card gc-feature-card-grid relative gap-y-3 rounded-[20px] border border-transparent bg-surface p-5 shadow-[var(--shadow-elev-1)] transition-[box-shadow,transform,border-color] duration-150 ease-[var(--ease-out)] hover:shadow-[var(--shadow-elev-hover)] active:scale-[0.988]"
    >
      {/* Track 1: Icon + Tag + Title */}
      <div>
        <div className="mb-3.5 flex items-center justify-between gap-2">
          <div
            className={`inline-flex size-10 items-center justify-center rounded-xl border ${spec.iconToneClass}`}
          >
            {spec.icon(iconRef)}
          </div>
          <Badge tone={spec.tone} size="xs" shape="tag" className="font-mono">
            {spec.tag}
          </Badge>
        </div>
        <h3 className="text-[16px] font-semibold tracking-[-0.015em] text-ink">
          {spec.title}
        </h3>
      </div>

      {/* Track 2: Description */}
      <p className="text-sm leading-relaxed text-ink-secondary">{spec.desc}</p>

      {/* Track 3: Micro-Capability Chips */}
      <div className="gc-wrap-balance items-center gap-1.5 border-t border-hairline-soft pt-3">
        {spec.chips.map((chip) => (
          <span
            key={chip}
            className="inline-flex items-center rounded-md border border-hairline bg-surface-muted/75 px-2 py-0.5 font-mono text-[11px] font-medium text-ink-secondary"
          >
            {chip}
          </span>
        ))}
      </div>
    </m.article>
  );
}

interface StepSpec {
  num: string;
  toneClass: string;
  icon: (ref: React.RefObject<AnimatedIconHandle | null>) => React.ReactNode;
  title: string;
  desc: string;
}

function FlowStepCard({ step, index }: { step: StepSpec; index: number }) {
  const iconRef = useRef<AnimatedIconHandle>(null);
  const reduce = useReducedMotion();

  return (
    <m.div
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12 }}
      whileInView={reduce ? { opacity: 1 } : { opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.2 }}
      transition={{ duration: DURATIONS.base, delay: index * 0.06, ease: EASINGS.out }}
      onPointerEnter={() => iconRef.current?.startAnimation()}
      onPointerDown={() => iconRef.current?.startAnimation()}
      className="flex flex-col gap-2.5 p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div
          className={`inline-flex size-9 items-center justify-center rounded-xl border ${step.toneClass}`}
        >
          {step.icon(iconRef)}
        </div>
        <span className="font-mono text-xs font-semibold tracking-wider text-ink-subtle">
          {step.num}
        </span>
      </div>
      <h3 className="text-[15px] font-semibold tracking-[-0.015em] text-ink">
        {step.title}
      </h3>
      <p className="text-sm leading-relaxed text-ink-secondary">{step.desc}</p>
    </m.div>
  );
}

export default function LandingPage() {
  const { loading, user, setupNeeded, familyName, isDark, toggleDarkLight } = useApp();
  const { locale, toggleLocale, t } = useI18n();
  const reduce = useReducedMotion();

  // Authenticated users bypass Landing immediately to /home
  if (!loading && user) {
    return <Navigate to="/home" replace />;
  }

  const primaryHref = setupNeeded ? '/setup' : '/login';
  const primaryLabel = setupNeeded ? t('landing.startSetup') : t('landing.enterKitchen');

  const stage = (delay: number) => ({
    initial: reduce ? { opacity: 0 } : { opacity: 0, y: 12, filter: 'blur(4px)' },
    animate: reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: 'blur(0px)' },
    transition: { duration: 0.3, delay, ease: EASINGS.out },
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
      tone: 'brand',
      iconToneClass: 'border-brand-wash-border bg-brand-wash text-brand-wash-fg',
      icon: (ref) => <UtensilsIcon ref={ref} size={20} />,
      tag: t('landing.feat1Tag'),
      title: t('landing.feat1Title'),
      desc: t('landing.feat1Desc'),
      chips: t('landing.feat1Chips').split('|'),
    },
    {
      key: 'feat2',
      tone: 'out',
      iconToneClass: 'border-[var(--role-out-border)] bg-role-out-bg text-role-out',
      icon: (ref) => <StoreIcon ref={ref} size={20} />,
      tag: t('landing.feat2Tag'),
      title: t('landing.feat2Title'),
      desc: t('landing.feat2Desc'),
      chips: t('landing.feat2Chips').split('|'),
    },
    {
      key: 'feat3',
      tone: 'order',
      iconToneClass: 'border-[var(--role-order-border)] bg-role-order-bg text-role-order',
      icon: (ref) => <CameraIcon ref={ref} size={20} />,
      tag: t('landing.feat3Tag'),
      title: t('landing.feat3Title'),
      desc: t('landing.feat3Desc'),
      chips: t('landing.feat3Chips').split('|'),
    },
    {
      key: 'feat4',
      tone: 'prep',
      iconToneClass: 'border-[var(--role-prep-border)] bg-role-prep-bg text-role-prep',
      icon: (ref) => <RadarIcon ref={ref} size={20} />,
      tag: t('landing.feat4Tag'),
      title: t('landing.feat4Title'),
      desc: t('landing.feat4Desc'),
      chips: t('landing.feat4Chips').split('|'),
    },
    {
      key: 'feat5',
      tone: 'cook',
      iconToneClass: 'border-[var(--role-cook-border)] bg-role-cook-bg text-role-cook',
      icon: (ref) => <ChartBarBigIcon ref={ref} size={20} />,
      tag: t('landing.feat5Tag'),
      title: t('landing.feat5Title'),
      desc: t('landing.feat5Desc'),
      chips: t('landing.feat5Chips').split('|'),
    },
    {
      key: 'feat6',
      tone: 'clean',
      iconToneClass: 'border-[var(--role-clean-border)] bg-role-clean-bg text-role-clean',
      icon: (ref) => <KeyIcon ref={ref} size={20} />,
      tag: t('landing.feat6Tag'),
      title: t('landing.feat6Title'),
      desc: t('landing.feat6Desc'),
      chips: t('landing.feat6Chips').split('|'),
    },
  ];

  const steps: StepSpec[] = [
    {
      num: '01',
      toneClass: 'border-brand-wash-border bg-brand-wash text-brand-wash-fg',
      icon: (ref) => <ClipboardListIcon ref={ref} size={18} />,
      title: t('landing.step1Title'),
      desc: t('landing.step1Desc'),
    },
    {
      num: '02',
      toneClass: 'border-[var(--role-order-border)] bg-role-order-bg text-role-order',
      icon: (ref) => <CrownIcon ref={ref} size={18} />,
      title: t('landing.step2Title'),
      desc: t('landing.step2Desc'),
    },
    {
      num: '03',
      toneClass: 'border-[var(--role-cook-border)] bg-role-cook-bg text-role-cook',
      icon: (ref) => <FlameIcon ref={ref} size={18} />,
      title: t('landing.step3Title'),
      desc: t('landing.step3Desc'),
    },
  ];

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-hairline-soft bg-[var(--bg-glass)] backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between gap-3 px-4 sm:px-6">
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

            <Link to={primaryHref}>
              <Button variant="primary" size="sm">
                {setupNeeded ? t('setup.next') : t('landing.loginBtn')}
              </Button>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-4 pb-16 pt-12 sm:px-6 sm:pb-24 sm:pt-18">
        {/* Hero */}
        <section className="mx-auto max-w-2xl text-center">
          <m.div {...stage(0)} className="mb-5 flex justify-center">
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
            {...stage(0.08)}
            className="text-[clamp(2.125rem,1.4rem+3vw,3rem)] font-bold leading-[1.12] tracking-[-0.028em] text-ink"
          >
            {t('landing.heroLine1')}
            <br />
            <span className="text-brand-text">{t('landing.heroLine2')}</span>
          </m.h1>

          <m.p
            {...stage(0.16)}
            className="mx-auto mt-4 max-w-xl text-[16px] leading-relaxed text-ink-secondary sm:text-[17px]"
          >
            {t('landing.subtitle')}
          </m.p>

          <m.div
            {...stage(0.24)}
            className="mt-7 flex flex-wrap items-center justify-center gap-3"
          >
            <Link to={primaryHref}>
              <Button
                variant="primary"
                size="lg"
                trailingIcon={<ChevronRightIcon size={17} />}
              >
                {primaryLabel}
              </Button>
            </Link>
            <a href="#features">
              <Button variant="secondary" size="lg">
                {t('landing.learnMore')}
              </Button>
            </a>
          </m.div>

          {/* Compact Technical / Capability Strip */}
          <m.div
            {...stage(0.32)}
            className="gc-wrap-balance mt-8 justify-center gap-2"
          >
            {pills.map((pill) => (
              <span
                key={pill}
                className="inline-flex items-center rounded-full border border-hairline bg-surface px-3 py-1 font-mono text-[11px] font-medium text-ink-secondary shadow-[var(--shadow-card)]"
              >
                {pill}
              </span>
            ))}
          </m.div>
        </section>

        {/* #features Showcase Section */}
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
              className="mt-2 text-[clamp(1.5rem,1.1rem+1.5vw,2rem)] font-bold leading-[1.2] tracking-[-0.022em] text-ink"
            >
              {t('landing.featuresTitle')}
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-ink-secondary sm:text-[15px]">
              {t('landing.featuresSubtitle')}
            </p>
          </div>

          {/* 6 Feature Cards with Subgrid Row Alignment */}
          <div className="mt-9 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((spec, idx) => (
              <FeatureCard key={spec.key} spec={spec} index={idx} />
            ))}
          </div>
        </section>

        {/* 3-Step Workflow Strip */}
        <section
          aria-labelledby="workflow-heading"
          className="mt-14 sm:mt-16"
        >
          <div className="mb-5 flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-mono text-xs font-semibold tracking-[0.08em] text-ink-muted uppercase">
                {t('landing.flowEyebrow')}
              </p>
              <h2
                id="workflow-heading"
                className="mt-1 text-xl font-bold tracking-[-0.02em] text-ink"
              >
                {t('landing.flowTitle')}
              </h2>
            </div>
          </div>

          <Card
            padding="none"
            className="grid grid-cols-1 divide-y divide-hairline sm:grid-cols-3 sm:divide-x sm:divide-y-0"
          >
            {steps.map((step, idx) => (
              <FlowStepCard key={step.num} step={step} index={idx} />
            ))}
          </Card>
        </section>

        {/* Bottom CTA */}
        <section className="mt-12 sm:mt-14">
          <Card
            variant="tonal"
            padding="lg"
            className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-center sm:px-7 sm:py-6"
          >
            <div className="min-w-0">
              <h2 className="text-lg font-bold tracking-[-0.018em] text-ink">
                {t('landing.ctaTitle')}
              </h2>
              <p className="mt-1 text-sm text-ink-secondary">
                {t('landing.ctaDesc')}
              </p>
            </div>
            <Link to={primaryHref} className="shrink-0">
              <Button
                variant="primary"
                size="md"
                trailingIcon={<ChevronRightIcon size={16} />}
              >
                {primaryLabel}
              </Button>
            </Link>
          </Card>
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="border-t border-hairline-soft py-6">
        <p className="mx-auto max-w-4xl px-4 text-center font-mono text-xs text-ink-muted sm:px-6">
          {t('landing.footer')}
        </p>
      </footer>
    </div>
  );
}
