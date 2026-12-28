import React, { useRef } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { m, useReducedMotion } from 'motion/react';
import {
  CameraIcon,
  ChartBarBigIcon,
  ChevronRightIcon,
  MoonIcon,
  SparklesIcon,
  SunIcon,
  UtensilsIcon,
  type AnimatedIconHandle,
} from '@/components/icons';
import { Badge, Button, Card } from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { DURATIONS, EASINGS } from '@/lib/motion';

function FeatureCard({
  icon,
  iconToneClass,
  title,
  desc,
  delay,
}: {
  icon: (ref: React.RefObject<AnimatedIconHandle | null>) => React.ReactNode;
  iconToneClass: string;
  title: string;
  desc: string;
  delay: number;
}) {
  const iconRef = useRef<AnimatedIconHandle>(null);
  const reduce = useReducedMotion();

  return (
    <m.div
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, filter: 'blur(4px)' }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, filter: 'blur(0px)' }}
      transition={{ duration: DURATIONS.base, delay, ease: EASINGS.out }}
    >
      <Card
        interactive
        onPointerEnter={() => iconRef.current?.startAnimation()}
        className="h-full p-5"
      >
        <div
          className={`mb-3.5 inline-flex size-10 items-center justify-center rounded-xl border ${iconToneClass}`}
        >
          {icon(iconRef)}
        </div>
        <h2 className="text-[16px] font-semibold tracking-[-0.015em] text-ink">
          {title}
        </h2>
        <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">{desc}</p>
      </Card>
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

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-hairline-soft bg-[var(--bg-glass)] backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between gap-3 px-4">
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 text-[15px] font-bold tracking-[-0.015em] text-ink"
          >
            <img
              src="/logo.webp"
              alt="GanCook"
              width={28}
              height={28}
              className="size-7 rounded-lg object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
            />
            <span>{setupNeeded ? 'GanCook' : familyName}</span>
          </Link>

          <div className="flex items-center gap-1.5">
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
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-12 sm:py-16">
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
            className="text-[36px] font-bold leading-[1.12] tracking-[-0.028em] text-ink sm:text-[46px]"
          >
            {t('landing.heroLine1')}
            <br />
            <span className="text-brand-text">{t('landing.heroLine2')}</span>
          </m.h1>

          <m.p
            {...stage(0.16)}
            className="mx-auto mt-4 max-w-lg text-[16px] leading-relaxed text-ink-secondary sm:text-[17px]"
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
        </section>

        {/* 3 Compact Hairline Feature Cards */}
        <section
          id="features"
          className="mt-14 grid grid-cols-1 gap-3.5 sm:mt-16 sm:grid-cols-3"
        >
          <FeatureCard
            icon={(ref) => <UtensilsIcon ref={ref} size={20} />}
            iconToneClass="border-brand-wash-border bg-brand-wash text-brand-wash-fg"
            title={t('landing.feat1Title')}
            desc={t('landing.feat1Desc')}
            delay={0.28}
          />
          <FeatureCard
            icon={(ref) => <CameraIcon ref={ref} size={20} />}
            iconToneClass="border-[var(--role-order-border)] bg-role-order-bg text-role-order"
            title={t('landing.feat2Title')}
            desc={t('landing.feat2Desc')}
            delay={0.36}
          />
          <FeatureCard
            icon={(ref) => <ChartBarBigIcon ref={ref} size={20} />}
            iconToneClass="border-[var(--role-cook-border)] bg-role-cook-bg text-role-cook"
            title={t('landing.feat3Title')}
            desc={t('landing.feat3Desc')}
            delay={0.44}
          />
        </section>
      </main>

      {/* Minimal Footer */}
      <footer className="border-t border-hairline-soft py-6">
        <p className="mx-auto max-w-3xl px-4 text-center font-mono text-xs text-ink-muted">
          {t('landing.footer')}
        </p>
      </footer>
    </div>
  );
}
