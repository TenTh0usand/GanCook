import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckIcon,
  ChevronRightIcon,
  KeyIcon,
  LogOutIcon,
  MoonIcon,
  SettingsIcon,
  ShieldIcon,
  SunIcon,
  useIconHover,
} from '@/components/icons';
import { PageHeader } from '@/components/AppShell';
import { ApiAccessSection } from '@/components/me/ApiAccessSection';
import { EditProfileSheet } from '@/components/me/EditProfileSheet';
import { TodayDutiesCard } from '@/components/me/TodayDutiesCard';
import {
  Avatar,
  Badge,
  Button,
  Card,
  CardRowButton,
  DialogSheet,
  PinPad,
  Segmented,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/format';
import type {
  AccentTheme,
  ColorSchemePref,
  DutiesData,
  DutyKind,
  Locale,
  MealType,
} from '@/lib/types';

const ACCENT_OPTIONS: ReadonlyArray<{
  value: AccentTheme;
  labelKey: string;
  swatchVar: string;
}> = [
  { value: 'amber', labelKey: 'me.themeAmber', swatchVar: 'var(--gc-amber-400)' },
  { value: 'green', labelKey: 'me.themeGreen', swatchVar: 'var(--gc-green-400)' },
  { value: 'sky', labelKey: 'me.themeSky', swatchVar: 'var(--gc-blue-400)' },
];

export default function MePage() {
  const navigate = useNavigate();
  const {
    user,
    familyName,
    version,
    setUser,
    refreshBootstrap,
    logout,
    colorScheme,
    setColorScheme,
    accent,
    setAccent,
  } = useApp();
  const { locale, setLocale, t } = useI18n();
  const toast = useToast();

  // Duties state
  const [duties, setDuties] = useState<DutiesData | null>(null);
  const [dutiesLoading, setDutiesLoading] = useState(true);
  const [pendingDutyKey, setPendingDutyKey] = useState<string | null>(null);

  // Edit profile sheet
  const [editProfileOpen, setEditProfileOpen] = useState(false);

  // Change PIN sheet
  const [pinSheetOpen, setPinSheetOpen] = useState(false);
  const [pinStep, setPinStep] = useState<'old' | 'new'>('old');
  const [oldPin, setOldPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [pinErr, setPinErr] = useState<string | null>(null);
  const [pinShakeKey, setPinShakeKey] = useState(0);
  const [pinSubmitting, setPinSubmitting] = useState(false);

  const [loggingOut, setLoggingOut] = useState(false);

  const pinRowHover = useIconHover<HTMLButtonElement>();
  const adminRowHover = useIconHover<HTMLButtonElement>();
  const logoutRowHover = useIconHover<HTMLButtonElement>();

  const loadDuties = useCallback(async () => {
    try {
      const res = await api.duties.get();
      setDuties(res);
    } catch {
      // silent fallback; keep last known duties
    } finally {
      setDutiesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDuties();
  }, [loadDuties]);

  const handleToggleDuty = async (
    date: string,
    slot: MealType,
    kind: DutyKind,
  ) => {
    if (!duties || pendingDutyKey) return;
    const key = `${date}:${slot}:${kind}`;
    setPendingDutyKey(key);

    const isToday = date === duties.today;
    const targetKey = isToday ? 'todaySlots' : 'yesterdaySlots';
    const prevVal = duties[targetKey]?.[slot]?.[kind] ?? false;

    // Optimistic slot update
    setDuties((prev) => {
      if (!prev) return prev;
      const daySlots = prev[targetKey];
      const slotState = daySlots[slot] ?? {
        prep: false,
        cook: false,
        clean: false,
      };
      return {
        ...prev,
        [targetKey]: {
          ...daySlots,
          [slot]: { ...slotState, [kind]: !prevVal },
        },
      };
    });

    try {
      await api.duties.toggle({ date, slot, kind });
      await loadDuties();
    } catch (err) {
      await loadDuties();
      const msg = err instanceof ApiError ? err.message : t('err.network');
      toast.error(msg);
    } finally {
      setPendingDutyKey(null);
    }
  };

  const openChangePin = () => {
    setPinStep('old');
    setOldPin('');
    setNewPin('');
    setPinErr(null);
    setPinSheetOpen(true);
  };

  const handleOldPinComplete = (completed: string) => {
    setOldPin(completed);
    setNewPin('');
    setPinErr(null);
    setPinStep('new');
  };

  const handleNewPinComplete = async (completedNew: string) => {
    if (pinSubmitting) return;
    setPinSubmitting(true);
    setPinErr(null);
    try {
      await api.auth.changePassword({ oldPin, newPin: completedNew });
      toast.success(t('changepw.updated'));
      setPinSheetOpen(false);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      setPinErr(msg);
      setPinShakeKey((k) => k + 1);
      if (err instanceof ApiError && err.code === 'WRONG_OLD_PIN') {
        setPinStep('old');
        setOldPin('');
        setNewPin('');
      } else {
        setNewPin('');
      }
    } finally {
      setPinSubmitting(false);
    }
  };

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  };

  if (!user) return null;

  return (
    <div className="space-y-4">
      <PageHeader title={t('me.title')} subtitle={familyName} />

      {/* Profile Hero Card */}
      <Card
        padding="lg"
        className="shadow-[var(--sheen-top),var(--shadow-elev-1)]"
      >
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setEditProfileOpen(true)}
            aria-label={t('profile.title')}
            className="shrink-0 cursor-pointer rounded-full ring-2 ring-surface transition-transform duration-150 active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
          >
            <Avatar
              name={user.name}
              avatarPath={user.avatarPath}
              size="xl"
              className="shadow-[var(--shadow-elev-1)]"
            />
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-xl font-bold tracking-[-0.02em] text-ink">
                {user.name}
              </h2>
              {user.isAdmin && (
                <Badge tone="brand" size="xs" icon={<ShieldIcon size={11} />}>
                  {t('me.admin')}
                </Badge>
              )}
            </div>
            <p className="mt-0.5 truncate text-xs font-medium text-ink-muted">
              {familyName}
            </p>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setEditProfileOpen(true)}
          >
            {t('profile.title')}
          </Button>
        </div>
      </Card>

      {/* Today / Yesterday Kitchen Duties & 4-Color Counts */}
      <TodayDutiesCard
        data={duties}
        loading={dutiesLoading}
        pendingKey={pendingDutyKey}
        onToggle={(date, slot, kind) => void handleToggleDuty(date, slot, kind)}
      />

      {/* Appearance & Preferences Card */}
      <Card className="space-y-5">
        {/* Color Scheme (Light / Dark / System — zero flash, zero network) */}
        <div className="space-y-2">
          <div className="text-sm font-semibold text-ink">
            {t('me.colorScheme')}
          </div>
          <Segmented<ColorSchemePref>
            value={colorScheme}
            onChange={setColorScheme}
            layoutId="me-scheme-pill"
            ariaLabel={t('me.colorScheme')}
            options={[
              {
                value: 'light',
                label: t('me.schemeLight'),
                icon: <SunIcon size={14} />,
              },
              {
                value: 'dark',
                label: t('me.schemeDark'),
                icon: <MoonIcon size={14} />,
              },
              {
                value: 'system',
                label: t('me.schemeSystem'),
                icon: <SettingsIcon size={14} />,
              },
            ]}
          />
        </div>

        {/* 3 Accent Color Swatch Cards */}
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-sm font-semibold text-ink">
              {t('me.theme')}
            </span>
            <div className="h-px flex-1 bg-hairline-soft" aria-hidden="true" />
            <span className="shrink-0 text-xs text-ink-muted">
              {t('me.themeHint')}
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            {ACCENT_OPTIONS.map((opt) => {
              const active = accent === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setAccent(opt.value)}
                  className={cn(
                    'gc-lift flex min-h-[58px] cursor-pointer select-none flex-col items-center justify-center gap-1.5 rounded-2xl border p-2.5',
                    'transition-[transform,border-color,background-color,box-shadow] duration-150 ease-[var(--ease-out)] active:scale-[0.96]',
                    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                    active
                      ? 'border-brand-strong bg-brand-wash/75 shadow-[var(--sheen-top),var(--shadow-elev-1)]'
                      : 'border-hairline bg-surface shadow-[var(--sheen-top)] hover:border-hairline-strong hover:bg-surface-hover',
                  )}
                >
                  <span
                    className="flex size-6 items-center justify-center rounded-full shadow-inner outline outline-1 -outline-offset-1 outline-black/15"
                    style={{ backgroundColor: opt.swatchVar }}
                  >
                    {active && (
                      <CheckIcon
                        size={13}
                        strokeWidth={2.6}
                        className="text-brand-fg"
                      />
                    )}
                  </span>
                  <span
                    className={cn(
                      'text-xs font-semibold',
                      active ? 'text-brand-wash-fg' : 'text-ink-secondary',
                    )}
                  >
                    {t(opt.labelKey)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Bilingual Instant Switch */}
        <div className="space-y-2">
          <div className="text-sm font-semibold text-ink">{t('me.language')}</div>
          <Segmented<Locale>
            value={locale}
            onChange={setLocale}
            layoutId="me-locale-pill"
            ariaLabel={t('me.language')}
            options={[
              { value: 'zh', label: '中文' },
              { value: 'en', label: 'English' },
            ]}
          />
        </div>
      </Card>

      {/* Personal Scoped API & Agent Access (Self-Serve for Every Member) */}
      <ApiAccessSection />

      {/* Account & Operations Inset Card */}
      <Card variant="inset">
        <CardRowButton onClick={openChangePin} {...pinRowHover.triggerProps}>
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] border border-hairline bg-surface-muted/85 text-ink-secondary shadow-[var(--sheen-top)]">
              <KeyIcon ref={pinRowHover.ref} size={17} duotone />
            </span>
            <span className="text-sm font-semibold text-ink">
              {t('me.changePassword')}
            </span>
          </div>
          <ChevronRightIcon size={17} className="text-ink-subtle" />
        </CardRowButton>

        {user.isAdmin && (
          <CardRowButton
            onClick={() => navigate('/admin')}
            {...adminRowHover.triggerProps}
          >
            <div className="flex items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] border border-brand-wash-border bg-brand-wash text-brand-text shadow-[var(--sheen-top)]">
                <ShieldIcon ref={adminRowHover.ref} size={17} />
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-ink">
                  {t('me.familyAdmin')}
                </div>
                <div className="text-xs text-ink-muted">
                  {locale === 'zh'
                    ? '成员、分类、定时饭局、R2 存储与 AI 令牌'
                    : 'Members, categories, schedules, R2 storage & API tokens'}
                </div>
              </div>
            </div>
            <ChevronRightIcon size={17} className="text-ink-subtle" />
          </CardRowButton>
        )}

        <CardRowButton
          disabled={loggingOut}
          onClick={() => void handleLogout()}
          className="text-danger hover:bg-danger-bg/60"
          {...logoutRowHover.triggerProps}
        >
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[11px] border border-[var(--tone-danger-border)] bg-danger-bg text-danger shadow-[var(--sheen-top)]">
              <LogOutIcon ref={logoutRowHover.ref} size={17} />
            </span>
            <span className="text-sm font-semibold text-danger">
              {t('me.logout')}
            </span>
          </div>
        </CardRowButton>
      </Card>

      {/* Compact System Info Footer */}
      <Card padding="sm" className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-ink">
              {t('update.title')}
            </span>
            <Badge tone="neutral" size="xs" className="font-mono tabular-nums">
              v{version}
            </Badge>
            <Badge tone="brand" size="xs">
              {t('update.editionBadge')}
            </Badge>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-muted">
            {t('update.edition')}
          </p>
        </div>
      </Card>

      {/* Edit Profile Sheet */}
      <EditProfileSheet
        open={editProfileOpen}
        onClose={() => setEditProfileOpen(false)}
        user={user}
        onUpdated={(updated) => {
          setUser(updated);
          void refreshBootstrap();
        }}
      />

      {/* Change 6-Digit PIN Sheet */}
      <DialogSheet
        open={pinSheetOpen}
        onClose={() => setPinSheetOpen(false)}
        title={t('changepw.title')}
        footer={
          <div className="flex items-center justify-between gap-2">
            {pinStep === 'new' ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={pinSubmitting}
                onClick={() => {
                  setPinStep('old');
                  setOldPin('');
                  setNewPin('');
                  setPinErr(null);
                }}
              >
                {t('setup.prev')}
              </Button>
            ) : (
              <span />
            )}
            <Button
              variant="secondary"
              disabled={pinSubmitting}
              onClick={() => setPinSheetOpen(false)}
            >
              {t('changepw.cancel')}
            </Button>
          </div>
        }
      >
        <div className="py-2">
          {pinStep === 'old' ? (
            <PinPad
              value={oldPin}
              onChange={setOldPin}
              onComplete={handleOldPinComplete}
              error={pinErr}
              shakeKey={pinShakeKey}
              label={t('changepw.old')}
            />
          ) : (
            <PinPad
              value={newPin}
              onChange={setNewPin}
              onComplete={(p) => void handleNewPinComplete(p)}
              disabled={pinSubmitting}
              error={pinErr}
              shakeKey={pinShakeKey}
              label={pinSubmitting ? t('common.submitting') : t('changepw.new')}
            />
          )}
        </div>
      </DialogSheet>
    </div>
  );
}
