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
  Button,
  DialogSheet,
  PinPad,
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

const SCHEME_OPTIONS: ReadonlyArray<{
  value: ColorSchemePref;
  labelKey: string;
  Icon: typeof SunIcon;
}> = [
  { value: 'light', labelKey: 'me.schemeLight', Icon: SunIcon },
  { value: 'dark', labelKey: 'me.schemeDark', Icon: MoonIcon },
  { value: 'system', labelKey: 'me.schemeSystem', Icon: SettingsIcon },
];

const LOCALE_OPTIONS: ReadonlyArray<{ value: Locale; label: string }> = [
  { value: 'zh', label: '中文' },
  { value: 'en', label: 'English' },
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
    <div className="space-y-6">
      <PageHeader title={t('me.title')} subtitle={familyName} />

      <div className="space-y-7 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-12 lg:gap-y-7 lg:space-y-0">
        {/* BLOCK 1 (Mobile Top / Desktop Left-Top): Profile + Duties */}
        <div className="space-y-7 lg:col-start-1 lg:row-start-1">
          {/* Profile Header — Flat Surface, Single-Char Avatar */}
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
                <h2 className="truncate text-[22px] font-bold tracking-[-0.025em] text-ink">
                  {user.name}
                </h2>
                <span
                  className={cn(
                    'text-[13px] font-medium',
                    user.isAdmin ? 'text-brand-text' : 'text-ink-muted',
                  )}
                >
                  {user.isAdmin
                    ? t('me.admin')
                    : locale === 'zh'
                      ? '家庭成员'
                      : 'Member'}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[13px] text-ink-muted">
                {familyName}
              </p>
            </div>

            <Button
              variant="secondary"
              size="md"
              className="shrink-0 px-4 text-[14px]"
              onClick={() => setEditProfileOpen(true)}
            >
              {t('profile.title')}
            </Button>
          </section>

          {/* Today / Yesterday Kitchen Duties & 4-Role Counts */}
          <TodayDutiesCard
            data={duties}
            loading={dutiesLoading}
            pendingKey={pendingDutyKey}
            onToggle={(date, slot, kind) => void handleToggleDuty(date, slot, kind)}
          />
        </div>

        {/* BLOCK 2 (Mobile Middle / Desktop Right Spanning): Appearance & Language + Personal API Access */}
        <div className="space-y-7 border-t border-hairline pt-6 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:border-t-0 lg:pt-0">
          {/* Appearance & Language — Flat Grouped Sections, Selected with Checkmark */}
          <section className="space-y-5">
            <h2 className="text-[13px] font-semibold tracking-[0.02em] text-ink-muted">
              {locale === 'zh' ? '外观与语言' : 'Appearance & Language'}
            </h2>

            {/* Color Scheme */}
            <div className="space-y-2.5">
              <div className="text-[15px] font-semibold text-ink">
                {t('me.colorScheme')}
              </div>
              <div
                role="radiogroup"
                aria-label={t('me.colorScheme')}
                className="grid grid-cols-3 gap-2"
              >
                {SCHEME_OPTIONS.map((opt) => {
                  const active = colorScheme === opt.value;
                  const Icon = opt.Icon;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setColorScheme(opt.value)}
                      className={cn(
                        'flex min-h-[48px] cursor-pointer select-none items-center justify-center gap-1.5 rounded-[14px] border px-2 text-[13px] transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]',
                        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                        active
                          ? 'border-hairline-strong bg-surface font-semibold text-ink shadow-[var(--shadow-segment)]'
                          : 'border-transparent bg-surface-muted/85 font-medium text-ink-muted hover:text-ink',
                      )}
                    >
                      {active ? (
                        <CheckIcon
                          size={14}
                          strokeWidth={2.6}
                          className="shrink-0 text-brand-text"
                        />
                      ) : (
                        <Icon size={14} className="shrink-0" />
                      )}
                      <span className="whitespace-nowrap">{t(opt.labelKey)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Accent Theme */}
            <div className="space-y-2.5 border-t border-hairline-soft pt-5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[15px] font-semibold text-ink">
                  {t('me.theme')}
                </span>
                <span className="text-[13px] text-ink-muted">
                  {t('me.themeHint')}
                </span>
              </div>
              <div
                role="radiogroup"
                aria-label={t('me.theme')}
                className="grid grid-cols-3 gap-2"
              >
                {ACCENT_OPTIONS.map((opt) => {
                  const active = accent === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setAccent(opt.value)}
                      className={cn(
                        'flex min-h-[48px] cursor-pointer select-none items-center justify-center gap-2 rounded-[14px] border px-3 text-[13px] transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]',
                        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                        active
                          ? 'border-hairline-strong bg-surface font-semibold text-ink shadow-[var(--shadow-segment)]'
                          : 'border-transparent bg-surface-muted/85 font-medium text-ink-muted hover:text-ink',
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
                      <span className="truncate">{t(opt.labelKey)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Language */}
            <div className="space-y-2.5 border-t border-hairline-soft pt-5">
              <div className="text-[15px] font-semibold text-ink">
                {t('me.language')}
              </div>
              <div
                role="radiogroup"
                aria-label={t('me.language')}
                className="grid grid-cols-2 gap-2"
              >
                {LOCALE_OPTIONS.map((opt) => {
                  const active = locale === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setLocale(opt.value)}
                      className={cn(
                        'flex min-h-[48px] cursor-pointer select-none items-center justify-between gap-2 rounded-[14px] border px-4 text-[14px] transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97]',
                        'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                        active
                          ? 'border-hairline-strong bg-surface font-semibold text-ink shadow-[var(--shadow-segment)]'
                          : 'border-transparent bg-surface-muted/85 font-medium text-ink-muted hover:text-ink',
                      )}
                    >
                      <span>{opt.label}</span>
                      {active ? (
                        <CheckIcon
                          size={15}
                          strokeWidth={2.6}
                          className="shrink-0 text-brand-text"
                        />
                      ) : (
                        <span className="size-[15px] shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Personal Scoped API & Agent Access (Self-Serve for Every Member) */}
          <ApiAccessSection />
        </div>

        {/* BLOCK 3 (Mobile Bottom / Desktop Left-Bottom): Account & Family + Separated Logout */}
        <section className="space-y-3 border-t border-hairline pt-6 lg:col-start-1 lg:row-start-2">
          <h2 className="text-[13px] font-semibold tracking-[0.02em] text-ink-muted">
            {locale === 'zh' ? '账户与家庭' : 'Account & Family'}
          </h2>

          <div className="divide-y divide-hairline-soft border-y border-hairline">
            <button
              type="button"
              onClick={openChangePin}
              {...pinRowHover.triggerProps}
              className="flex min-h-[58px] w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition-colors duration-150 hover:text-ink active:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-muted text-ink-secondary">
                  <KeyIcon ref={pinRowHover.ref} size={17} duotone />
                </span>
                <span className="truncate text-[15px] font-semibold text-ink">
                  {t('me.changePassword')}
                </span>
              </div>
              <ChevronRightIcon size={17} className="shrink-0 text-ink-subtle" />
            </button>

            {user.isAdmin && (
              <button
                type="button"
                data-me-admin-entry="true"
                onClick={() => navigate('/admin')}
                {...adminRowHover.triggerProps}
                className="flex min-h-[62px] w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition-colors duration-150 hover:text-ink active:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-wash text-brand-text">
                    <ShieldIcon ref={adminRowHover.ref} size={17} />
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[15px] font-semibold text-ink">
                      {t('me.familyAdmin')}
                    </div>
                    <div className="line-clamp-2 text-[12px] leading-snug text-ink-muted">
                      {locale === 'zh'
                        ? '成员、分类、定时饭局、R2 存储与 AI 令牌'
                        : 'Members, categories, schedules, R2 storage & API tokens'}
                    </div>
                  </div>
                </div>
                <ChevronRightIcon size={17} className="shrink-0 text-ink-subtle" />
              </button>
            )}
          </div>

          {/* Separated Destructive Action */}
          <div className="pt-2">
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              {...logoutRowHover.triggerProps}
              className="flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-danger-bg/65 px-5 text-[15px] font-semibold text-danger transition-colors duration-150 hover:bg-danger-bg active:scale-[0.98] disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              <LogOutIcon ref={logoutRowHover.ref} size={17} />
              <span>{t('me.logout')}</span>
            </button>
          </div>
        </section>
      </div>

      {/* Quiet System Info Footer */}
      <footer className="border-t border-hairline-soft pt-4 text-center text-[12px] text-ink-muted">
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
                size="md"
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
