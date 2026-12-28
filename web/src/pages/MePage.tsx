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
  { value: 'amber', labelKey: 'me.themeAmber', swatchVar: 'var(--gc-orange-light)' },
  { value: 'green', labelKey: 'me.themeGreen', swatchVar: 'var(--gc-cook-solid)' },
  { value: 'sky', labelKey: 'me.themeSky', swatchVar: 'var(--gc-clean-solid)' },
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

      {/* Profile Header — Flat Surface without Heavy Card Border */}
      <section className="flex items-center gap-4 border-b border-hairline pb-5">
        <button
          type="button"
          onClick={() => setEditProfileOpen(true)}
          aria-label={t('profile.title')}
          className="shrink-0 cursor-pointer rounded-full transition-transform duration-150 active:scale-[0.95] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
        >
          <Avatar
            name={user.name}
            avatarPath={user.avatarPath}
            size="xl"
          />
        </button>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-2">
            <h2 className="truncate text-[21px] font-bold tracking-[-0.02em] text-ink">
              {user.name}
            </h2>
            {user.isAdmin && (
              <span className="text-[13px] font-medium text-brand-text">
                {t('me.admin')}
              </span>
            )}
          </div>
          <p className="mt-0.5 truncate text-[13px] text-ink-muted">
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
      </section>

      {/* Today / Yesterday Kitchen Duties & 4-Color Counts */}
      <TodayDutiesCard
        data={duties}
        loading={dutiesLoading}
        pendingKey={pendingDutyKey}
        onToggle={(date, slot, kind) => void handleToggleDuty(date, slot, kind)}
      />

      {/* Appearance & Preferences — Flat Divided Section */}
      <section className="space-y-5 border-t border-hairline pt-6">
        <div className="space-y-2.5">
          <div className="text-[14px] font-semibold text-ink">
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

        <div className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-[14px] font-semibold text-ink">
              {t('me.theme')}
            </span>
            <span className="text-[13px] text-ink-muted">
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
                    'flex min-h-[54px] cursor-pointer select-none items-center justify-center gap-2 rounded-[15px] px-3 transition-colors duration-150 active:scale-[0.97]',
                    'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                    active
                      ? 'bg-brand-wash font-semibold text-brand-text'
                      : 'bg-surface-muted text-ink-muted hover:text-ink',
                  )}
                >
                  <span
                    className="flex size-5 shrink-0 items-center justify-center rounded-full"
                    style={{ backgroundColor: opt.swatchVar }}
                  >
                    {active && (
                      <CheckIcon
                        size={12}
                        strokeWidth={2.7}
                        className="text-white"
                      />
                    )}
                  </span>
                  <span className="text-[13px]">{t(opt.labelKey)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="text-[14px] font-semibold text-ink">{t('me.language')}</div>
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
      </section>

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

      {/* Quiet System Info Footer */}
      <footer className="pt-2 text-center text-[12px] text-ink-muted">
        {t('update.title')} · v{version} · {t('update.editionBadge')}
      </footer>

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
