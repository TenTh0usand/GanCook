import React, { useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AnimatePresence, m, useReducedMotion } from 'motion/react';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MoonIcon,
  SunIcon,
} from '@/components/icons';
import {
  Avatar,
  Badge,
  Button,
  Card,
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
import { DURATIONS, EASINGS } from '@/lib/motion';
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
  const reduce = useReducedMotion();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [selectedUser, setSelectedUser] = useState<UserSummary | null>(null);
  const [pin, setPin] = useState('');
  const [pinErr, setPinErr] = useState<string | null>(null);
  const [shakeKey, setShakeKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);

  // Register state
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
      ? 'grid-cols-1 max-w-[160px] mx-auto'
      : members.length === 2
        ? 'grid-cols-2 max-w-[260px] mx-auto'
        : 'grid-cols-3';

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-clip bg-canvas text-ink">
      {/* Mirrored Atmospheric Dot-Grid + Warm Halo */}
      <div
        aria-hidden="true"
        className="gc-dot-grid pointer-events-none absolute inset-x-0 top-0 h-[360px]"
      />
      <div
        aria-hidden="true"
        className="gc-hero-glow pointer-events-none absolute inset-x-0 top-0 h-[340px]"
      />

      {/* Compact Header */}
      <header className="relative z-10 mx-auto flex h-14 w-full max-w-md items-center justify-between px-4">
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

      <main className="relative z-10 mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 pb-10">
        {/* Title */}
        <div className="mb-5 text-center">
          <img
            src="/logo.webp"
            alt="GanCook"
            width={48}
            height={48}
            className="mx-auto mb-3 size-12 rounded-2xl object-cover shadow-[var(--shadow-elev-1)] outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
          />
          <h1 className="text-balance text-[22px] font-bold tracking-[-0.02em] text-ink">
            {t('login.title', { family: familyName })}
          </h1>
          <p className="mt-1 text-balance text-sm text-ink-secondary">
            {mode === 'login' ? t('login.subLogin') : t('login.subRegister')}
          </p>
        </div>

        {/* Segmented Login / Register */}
        {registrationOpen && (
          <div className="mb-4">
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

        {/* Concentric Bezel Auth Card */}
        <div className="gc-stage-bezel rounded-[26px] p-1.5">
          <Card padding="lg" className="overflow-hidden rounded-[20px]">
            <AnimatePresence mode="wait" initial={false}>
              {mode === 'login' ? (
                selectedUser ? (
                  <m.div
                    key="login-pin"
                    initial={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
                    transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
                    className="space-y-4"
                  >
                    <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface-muted px-3.5 py-2.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar
                          name={selectedUser.name}
                          avatarPath={selectedUser.avatarPath}
                          size="md"
                        />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-ink">
                            {selectedUser.name}
                          </div>
                          {selectedUser.isAdmin && (
                            <Badge tone="brand" size="xs" className="mt-0.5">
                              {t('me.admin')}
                            </Badge>
                          )}
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={submitting}
                        onClick={() => {
                          setSelectedUser(null);
                          setPin('');
                          setPinErr(null);
                        }}
                      >
                        {t('login.switchUser')}
                      </Button>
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
                    initial={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
                    transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
                  >
                    {members.length === 0 ? (
                      <div className="py-6 text-center text-sm text-ink-muted">
                        {t('login.noMembers')}
                      </div>
                    ) : (
                      <div className="space-y-3.5">
                        <div className="flex justify-center">
                          <span className="gc-micro-chip inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums">
                            {t('login.memberCount', { n: members.length })}
                          </span>
                        </div>
                        <div className={cn('grid gap-2.5', memberGridClass)}>
                          {members.map((member) => (
                            <button
                              key={member.id}
                              type="button"
                              onClick={() => {
                                setSelectedUser(member);
                                setPin('');
                                setPinErr(null);
                              }}
                              className="gc-lift group flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-hairline bg-surface px-2.5 py-4 text-center transition-[transform,border-color,background-color,box-shadow] duration-150 ease-[var(--ease-out)] hover:border-brand-wash-border hover:bg-surface-hover hover:shadow-[var(--shadow-elev-hover)] active:scale-[0.96] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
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
                                    className="absolute -bottom-0.5 -right-0.5 size-3.5 rounded-full border-2 border-surface bg-brand"
                                  />
                                )}
                              </div>
                              <span className="w-full truncate text-xs font-semibold text-ink">
                                {member.name}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </m.div>
                )
              ) : regStep === 1 ? (
                <m.div
                  key="reg-step-1"
                  initial={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, x: -12 }}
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
                    <p className="text-xs font-medium text-danger">{regErr}</p>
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
                  initial={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={reduce ? { opacity: 0 } : { opacity: 0, x: 12 }}
                  transition={{ duration: DURATIONS.fast, ease: EASINGS.out }}
                  className="space-y-4"
                >
                  <div className="flex items-center justify-between rounded-xl bg-surface-muted px-3.5 py-2.5 text-sm">
                    <span className="truncate font-semibold text-ink">
                      {regName.trim()}
                    </span>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => setRegStep(1)}
                      className="shrink-0 cursor-pointer text-xs font-semibold text-brand-text hover:underline"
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
          </Card>
        </div>
      </main>
    </div>
  );
}
