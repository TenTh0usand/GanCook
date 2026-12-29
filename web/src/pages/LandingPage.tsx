import React from 'react';
import { Link, Navigate } from 'react-router-dom';
import { AnimatePresence, m } from 'motion/react';
import {
  ArrowRightIcon,
  CameraIcon,
  ChartBarBigIcon,
  KeyIcon,
  MoonIcon,
  RadarIcon,
  StoreIcon,
  SunIcon,
  UtensilsIcon,
  useIconHover,
} from '@/components/icons';
import { BowlMark, RiceBowlArt } from '@/components/illustrations/KitchenArt';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';

export default function LandingPage() {
  const { loading, user, setupNeeded, familyName, isDark, toggleDarkLight } = useApp();
  const { locale, toggleLocale, t } = useI18n();
  const reduce = useLiveReducedMotion();
  const heroArrow = useIconHover<HTMLAnchorElement>();

  if (!loading && user) {
    return <Navigate to="/home" replace />;
  }

  const primaryHref = setupNeeded ? '/setup' : '/login';
  const primaryLabel = setupNeeded ? t('landing.startSetup') : t('landing.enterKitchen');

  const features = [
    {
      key: 'feat1',
      icon: <UtensilsIcon size={20} strokeWidth={1.75} />,
      title: t('landing.feat1Title'),
      desc: t('landing.feat1Desc'),
    },
    {
      key: 'feat2',
      icon: <StoreIcon size={20} strokeWidth={1.75} />,
      title: t('landing.feat2Title'),
      desc: t('landing.feat2Desc'),
    },
    {
      key: 'feat3',
      icon: <CameraIcon size={20} strokeWidth={1.75} />,
      title: t('landing.feat3Title'),
      desc: t('landing.feat3Desc'),
    },
    {
      key: 'feat4',
      icon: <RadarIcon size={20} strokeWidth={1.75} />,
      title: t('landing.feat4Title'),
      desc: t('landing.feat4Desc'),
    },
    {
      key: 'feat5',
      icon: <ChartBarBigIcon size={20} strokeWidth={1.75} />,
      title: t('landing.feat5Title'),
      desc: t('landing.feat5Desc'),
    },
    {
      key: 'feat6',
      icon: <KeyIcon size={20} strokeWidth={1.75} />,
      title: t('landing.feat6Title'),
      desc: t('landing.feat6Desc'),
    },
  ];

  const steps = [
    { num: '01', title: t('landing.step1Title'), desc: t('landing.step1Desc') },
    { num: '02', title: t('landing.step2Title'), desc: t('landing.step2Desc') },
    { num: '03', title: t('landing.step3Title'), desc: t('landing.step3Desc') },
  ];

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      {/* Minimal Sticky Header */}
      <header className="sticky top-0 z-30 border-b border-hairline bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[920px] items-center justify-between gap-4 px-5 sm:px-8">
          <Link
            to="/"
            className="inline-flex items-center gap-2.5 text-[18px] font-bold tracking-[-0.03em] text-ink"
          >
            <BowlMark size={28} />
            <span>{setupNeeded ? 'GanCook' : familyName}</span>
          </Link>

          <div className="flex items-center gap-2">
            <a
              href="#features"
              className="hidden h-9 items-center px-3 text-[14px] text-ink-muted transition-colors hover:text-ink sm:inline-flex"
            >
              {locale === 'en' ? 'Features' : '功能一览'}
            </a>

            <button
              type="button"
              onClick={toggleLocale}
              aria-label={t('me.language')}
              className="inline-flex h-9 cursor-pointer items-center justify-center rounded-full px-2.5 text-[13px] font-medium text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
            >
              {locale === 'zh' ? 'EN' : '中文'}
            </button>

            <button
              type="button"
              onClick={toggleDarkLight}
              aria-label={isDark ? t('me.schemeLight') : t('me.schemeDark')}
              className="group/thm inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-surface-muted hover:text-ink"
            >
              <span
                data-press-inner="true"
                className="inline-flex items-center justify-center transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/thm:scale-[0.94] motion-reduce:group-active/thm:scale-100"
              >
                <AnimatePresence mode="wait" initial={false}>
                  <m.span
                    key={isDark ? 'sun' : 'moon'}
                    initial={reduce ? false : { opacity: 0, rotate: -24, scale: 0.8 }}
                    animate={{ opacity: 1, rotate: 0, scale: 1 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, rotate: 24, scale: 0.8 }}
                    transition={reduce ? { duration: 0.08 } : { duration: 0.15, ease: EASINGS.out }}
                    className="inline-flex items-center justify-center"
                  >
                    {isDark ? <SunIcon size={18} active /> : <MoonIcon size={18} active />}
                  </m.span>
                </AnimatePresence>
              </span>
            </button>

            <Link
              to={primaryHref}
              className="inline-flex h-9 items-center rounded-full bg-action px-4 text-[14px] font-semibold text-action-fg transition-transform duration-150 hover:bg-action-hover active:scale-[0.97]"
            >
              {setupNeeded ? t('setup.next') : t('landing.loginBtn')}
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[920px] flex-1 px-5 pt-14 pb-20 sm:px-8 sm:pt-20">
        {/* Hero: Pure Content-First Hierarchy & Single Primary Action */}
        <section className="max-w-[600px]">
          <p className="text-[14px] font-medium text-brand-text">
            {t('landing.badge')}
          </p>

          <h1 className="mt-3 text-[clamp(2.25rem,1.6rem+2.8vw,3.125rem)] font-bold leading-[1.15] tracking-[-0.035em] text-ink">
            {t('landing.heroLine1')}
            <br />
            <span className="text-brand-text">{t('landing.heroLine2')}</span>
          </h1>

          <p className="mt-4 max-w-[520px] text-[16px] leading-[1.6] text-ink-muted">
            {t('landing.subtitle')}
          </p>

          <div className="mt-8 flex flex-wrap items-center gap-5">
            <Link
              to={primaryHref}
              {...heroArrow.activationProps}
              className="group/cta inline-flex min-h-[48px] items-center rounded-full bg-action px-6 text-[16px] font-semibold text-action-fg transition-colors duration-150 hover:bg-action-hover"
            >
              <span
                data-press-inner="true"
                className="inline-flex items-center gap-2 transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/cta:scale-[0.96] motion-reduce:group-active/cta:scale-100"
              >
                <span>{primaryLabel}</span>
                <ArrowRightIcon ref={heroArrow.ref} size={16} strokeWidth={2.2} />
              </span>
            </Link>

            <a
              href="#features"
              className="inline-flex min-h-[44px] items-center text-[15px] font-medium text-ink-muted transition-colors hover:text-ink"
            >
              {t('landing.learnMore')}
            </a>
          </div>
        </section>

        {/* Warm Editorial Table Banner (Echoes HomePage shots/03.png — zero SaaS chrome) */}
        <section className="relative mt-12 overflow-hidden rounded-[26px] bg-[var(--hero-art-bg)] px-6 py-8 text-[var(--hero-art-ink)] sm:mt-14 sm:px-10 sm:py-10">
          <RiceBowlArt className="pointer-events-none absolute -right-4 bottom-3 w-[178px] opacity-90 sm:right-6 sm:bottom-4 sm:w-[232px]" />
          <div className="relative z-10 max-w-[380px]">
            <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[var(--hero-art-flag)]">
              <i
                aria-hidden="true"
                className="inline-block size-[7px] rounded-full bg-[var(--hero-art-dot)]"
              />
              {locale === 'en' ? 'Table first · Private home app' : '餐桌优先 · 像翻一本自家菜单'}
            </span>
            <h2 className="mt-3 text-[24px] font-bold leading-[1.28] tracking-[-0.025em] sm:text-[28px]">
              {locale === 'en'
                ? 'Meals, recipes, prep & photos in one quiet space.'
                : '点菜、备菜、晒图与分工，自然排出次序。'}
            </h2>
            <p className="mt-2.5 text-[14px] leading-[1.65] opacity-80">
              {t('landing.heroHint')}
            </p>
          </div>
        </section>

        {/* #features — Cardless Editorial Grid Separated by Hairlines */}
        <section
          id="features"
          aria-labelledby="features-heading"
          className="mt-16 scroll-mt-20 border-t border-hairline pt-12 sm:mt-20 sm:pt-14"
        >
          <div className="max-w-[540px]">
            <h2
              id="features-heading"
              className="text-[26px] font-bold leading-[1.25] tracking-[-0.025em] text-ink sm:text-[30px]"
            >
              {t('landing.featuresTitle')}
            </h2>
            <p className="mt-2.5 text-[15px] leading-[1.6] text-ink-muted">
              {t('landing.featuresSubtitle')}
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-x-10 gap-y-9 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((feat, idx) => (
              <m.article
                key={feat.key}
                initial={reduce ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={
                  reduce
                    ? { duration: 0 }
                    : {
                        duration: 0.2,
                        delay: Math.min(idx, 5) * 0.02,
                        ease: EASINGS.out,
                      }
                }
                className="border-t border-hairline pt-5"
              >
                <div className="mb-3 text-brand-text">{feat.icon}</div>
                <h3 className="text-[17px] font-semibold leading-[24px] tracking-[-0.015em] text-ink">
                  {feat.title}
                </h3>
                <p className="mt-1.5 text-[14px] leading-[1.6] text-ink-muted">
                  {feat.desc}
                </p>
              </m.article>
            ))}
          </div>
        </section>

        {/* 3-Step Kitchen Rhythm */}
        <section className="mt-16 border-t border-hairline pt-12 sm:mt-20">
          <h2 className="text-[22px] font-bold leading-[28px] tracking-[-0.02em] text-ink">
            {t('landing.flowTitle')}
          </h2>
          <div className="mt-7 grid grid-cols-1 gap-8 sm:grid-cols-3">
            {steps.map((step) => (
              <div key={step.num}>
                <span className="text-[13px] font-semibold text-brand-text">
                  {step.num}
                </span>
                <h3 className="mt-1.5 text-[17px] font-semibold text-ink">
                  {step.title}
                </h3>
                <p className="mt-1.5 text-[14px] leading-[1.6] text-ink-muted">
                  {step.desc}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Quiet Closing Row */}
        <section className="mt-16 flex flex-col items-start justify-between gap-5 border-t border-hairline pt-10 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-[21px] font-bold tracking-[-0.02em] text-ink">
              {t('landing.ctaTitle')}
            </h2>
            <p className="mt-1 text-[14px] text-ink-muted">
              {t('landing.ctaDesc')}
            </p>
          </div>
          <Link
            to={primaryHref}
            className="group/cta2 inline-flex min-h-[46px] shrink-0 items-center rounded-full bg-action px-6 text-[15px] font-semibold text-action-fg transition-colors duration-150 hover:bg-action-hover"
          >
            <span
              data-press-inner="true"
              className="inline-flex items-center gap-2 transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/cta2:scale-[0.96] motion-reduce:group-active/cta2:scale-100"
            >
              <span>{setupNeeded ? t('landing.ctaSetupBtn') : t('landing.ctaBtn')}</span>
              <ArrowRightIcon size={16} strokeWidth={2.2} className="transition-transform duration-150 ease-[var(--ease-out)] group-hover/cta2:translate-x-[2px] motion-reduce:group-hover/cta2:translate-x-0" />
            </span>
          </Link>
        </section>
      </main>

      <footer className="border-t border-hairline py-6">
        <p className="mx-auto max-w-[920px] px-5 text-[13px] text-ink-muted sm:px-8">
          {t('landing.footer')}
        </p>
      </footer>
    </div>
  );
}
