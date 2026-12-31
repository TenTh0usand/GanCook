import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, m } from 'motion/react';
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
import { EASINGS, SPRINGS, useLiveReducedMotion } from '@/lib/motion';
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
import { useFridge } from '@/context/FridgeContext';
import { useI18n } from '@/i18n';
import { FridgeGuideCard } from '@/kit/fridge';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/format';
import type { DutyDay } from '@/kit/duties';
import { MEAL_TYPE_MAP, ROLE_META } from '@/lib/roles';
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
  const { appearance, openGuide } = useFridge();
  const toast = useToast();
  const reduce = useLiveReducedMotion();

  // Duties state
  const [duties, setDuties] = useState<DutiesData | null>(null);
  const [dutiesLoading, setDutiesLoading] = useState(true);
  const [dutiesLoadError, setDutiesLoadError] = useState<string | undefined>(undefined);
  const [pendingDutyKey, setPendingDutyKey] = useState<string | null>(null);
  const [dutyFeedback, setDutyFeedback] = useState<Partial<Record<DutyDay, string>>>({});
  const [dutyError, setDutyError] = useState<Partial<Record<DutyDay, string>>>({});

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
  const [schemeSeq, setSchemeSeq] = useState(0);
  const [accentSeq, setAccentSeq] = useState(0);
  const [localeSeq, setLocaleSeq] = useState(0);

  const pinRowHover = useIconHover<HTMLButtonElement>();
  const adminRowHover = useIconHover<HTMLButtonElement>();
  const logoutRowHover = useIconHover<HTMLButtonElement>();

  const loadDuties = useCallback(async () => {
    setDutiesLoadError(undefined);
    try {
      const res = await api.duties.get();
      setDuties(res);
      setDutyError({});
    } catch (err) {
      setDutiesLoadError(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setDutiesLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadDuties();
  }, [loadDuties]);

  const handleToggleDuty = async (
    date: string,
    slot: MealType,
    kind: DutyKind,
    nextVal: boolean,
  ) => {
    if (!duties || pendingDutyKey) return;
    const key = `${date}:${slot}:${kind}`;
    setPendingDutyKey(key);

    const dayKey: DutyDay = date === duties.today ? 'today' : 'yesterday';
    const targetKey = dayKey === 'today' ? 'todaySlots' : 'yesterdaySlots';
    const prevVal = duties[targetKey]?.[slot]?.[kind] ?? false;

    setDutyError((prev) => ({ ...prev, [dayKey]: undefined }));
    setDuties((prev) => {
      if (!prev) return prev;
      const daySlots = prev[targetKey];
      const slotState = daySlots[slot] ?? {
        prep: false,
        cook: false,
        order: false,
        clean: false,
      };
      return {
        ...prev,
        [targetKey]: {
          ...daySlots,
          [slot]: { ...slotState, [kind]: nextVal },
        },
      };
    });

    try {
      await api.duties.toggle({ date, slot, kind });
      const slotLabel = t(MEAL_TYPE_MAP[slot].labelKey);
      const kindLabel = t(ROLE_META[kind].labelKey);
      const fb =
        locale === 'en'
          ? nextVal
            ? `Logged ${slotLabel} ${kindLabel}`
            : `Removed ${slotLabel} ${kindLabel}`
          : nextVal
            ? `已记录${slotLabel}${kindLabel}`
            : `已取消${slotLabel}${kindLabel}`;
      setDutyFeedback((prev) => ({ ...prev, [dayKey]: fb }));
      await loadDuties();
    } catch (err) {
      // Revert strictly the affected day's slot so the other day's edits stay intact
      setDuties((prev) => {
        if (!prev) return prev;
        const daySlots = prev[targetKey];
        const slotState = daySlots[slot] ?? {
          prep: false,
          cook: false,
          order: false,
          clean: false,
        };
        return {
          ...prev,
          [targetKey]: {
            ...daySlots,
            [slot]: { ...slotState, [kind]: prevVal },
          },
        };
      });
      const msg = err instanceof ApiError ? err.message : t('err.network');
      setDutyFeedback((prev) => ({ ...prev, [dayKey]: undefined }));
      setDutyError((prev) => ({ ...prev, [dayKey]: msg }));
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
              className="group/ava shrink-0 cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              <span
                data-press-inner="true"
                className="block transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/ava:scale-[0.95] motion-reduce:group-active/ava:scale-100"
              >
                <Avatar
                  name={user.name}
                  avatarPath={user.avatarPath}
                  size="xl"
                />
              </span>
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
            loadError={dutiesLoadError}
            dayFeedback={dutyFeedback}
            dayError={dutyError}
            onRetry={() => {
              setDutyError({});
              setDutiesLoading(true);
              void loadDuties();
            }}
            onToggle={(date, slot, kind, next) =>
              void handleToggleDuty(date, slot, kind, next)
            }
          />

          {/* Live Photos & Grocery Upload Guide */}
          <div data-me-fridge-guide="true">
            <FridgeGuideCard {...appearance} onOpen={openGuide} />
          </div>
        </div>

        {/* BLOCK 2 (Mobile Middle / Desktop Right Spanning): Appearance & Language + Personal API Access */}
        <div className="space-y-7 border-t border-hairline pt-6 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:border-t-0 lg:pt-0">
          {/* Appearance & Language — Flat Grouped Sections, Selected with Checkmark */}
          <section className="space-y-5">
            <h2 className="text-[13px] font-semibold tracking-[0.02em] text-ink-muted">
              {locale === 'zh' ? '外观与语言' : 'Appearance & Language'}
            </h2>

            {/* Color Scheme — Independent LayoutGroup + 280ms layoutId spring slider */}
            <div className="space-y-2.5">
              <div className="text-[15px] font-semibold text-ink">
                {t('me.colorScheme')}
              </div>
              <LayoutGroup id="me-color-scheme">
                <div
                  role="radiogroup"
                  aria-label={t('me.colorScheme')}
                  className="grid grid-cols-3 gap-2 rounded-[16px] bg-surface-muted/85 p-1"
                >
                  {SCHEME_OPTIONS.map((opt) => {
                    const active = colorScheme === opt.value;
                    const Icon = opt.Icon;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        data-me-scheme={opt.value}
                        aria-checked={active}
                        onClick={() => {
                          if (colorScheme !== opt.value) setSchemeSeq((s) => s + 1);
                          setColorScheme(opt.value);
                        }}
                        className={cn(
                          'group/opt relative flex min-h-[44px] cursor-pointer select-none items-center justify-center rounded-[13px] px-2 text-[13px] transition-colors duration-150',
                          'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                          active
                            ? 'font-semibold text-ink'
                            : 'font-medium text-ink-muted hover:text-ink',
                        )}
                      >
                        {active && (
                          <m.span
                            layoutId="me-color-scheme-pill"
                            data-me-slider="color-scheme"
                            transition={reduce ? { duration: 0 } : SPRINGS.snappy}
                            className="pointer-events-none absolute inset-0 rounded-[13px] border border-hairline-strong bg-surface shadow-[var(--shadow-segment)]"
                          />
                        )}
                        <span
                          data-press-inner="true"
                          className={cn(
                            'relative z-10 inline-flex items-center justify-center gap-1.5 transition-[transform,scale] duration-100 ease-[var(--ease-out)]',
                            !reduce && 'group-active/opt:scale-[0.94] motion-reduce:group-active/opt:scale-100',
                          )}
                        >
                          {active ? (
                            <CheckIcon
                              size={14}
                              strokeWidth={2.6}
                              active={active}
                              playOnMount={schemeSeq > 0}
                              triggerKey={schemeSeq > 0 ? schemeSeq : undefined}
                              className="shrink-0 text-brand-text"
                            />
                          ) : (
                            <Icon size={14} className="shrink-0" />
                          )}
                          <span className="whitespace-nowrap">{t(opt.labelKey)}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </LayoutGroup>
            </div>

            {/* Accent Theme — Independent LayoutGroup + 280ms layoutId spring slider */}
            <div className="space-y-2.5 border-t border-hairline-soft pt-5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-[15px] font-semibold text-ink">
                  {t('me.theme')}
                </span>
                <span className="text-[13px] text-ink-muted">
                  {t('me.themeHint')}
                </span>
              </div>
              <LayoutGroup id="me-accent">
                <div
                  role="radiogroup"
                  aria-label={t('me.theme')}
                  className="grid grid-cols-3 gap-2 rounded-[16px] bg-surface-muted/85 p-1"
                >
                  {ACCENT_OPTIONS.map((opt) => {
                    const active = accent === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        data-me-accent={opt.value}
                        aria-checked={active}
                        onClick={() => {
                          if (accent !== opt.value) setAccentSeq((s) => s + 1);
                          setAccent(opt.value);
                        }}
                        className={cn(
                          'group/acc relative flex min-h-[44px] cursor-pointer select-none items-center justify-center rounded-[13px] px-2.5 text-[13px] transition-colors duration-150',
                          'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                          active
                            ? 'font-semibold text-ink'
                            : 'font-medium text-ink-muted hover:text-ink',
                        )}
                      >
                        {active && (
                          <m.span
                            layoutId="me-accent-pill"
                            data-me-slider="accent"
                            transition={reduce ? { duration: 0 } : SPRINGS.snappy}
                            className="pointer-events-none absolute inset-0 rounded-[13px] border border-hairline-strong bg-surface shadow-[var(--shadow-segment)]"
                          />
                        )}
                        <span
                          data-press-inner="true"
                          className={cn(
                            'relative z-10 inline-flex min-w-0 items-center justify-center gap-2 transition-[transform,scale] duration-100 ease-[var(--ease-out)]',
                            !reduce && 'group-active/acc:scale-[0.94] motion-reduce:group-active/acc:scale-100',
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
                                active={active}
                                playOnMount={accentSeq > 0}
                                triggerKey={accentSeq > 0 ? accentSeq : undefined}
                                className="text-white"
                              />
                            )}
                          </span>
                          <span className="truncate">{t(opt.labelKey)}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </LayoutGroup>
            </div>

            {/* Language — Independent LayoutGroup + 280ms layoutId spring slider */}
            <div className="space-y-2.5 border-t border-hairline-soft pt-5">
              <div className="text-[15px] font-semibold text-ink">
                {t('me.language')}
              </div>
              <LayoutGroup id="me-locale">
                <div
                  role="radiogroup"
                  aria-label={t('me.language')}
                  className="grid grid-cols-2 gap-2 rounded-[16px] bg-surface-muted/85 p-1"
                >
                  {LOCALE_OPTIONS.map((opt) => {
                    const active = locale === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        data-me-locale={opt.value}
                        aria-checked={active}
                        onClick={() => {
                          if (locale !== opt.value) setLocaleSeq((s) => s + 1);
                          setLocale(opt.value);
                        }}
                        className={cn(
                          'group/loc relative flex min-h-[44px] cursor-pointer select-none items-center justify-between rounded-[13px] px-3.5 text-[14px] transition-colors duration-150',
                          'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                          active
                            ? 'font-semibold text-ink'
                            : 'font-medium text-ink-muted hover:text-ink',
                        )}
                      >
                        {active && (
                          <m.span
                            layoutId="me-locale-pill"
                            data-me-slider="locale"
                            transition={reduce ? { duration: 0 } : SPRINGS.snappy}
                            className="pointer-events-none absolute inset-0 rounded-[13px] border border-hairline-strong bg-surface shadow-[var(--shadow-segment)]"
                          />
                        )}
                        <span
                          data-press-inner="true"
                          className={cn(
                            'relative z-10 flex w-full items-center justify-between gap-2 transition-[transform,scale] duration-100 ease-[var(--ease-out)]',
                            !reduce && 'group-active/loc:scale-[0.96] motion-reduce:group-active/loc:scale-100',
                          )}
                        >
                          <span>{opt.label}</span>
                          {active ? (
                            <CheckIcon
                              size={15}
                              strokeWidth={2.6}
                              active={active}
                              playOnMount={localeSeq > 0}
                              triggerKey={localeSeq > 0 ? localeSeq : undefined}
                              className="shrink-0 text-brand-text"
                            />
                          ) : (
                            <span className="size-[15px] shrink-0" aria-hidden="true" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </LayoutGroup>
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
              {...pinRowHover.activationProps}
              className="group/pin flex min-h-[58px] w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition-colors duration-150 hover:text-ink active:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface-muted text-ink-secondary">
                  <KeyIcon ref={pinRowHover.ref} size={17} duotone />
                </span>
                <span className="truncate text-[15px] font-semibold text-ink">
                  {t('me.changePassword')}
                </span>
              </div>
              <ChevronRightIcon size={17} className="shrink-0 text-ink-subtle transition-transform duration-150 group-hover/pin:translate-x-[2px] motion-reduce:group-hover/pin:translate-x-0" />
            </button>

            {user.isAdmin && (
              <button
                type="button"
                data-me-admin-entry="true"
                onClick={() => navigate('/admin')}
                {...adminRowHover.activationProps}
                className="group/adm flex min-h-[62px] w-full cursor-pointer items-center justify-between gap-3 py-2.5 text-left transition-colors duration-150 hover:text-ink active:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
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
                <ChevronRightIcon size={17} className="shrink-0 text-ink-subtle transition-transform duration-150 group-hover/adm:translate-x-[2px] motion-reduce:group-hover/adm:translate-x-0" />
              </button>
            )}
          </div>

          {/* Separated Destructive Action */}
          <div className="pt-2">
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              {...logoutRowHover.activationProps}
              className="group/out flex min-h-[48px] w-full cursor-pointer items-center justify-center rounded-full bg-danger-bg/65 px-5 text-[15px] font-semibold text-danger transition-colors duration-150 hover:bg-danger-bg disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]"
            >
              <span
                data-press-inner="true"
                className="inline-flex items-center gap-2 transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/out:scale-[0.96] motion-reduce:group-active/out:scale-100"
              >
                <LogOutIcon ref={logoutRowHover.ref} size={17} />
                <span>{t('me.logout')}</span>
              </span>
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
          <AnimatePresence mode="wait" initial={false}>
            {pinStep === 'old' ? (
              <m.div
                key="pin-old"
                initial={reduce ? false : { opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, x: -8 }}
                transition={reduce ? { duration: 0.08 } : { duration: 0.15, ease: EASINGS.out }}
              >
                <PinPad
                  value={oldPin}
                  onChange={setOldPin}
                  onComplete={handleOldPinComplete}
                  error={pinErr}
                  shakeKey={pinShakeKey}
                  label={t('changepw.old')}
                />
              </m.div>
            ) : (
              <m.div
                key="pin-new"
                initial={reduce ? false : { opacity: 0, x: 8 }}
                animate={{ opacity: 1, x: 0 }}
                exit={reduce ? { opacity: 0 } : { opacity: 0, x: 8 }}
                transition={reduce ? { duration: 0.08 } : { duration: 0.15, ease: EASINGS.out }}
              >
                <PinPad
                  value={newPin}
                  onChange={setNewPin}
                  onComplete={(p) => void handleNewPinComplete(p)}
                  disabled={pinSubmitting}
                  error={pinErr}
                  shakeKey={pinShakeKey}
                  label={pinSubmitting ? t('common.submitting') : t('changepw.new')}
                />
              </m.div>
            )}
          </AnimatePresence>
        </div>
      </DialogSheet>
    </div>
  );
}
