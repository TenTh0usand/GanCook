import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AnimatePresence, m } from 'motion/react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MoonIcon,
  SunIcon,
} from '@/components/icons';
import { BowlMark } from '@/components/illustrations/KitchenArt';
import {
  Button,
  FieldLabel,
  Input,
  PinPad,
  isEnterSubmit,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { DURATIONS, EASINGS, useLiveReducedMotion } from '@/lib/motion';

export default function SetupPage() {
  const { loading, setupNeeded, user, refreshBootstrap, isDark, toggleDarkLight } = useApp();
  const { locale, toggleLocale, t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const reduce = useLiveReducedMotion();

  const [step, setStep] = useState<1 | 2>(1);
  const [familyName, setFamilyName] = useState('');
  const [name, setName] = useState('');
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [pinErr, setPinErr] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  if (!loading && !setupNeeded) {
    return <Navigate to={user ? '/home' : '/login'} replace />;
  }

  const goStep2 = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameErr(t('setup.errName'));
      return;
    }
    if (Array.from(trimmed).length > 12) {
      setNameErr(t('err.nameTooLong'));
      return;
    }
    setNameErr(null);
    setPin('');
    setPinErr(null);
    setStep(2);
  };

  const handlePinComplete = async (completedPin: string) => {
    if (submitting) return;
    setSubmitting(true);
    setPinErr(null);
    try {
      await api.auth.setup({
        familyName: familyName.trim() || undefined,
        name: name.trim(),
        pin: completedPin,
      });
      await refreshBootstrap();
      toast.success(t('setup.welcome'));
      navigate('/home', { replace: true });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      setPinErr(msg);
      setPin('');
      setShakeKey((k) => k + 1);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      <header className="mx-auto flex h-14 w-full max-w-[402px] items-center justify-between px-5">
        <Link
          to="/"
          className="inline-flex items-center gap-1 text-[14px] text-ink-muted transition-colors hover:text-ink"
        >
          <ChevronLeftIcon size={17} strokeWidth={2} />
          <span>{t('login.backHome')}</span>
        </Link>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleLocale}
            className="inline-flex h-9 cursor-pointer items-center justify-center rounded-full px-2.5 text-[13px] font-medium text-ink-muted hover:bg-surface-muted hover:text-ink"
          >
            {locale === 'zh' ? 'EN' : '中文'}
          </button>
          <button
            type="button"
            onClick={toggleDarkLight}
            aria-label={isDark ? t('me.schemeLight') : t('me.schemeDark')}
            className="group/thm inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-surface-muted hover:text-ink"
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
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[402px] flex-1 flex-col justify-center px-5 pb-12">
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 inline-flex">
            <BowlMark size={40} />
          </div>
          <p className="text-[13px] font-medium text-brand-text">
            {t('setup.stepBadge', { n: step })}
          </p>
          <h1 className="mt-1.5 text-[28px] font-bold leading-[36px] tracking-[-0.03em] text-ink">
            {t('setup.welcome')}
          </h1>
          <p className="mt-1.5 text-[14px] text-ink-muted">
            {step === 1 ? t('setup.step1') : t('setup.step2')}
          </p>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {step === 1 ? (
            <m.div
              key="step-1"
              initial={reduce ? { opacity: 0 } : { opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, x: -10 }}
              transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
              className="space-y-4"
            >
              <div>
                <FieldLabel htmlFor="setup-family">{t('setup.familyName')}</FieldLabel>
                <Input
                  id="setup-family"
                  value={familyName}
                  maxLength={20}
                  placeholder={t('setup.familyNamePh')}
                  onChange={(e) => setFamilyName(e.target.value)}
                  onKeyDown={(e) => {
                    if (isEnterSubmit(e)) {
                      document.getElementById('setup-name')?.focus();
                    }
                  }}
                />
              </div>

              <div>
                <FieldLabel htmlFor="setup-name">{t('setup.yourName')}</FieldLabel>
                <Input
                  id="setup-name"
                  value={name}
                  maxLength={12}
                  required
                  placeholder={t('setup.yourNamePh')}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (nameErr) setNameErr(null);
                  }}
                  onKeyDown={(e) => {
                    if (isEnterSubmit(e)) goStep2();
                  }}
                />
                {nameErr && (
                  <p className="mt-1.5 text-[13px] font-medium text-danger">{nameErr}</p>
                )}
              </div>

              <div className="pt-2">
                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  trailingIcon={<ChevronRightIcon size={17} />}
                  onClick={goStep2}
                >
                  {t('setup.next')}
                </Button>
              </div>
            </m.div>
          ) : (
            <m.div
              key="step-2"
              initial={reduce ? { opacity: 0 } : { opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, x: 10 }}
              transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
              className="space-y-5"
            >
              <div className="flex items-center justify-between rounded-[15px] bg-surface-muted px-4 py-3 text-[15px]">
                <span className="truncate font-semibold text-ink">
                  {familyName.trim() || '我家'} · {name.trim()}
                </span>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setStep(1)}
                  className="shrink-0 cursor-pointer text-[13px] font-medium text-brand-text"
                >
                  {t('setup.prev')}
                </button>
              </div>

              <PinPad
                value={pin}
                onChange={setPin}
                onComplete={handlePinComplete}
                disabled={submitting}
                error={pinErr}
                shakeKey={shakeKey}
                label={submitting ? t('setup.creating') : t('setup.step2')}
              />
            </m.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
