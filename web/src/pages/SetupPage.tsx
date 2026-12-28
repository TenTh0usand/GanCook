import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MoonIcon,
  SparklesIcon,
  SunIcon,
} from '@/components/icons';
import {
  Badge,
  Button,
  Card,
  FieldLabel,
  Input,
  PinPad,
  isEnterSubmit,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { DURATIONS, EASINGS } from '@/lib/motion';

export default function SetupPage() {
  const { loading, setupNeeded, user, refreshBootstrap, isDark, toggleDarkLight } = useApp();
  const { locale, toggleLocale, t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const reduce = useReducedMotion();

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
      const msg =
        err instanceof ApiError
          ? err.message
          : t('err.network');
      setPinErr(msg);
      setPin('');
      setShakeKey((k) => k + 1);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      {/* Compact Header */}
      <header className="mx-auto flex h-14 w-full max-w-md items-center justify-between px-4">
        <Link
          to="/"
          className="inline-flex items-center gap-1 rounded-full px-2 py-1.5 text-sm font-medium text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink"
        >
          <ChevronLeftIcon size={18} />
          <span>{t('login.backHome')}</span>
        </Link>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={toggleLocale}
            className="inline-flex h-9 cursor-pointer items-center justify-center rounded-full px-2.5 font-mono text-xs font-semibold text-ink-secondary hover:bg-surface-muted hover:text-ink"
          >
            {locale === 'zh' ? 'EN' : '中文'}
          </button>
          <button
            type="button"
            onClick={toggleDarkLight}
            aria-label={isDark ? t('me.schemeLight') : t('me.schemeDark')}
            className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full text-ink-secondary hover:bg-surface-muted hover:text-ink"
          >
            {isDark ? <SunIcon size={18} /> : <MoonIcon size={18} />}
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 pb-10">
        <div className="mb-6 text-center">
          <img
            src="/logo.webp"
            alt="GanCook"
            width={52}
            height={52}
            className="mx-auto mb-3.5 size-13 rounded-2xl object-cover shadow-[var(--shadow-elev-1)] outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
          />
          <div className="mb-2 flex justify-center">
            <Badge tone="brand" icon={<SparklesIcon size={12} />}>
              {t('setup.stepBadge', { n: step })}
            </Badge>
          </div>
          <h1 className="text-[24px] font-bold tracking-[-0.02em] text-ink">
            {t('setup.welcome')}
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            {step === 1 ? t('setup.step1') : t('setup.step2')}
          </p>
        </div>

        <Card padding="lg" className="overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            {step === 1 ? (
              <m.div
                key="step-1"
                initial={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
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
                    <p className="mt-1.5 text-xs font-medium text-danger">{nameErr}</p>
                  )}
                </div>

                <Button
                  variant="primary"
                  size="lg"
                  fullWidth
                  trailingIcon={<ChevronRightIcon size={17} />}
                  onClick={goStep2}
                >
                  {t('setup.next')}
                </Button>
              </m.div>
            ) : (
              <m.div
                key="step-2"
                initial={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
                transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
                className="space-y-4"
              >
                <div className="flex items-center justify-between rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm">
                  <span className="truncate font-semibold text-ink">
                    {familyName.trim() || '我家'} · {name.trim()}
                  </span>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setStep(1)}
                    className="shrink-0 cursor-pointer text-xs font-semibold text-brand-text hover:underline"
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
        </Card>
      </main>
    </div>
  );
}
