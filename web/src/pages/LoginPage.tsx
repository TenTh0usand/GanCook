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
  Avatar,
  Button,
  FieldLabel,
  Input,
  PinPad,
  Segmented,
  isEnterSubmit,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/format';
import { DURATIONS, EASINGS, useLiveReducedMotion } from '@/lib/motion';
import type { UserSummary } from '@/lib/types';

export default function LoginPage() {
  const {
    loading,
    setupNeeded,
    user,
    members,
    familyName,
    registrationOpen,
    hasJoinCode,
    refreshBootstrap,
    isDark,
    toggleDarkLight,
  } = useApp();
  const { locale, toggleLocale, t } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const reduce = useLiveReducedMotion();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [selectedUser, setSelectedUser] = useState<UserSummary | null>(null);
  const [pin, setPin] = useState('');
  const [pinErr, setPinErr] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  const [regStep, setRegStep] = useState<1 | 2>(1);
  const [regName, setRegName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [regErr, setRegErr] = useState<string | null>(null);

  if (!loading && setupNeeded) {
    return <Navigate to="/setup" replace />;
  }
  if (!loading && user) {
    return <Navigate to="/home" replace />;
  }

  const switchMode = (next: 'login' | 'register') => {
    setMode(next);
    setPin('');
    setPinErr(null);
    setRegErr(null);
    setRegStep(1);
  };

  const handleLoginPin = async (completedPin: string) => {
    if (!selectedUser || submitting) return;
    setSubmitting(true);
    setPinErr(null);
    try {
      await api.auth.login({ name: selectedUser.name, pin: completedPin });
      await refreshBootstrap();
      navigate('/home', { replace: true });
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.message : t('err.badCredentials');
      setPinErr(msg);
      setPin('');
      setShakeKey((k) => k + 1);
    } finally {
      setSubmitting(false);
    }
  };

  const goRegStep2 = () => {
    const trimmed = regName.trim();
    if (!trimmed) {
      setRegErr(t('login.errName'));
      return;
    }
    if (Array.from(trimmed).length > 12) {
      setRegErr(t('err.nameTooLong'));
      return;
    }
    setRegErr(null);
    setPin('');
    setPinErr(null);
    setRegStep(2);
  };

  const handleRegisterPin = async (completedPin: string) => {
    if (submitting) return;
    setSubmitting(true);
    setPinErr(null);
    try {
      await api.auth.register({
        name: regName.trim(),
        pin: completedPin,
        joinCode: joinCode.trim() || undefined,
      });
      await refreshBootstrap();
      toast.success(t('home.hi', { name: regName.trim() }));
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

  const memberGridClass =
    members.length === 1
      ? 'grid-cols-1 max-w-[164px] mx-auto'
      : members.length === 2
        ? 'grid-cols-2 max-w-[280px] mx-auto'
        : 'grid-cols-3';

  return (
    <div className="flex min-h-dvh flex-col bg-canvas text-ink">
      {/* Quiet Top Bar */}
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
        {/* Clean Brand Header */}
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 inline-flex">
            <BowlMark size={40} />
          </div>
          <h1 className="text-[28px] font-bold leading-[36px] tracking-[-0.03em] text-ink">
            {familyName || 'GanCook'}
          </h1>
          <p className="mt-1.5 text-[14px] text-ink-muted">
            {mode === 'login' ? t('login.subLogin') : t('login.subRegister')}
          </p>
        </div>

        {/* Segmented Login / Register */}
        {registrationOpen && (
          <div className="mb-7">
            <Segmented
              value={mode}
              onChange={switchMode}
              layoutId="login-mode-pill"
              ariaLabel={t('login.login')}
              options={[
                { value: 'login', label: t('login.login') },
                { value: 'register', label: t('login.register') },
              ]}
            />
          </div>
        )}

        {/* Cardless Auth Flow directly on Paper Canvas */}
        <AnimatePresence mode="wait" initial={false}>
          {mode === 'login' ? (
            selectedUser ? (
              <m.div
                key="login-pin"
                initial={reduce ? { opacity: 0 } : { opacity: 0, x: 10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, x: 10 }}
                transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
                className="space-y-6"
              >
                <div className="flex items-center justify-between gap-3 rounded-[18px] bg-surface-muted px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar
                      name={selectedUser.name}
                      avatarPath={selectedUser.avatarPath}
                      size="md"
                    />
                    <div className="min-w-0">
                      <div className="truncate text-[16px] font-semibold text-ink">
                        {selectedUser.name}
                      </div>
                      {selectedUser.isAdmin && (
                        <span className="text-[12px] text-ink-muted">
                          {t('me.admin')}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setSelectedUser(null);
                      setPin('');
                      setPinErr(null);
                    }}
                    className="cursor-pointer text-[14px] font-medium text-brand-text"
                  >
                    {t('login.switchUser')}
                  </button>
                </div>

                <PinPad
                  value={pin}
                  onChange={setPin}
                  onComplete={handleLoginPin}
                  disabled={submitting}
                  error={pinErr}
                  shakeKey={shakeKey}
                  label={submitting ? t('common.wait') : t('login.enterPin')}
                />
              </m.div>
            ) : (
              <m.div
                key="login-grid"
                initial={reduce ? { opacity: 0 } : { opacity: 0, x: -10 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, x: -10 }}
                transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
              >
                {members.length === 0 ? (
                  <p className="py-8 text-center text-[14px] text-ink-muted">
                    {t('login.noMembers')}
                  </p>
                ) : (
                  <div className={cn('grid gap-3', memberGridClass)}>
                    {members.map((member) => (
                      <button
                        key={member.id}
                        type="button"
                        onClick={() => {
                          setSelectedUser(member);
                          setPin('');
                          setPinErr(null);
                        }}
                        className="flex cursor-pointer flex-col items-center gap-2.5 rounded-[20px] bg-surface-muted/75 px-3 py-5 text-center transition-[background-color,transform] duration-150 ease-[var(--ease-out)] hover:bg-surface-muted active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
                      >
                        <div className="relative">
                          <Avatar
                            name={member.name}
                            avatarPath={member.avatarPath}
                            size="lg"
                          />
                          {member.isAdmin && (
                            <span
                              title={t('me.admin')}
                              className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-canvas bg-brand-indicator"
                            />
                          )}
                        </div>
                        <span className="w-full truncate text-[15px] font-semibold text-ink">
                          {member.name}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </m.div>
            )
          ) : regStep === 1 ? (
            <m.div
              key="reg-step-1"
              initial={reduce ? { opacity: 0 } : { opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, x: -10 }}
              transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
              className="space-y-4"
            >
              <div>
                <FieldLabel htmlFor="reg-name">{t('login.nickname')}</FieldLabel>
                <Input
                  id="reg-name"
                  value={regName}
                  maxLength={12}
                  required
                  placeholder={t('setup.yourNamePh')}
                  onChange={(e) => {
                    setRegName(e.target.value);
                    if (regErr) setRegErr(null);
                  }}
                  onKeyDown={(e) => {
                    if (isEnterSubmit(e)) {
                      if (hasJoinCode) {
                        document.getElementById('reg-join-code')?.focus();
                      } else {
                        goRegStep2();
                      }
                    }
                  }}
                />
              </div>

              {hasJoinCode && (
                <div>
                  <FieldLabel htmlFor="reg-join-code">
                    {t('login.joinCode')}
                  </FieldLabel>
                  <Input
                    id="reg-join-code"
                    value={joinCode}
                    placeholder={t('login.joinCode')}
                    onChange={(e) => setJoinCode(e.target.value)}
                    onKeyDown={(e) => {
                      if (isEnterSubmit(e)) goRegStep2();
                    }}
                  />
                </div>
              )}

              {regErr && (
                <p className="text-[13px] font-medium text-danger">{regErr}</p>
              )}

              <Button
                variant="primary"
                size="lg"
                fullWidth
                trailingIcon={<ChevronRightIcon size={17} />}
                onClick={goRegStep2}
              >
                {t('setup.next')}
              </Button>
            </m.div>
          ) : (
            <m.div
              key="reg-step-2"
              initial={reduce ? { opacity: 0 } : { opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, x: 10 }}
              transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
              className="space-y-5"
            >
              <div className="flex items-center justify-between rounded-[15px] bg-surface-muted px-4 py-3 text-[15px]">
                <span className="truncate font-semibold text-ink">
                  {regName.trim()}
                </span>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setRegStep(1)}
                  className="shrink-0 cursor-pointer text-[13px] font-medium text-brand-text"
                >
                  {t('setup.prev')}
                </button>
              </div>

              <PinPad
                value={pin}
                onChange={setPin}
                onComplete={handleRegisterPin}
                disabled={submitting}
                error={pinErr}
                shakeKey={shakeKey}
                label={submitting ? t('common.submitting') : t('login.setPin')}
              />
            </m.div>
          )}
        </AnimatePresence>
      </main>
    </div>
  );
}
