import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, m } from 'motion/react';
import {
  CalendarIcon,
  CheckIcon,
  ChevronRightIcon,
  DownloadIcon,
  ImageIcon,
  KeyIcon,
  PlusIcon,
  RefreshCwIcon,
  SettingsIcon,
  ShieldIcon,
  SparklesIcon,
  Trash2Icon,
  UploadIcon,
  UtensilsIcon,
  XIcon,
} from '@/components/icons';
import { PageHeader } from '@/components/AppShell';
import {
  SecretEyeIcon,
  formatRelativeTime,
  getExpiryBadgeInfo,
  maskSecretToken,
  normalizeTokenPreset,
  presetBadgeTone,
} from '@/components/me/ApiAccessSection';
import {
  Avatar,
  Badge,
  Button,
  CardSkeleton,
  CopyButton,
  DialogSheet,
  EmptyState,
  FieldLabel,
  FileTrigger,
  Input,
  PhotoPickerPair,
  Segmented,
  Switch,
  isEnterSubmit,
  useToast,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import { ApiError, api } from '@/lib/api';
import {
  compressImage,
  isUnsupportedContainerImage,
  tryTranscodeStillToJpeg,
} from '@/lib/compress-image';
import { cn, uploadUrl } from '@/lib/format';
import { EASINGS, SPRINGS, useLiveReducedMotion } from '@/lib/motion';
import { MEAL_TYPE_MAP, MEAL_TYPES } from '@/lib/roles';
import type {
  AdminOverviewData,
  CategoryItem,
  DishItem,
  MealScheduleItem,
  MealType,
  MenuFeatureItem,
  ScopedApiTokenItem,
  StorageS3Config,
  StorageSettingsData,
  StorageTestResult,
  UserSummary,
} from '@/lib/types';

type AdminTab = 'family' | 'menu' | 'schedules' | 'storage';
type MenuEditorKind = 'category' | 'feature' | null;

const WEEKDAY_KEYS = [
  'week.sun',
  'week.mon',
  'week.tue',
  'week.wed',
  'week.thu',
  'week.fri',
  'week.sat',
] as const;

const DEFAULT_S3: StorageS3Config = {
  provider: 'r2',
  accountId: '',
  endpoint: '',
  region: 'us-east-1',
  bucket: '',
  accessKeyId: '',
  publicBase: '',
  prefix: '',
};

const SELECT_V2_CLASS =
  'min-h-[44px] w-full rounded-[15px] border border-transparent bg-surface-muted px-3.5 text-[15px] sm:text-[14px] text-ink transition-[border-color,background-color] duration-150 focus-visible:border-hairline-strong focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]';

interface BackupPreview {
  file: File;
  kind: 'full' | 'dishes';
  membersCount: number;
  dishesCount: number;
  mealsCount: number;
  filesCount: number;
}

type StorageSettingsWire = StorageSettingsData & {
  hasSecret?: boolean;
  secretTail?: string;
  secret?: string;
};

type ApiTokenWire = ScopedApiTokenItem & {
  tokenPrefix?: string;
  scope?: string;
};

function getFeatureStatus(
  f: MenuFeatureItem,
  today: string,
): 'live' | 'upcoming' | 'ended' {
  if (f.startDate && today < f.startDate) return 'upcoming';
  if (f.endDate && today > f.endDate) return 'ended';
  return 'live';
}

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

export default function AdminPage() {
  const navigate = useNavigate();
  const reduceMotion = useLiveReducedMotion();
  const isDesktop = useIsDesktop();
  const { user, today, timezone, refreshBootstrap } = useApp();
  const { locale, t } = useI18n();
  const toast = useToast();

  const [tab, setTab] = useState<AdminTab>('family');
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [dishes, setDishes] = useState<DishItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 1. Family Settings state
  const [familyName, setFamilyName] = useState('');
  const [registrationOpen, setRegistrationOpen] = useState(true);
  const [joinCode, setJoinCode] = useState('');
  const [revealJoinCode, setRevealJoinCode] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);

  // 2. Members state
  const [busyMemberId, setBusyMemberId] = useState<string | null>(null);
  const [removeMemberTarget, setRemoveMemberTarget] =
    useState<UserSummary | null>(null);

  // 3. Categories state (shared between desktop split editor & mobile drawer)
  const [menuEditorKind, setMenuEditorKind] = useState<MenuEditorKind>(null);
  const [menuEditorDismissed, setMenuEditorDismissed] = useState(false);
  const [catSheetOpen, setCatSheetOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<CategoryItem | null>(null);
  const [catName, setCatName] = useState('');
  const [catBadge, setCatBadge] = useState('');
  const [catParentId, setCatParentId] = useState<string>('');
  const [catSaving, setCatSaving] = useState(false);
  const [deleteCatTarget, setDeleteCatTarget] = useState<CategoryItem | null>(
    null,
  );
  const [busyCatId, setBusyCatId] = useState<string | null>(null);

  // 4. Features / Posters state
  const [featSheetOpen, setFeatSheetOpen] = useState(false);
  const [editingFeat, setEditingFeat] = useState<MenuFeatureItem | null>(null);
  const [featDishId, setFeatDishId] = useState('');
  const [featTitle, setFeatTitle] = useState('');
  const [featStart, setFeatStart] = useState('');
  const [featEnd, setFeatEnd] = useState('');
  const [featPosterFile, setFeatPosterFile] = useState<File | null>(null);
  const [featPosterPreview, setFeatPosterPreview] = useState<string | null>(
    null,
  );
  const [featRemovePoster, setFeatRemovePoster] = useState(false);
  const [featSaving, setFeatSaving] = useState(false);
  const [deleteFeatTarget, setDeleteFeatTarget] =
    useState<MenuFeatureItem | null>(null);

  // 5. Schedules state
  const [schedEditorOpen, setSchedEditorOpen] = useState(false);
  const [schedEditorDismissed, setSchedEditorDismissed] = useState(false);
  const [schedSheetOpen, setSchedSheetOpen] = useState(false);
  const [editingSched, setEditingSched] = useState<MealScheduleItem | null>(
    null,
  );
  const [schedName, setSchedName] = useState('');
  const [schedType, setSchedType] = useState<MealType>('dinner');
  const [schedEnabled, setSchedEnabled] = useState(true);
  const [schedDining, setSchedDining] = useState('18:30');
  const [schedDeadline, setSchedDeadline] = useState('16:30');
  const [schedLeadHours, setSchedLeadHours] = useState('10');
  const [schedWeekdays, setSchedWeekdays] = useState<number[]>([
    0, 1, 2, 3, 4, 5, 6,
  ]);
  const [schedSaving, setSchedSaving] = useState(false);
  const [runningSchedules, setRunningSchedules] = useState(false);
  const [deleteSchedTarget, setDeleteSchedTarget] =
    useState<MealScheduleItem | null>(null);

  // 6. Storage Config state
  const [storageDriver, setStorageDriver] = useState<'local' | 's3'>('local');
  const [s3Form, setS3Form] = useState<StorageS3Config>(DEFAULT_S3);
  const [secretDraft, setSecretDraft] = useState('');
  const [revealS3Secret, setRevealS3Secret] = useState(false);
  const [hasSavedSecret, setHasSavedSecret] = useState(false);
  const [savedSecretTail, setSavedSecretTail] = useState('');
  const [testingStorage, setTestingStorage] = useState(false);
  const [savingStorage, setSavingStorage] = useState(false);
  const [storageTestResult, setStorageTestResult] =
    useState<StorageTestResult | null>(null);

  // 7. API Tokens state (Fresh token masked by default!)
  const [newTokenName, setNewTokenName] = useState('');
  const [creatingToken, setCreatingToken] = useState(false);
  const [freshToken, setFreshToken] = useState<{
    token: string;
    name: string;
  } | null>(null);
  const [revealFreshToken, setRevealFreshToken] = useState(false);
  const [expandedGovTokenId, setExpandedGovTokenId] = useState<string | null>(
    null,
  );
  const [revokeTokenTarget, setRevokeTokenTarget] =
    useState<ApiTokenWire | null>(null);
  const [revokingToken, setRevokingToken] = useState(false);

  // 8. Backup Import state
  const [backupPreview, setBackupPreview] = useState<BackupPreview | null>(
    null,
  );
  const [importingBackup, setImportingBackup] = useState(false);

  const hydrateFromOverview = useCallback((data: AdminOverviewData) => {
    setOverview(data);
    setFamilyName(data.settings.familyName);
    setRegistrationOpen(data.settings.registrationOpen);
    setJoinCode(data.settings.joinCode ?? '');

    const st = data.storage as StorageSettingsWire;
    setStorageDriver(st.driver === 's3' ? 's3' : 'local');
    setS3Form({
      provider: st.s3?.provider === 's3' ? 's3' : 'r2',
      accountId: st.s3?.accountId ?? '',
      endpoint: st.s3?.endpoint ?? '',
      region: st.s3?.region || 'us-east-1',
      bucket: st.s3?.bucket ?? '',
      accessKeyId: st.s3?.accessKeyId ?? '',
      publicBase: st.s3?.publicBase ?? '',
      prefix: st.s3?.prefix ?? '',
    });
    setHasSavedSecret(Boolean(st.hasSecret ?? st.s3?.hasSecret));
    setSavedSecretTail(st.secretTail ?? st.s3?.secretTail ?? '');
    setSecretDraft('');
    setRevealJoinCode(false);
    setRevealS3Secret(false);
  }, []);

  // Automatically re-mask all sensitive fields when leaving/switching tabs (preserves unsaved drafts)
  useEffect(() => {
    setRevealJoinCode(false);
    setRevealS3Secret(false);
    setRevealFreshToken(false);
  }, [tab]);

  const loadAll = useCallback(async () => {
    try {
      setError(null);
      const [ov, menu] = await Promise.all([
        api.admin.overview(),
        api.menu.get(false).catch(() => null),
      ]);
      hydrateFromOverview(ov);
      if (menu) setDishes(menu.dishes);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('err.network');
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [hydrateFromOverview, t]);

  useEffect(() => {
    if (!user?.isAdmin) return;
    void loadAll();
  }, [user?.isAdmin, loadAll]);

  useEffect(() => {
    return () => {
      if (featPosterPreview) URL.revokeObjectURL(featPosterPreview);
    };
  }, [featPosterPreview]);

  // Derived Category Tree (Parent -> Children, 'other' pinned last)
  const categoryTree = useMemo(() => {
    const all = overview?.categories ?? [];
    const parents = all
      .filter((c) => !c.parentId)
      .sort((a, b) => {
        if (a.id === 'other') return 1;
        if (b.id === 'other') return -1;
        return a.sort - b.sort;
      });
    const childrenByParent = new Map<string, CategoryItem[]>();
    for (const c of all) {
      if (c.parentId) {
        const list = childrenByParent.get(c.parentId) ?? [];
        list.push(c);
        childrenByParent.set(c.parentId, list);
      }
    }
    for (const list of childrenByParent.values()) {
      list.sort((a, b) => a.sort - b.sort);
    }
    return parents.map((parent) => ({
      parent,
      children: childrenByParent.get(parent.id) ?? [],
    }));
  }, [overview?.categories]);

  const topLevelCreatableParents = useMemo(
    () => categoryTree.map((n) => n.parent).filter((p) => p.id !== 'other'),
    [categoryTree],
  );

  const memberMap = useMemo(() => {
    const map = new Map<string, UserSummary>();
    for (const member of overview?.members ?? []) {
      map.set(member.id, member);
    }
    return map;
  }, [overview?.members]);

  // Auto-open first editable item in desktop split-pane for immediate utility
  useEffect(() => {
    if (!isDesktop || tab !== 'menu' || menuEditorKind !== null || menuEditorDismissed) {
      return;
    }
    const firstEditable = topLevelCreatableParents[0];
    if (firstEditable) {
      setEditingCat(firstEditable);
      setCatName(firstEditable.name);
      setCatBadge(firstEditable.badge ?? '');
      setCatParentId(firstEditable.parentId ?? '');
      setMenuEditorKind('category');
    }
  }, [isDesktop, menuEditorDismissed, menuEditorKind, tab, topLevelCreatableParents]);

  useEffect(() => {
    if (!isDesktop || tab !== 'schedules' || schedEditorOpen || schedEditorDismissed) {
      return;
    }
    const firstSched = overview?.schedules[0];
    if (firstSched) {
      setEditingSched(firstSched);
      setSchedName(firstSched.name);
      setSchedType(firstSched.mealType);
      setSchedEnabled(firstSched.enabled);
      setSchedDining(firstSched.diningTime);
      setSchedDeadline(firstSched.deadlineTime ?? '');
      setSchedLeadHours(String(firstSched.createLeadHours));
      setSchedWeekdays(
        firstSched.weekdays.length > 0 ? firstSched.weekdays : [0, 1, 2, 3, 4, 5, 6],
      );
      setSchedEditorOpen(true);
    }
  }, [isDesktop, overview?.schedules, schedEditorDismissed, schedEditorOpen, tab]);

  // Redirect non-admins cleanly
  if (!user?.isAdmin) {
    return <Navigate to="/home" replace />;
  }

  // ── 1. Family Settings Handlers ──
  const handleSaveSettings = async () => {
    const trimmed = familyName.trim();
    if (!trimmed) {
      toast.error(t('err.familyNameEmpty'));
      return;
    }
    setSavingSettings(true);
    try {
      await api.admin.saveSettings({
        familyName: trimmed,
        registrationOpen,
        joinCode: joinCode.trim(),
      });
      await Promise.all([loadAll(), refreshBootstrap()]);
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setSavingSettings(false);
    }
  };

  // ── 2. Members Handlers ──
  const handleToggleMemberAdmin = async (member: UserSummary, next: boolean) => {
    if (member.id === user.id || busyMemberId) return;
    setBusyMemberId(member.id);
    try {
      await api.admin.setMemberAdmin(member.id, next);
      await Promise.all([loadAll(), refreshBootstrap()]);
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setBusyMemberId(null);
    }
  };

  const handleConfirmRemoveMember = async () => {
    if (!removeMemberTarget || busyMemberId) return;
    setBusyMemberId(removeMemberTarget.id);
    try {
      await api.admin.removeMember(removeMemberTarget.id);
      setRemoveMemberTarget(null);
      await Promise.all([loadAll(), refreshBootstrap()]);
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setBusyMemberId(null);
    }
  };

  // ── 3. Categories Handlers ──
  const openAddCategory = (parentId = '') => {
    setEditingCat(null);
    setCatName('');
    setCatBadge('');
    setCatParentId(parentId);
    setMenuEditorDismissed(false);
    setMenuEditorKind('category');
    if (!isDesktop) setCatSheetOpen(true);
  };

  const openEditCategory = (cat: CategoryItem) => {
    setEditingCat(cat);
    setCatName(cat.name);
    setCatBadge(cat.badge ?? '');
    setCatParentId(cat.parentId ?? '');
    setMenuEditorDismissed(false);
    setMenuEditorKind('category');
    if (!isDesktop) setCatSheetOpen(true);
  };

  const closeMenuEditor = () => {
    setCatSheetOpen(false);
    setFeatSheetOpen(false);
    setMenuEditorKind(null);
    setMenuEditorDismissed(true);
  };

  const handleSaveCategory = async () => {
    const trimmed = catName.trim();
    if (!trimmed) {
      toast.error(t('err.categoryName'));
      return;
    }
    setCatSaving(true);
    try {
      if (editingCat) {
        await api.admin.updateCategory(editingCat.id, {
          name: trimmed,
          badge: catBadge.trim() || null,
        });
      } else {
        await api.admin.createCategory({
          name: trimmed,
          parentId: catParentId || null,
          badge: catBadge.trim() || null,
        });
      }
      setCatSheetOpen(false);
      await loadAll();
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setCatSaving(false);
    }
  };

  const handleMoveCategory = async (catId: string, dir: 'up' | 'down') => {
    if (catId === 'other' || busyCatId) return;
    setBusyCatId(catId);
    try {
      await api.admin.moveCategory(catId, dir);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setBusyCatId(null);
    }
  };

  const handleConfirmDeleteCategory = async () => {
    if (!deleteCatTarget || deleteCatTarget.id === 'other') return;
    setBusyCatId(deleteCatTarget.id);
    try {
      const deletedId = deleteCatTarget.id;
      await api.admin.deleteCategory(deletedId);
      setDeleteCatTarget(null);
      if (editingCat?.id === deletedId) {
        setEditingCat(null);
        setMenuEditorKind(null);
        setCatSheetOpen(false);
      }
      await loadAll();
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setBusyCatId(null);
    }
  };

  // ── 4. Features / Posters Handlers ──
  const openAddFeature = () => {
    setEditingFeat(null);
    setFeatDishId(dishes[0]?.id ?? '');
    setFeatTitle('');
    setFeatStart('');
    setFeatEnd('');
    setFeatPosterFile(null);
    setFeatPosterPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setFeatRemovePoster(false);
    setMenuEditorDismissed(false);
    setMenuEditorKind('feature');
    if (!isDesktop) setFeatSheetOpen(true);
  };

  const openEditFeature = (feat: MenuFeatureItem) => {
    setEditingFeat(feat);
    setFeatDishId(feat.dishId);
    setFeatTitle(feat.title ?? '');
    setFeatStart(feat.startDate ?? '');
    setFeatEnd(feat.endDate ?? '');
    setFeatPosterFile(null);
    setFeatPosterPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setFeatRemovePoster(false);
    setMenuEditorDismissed(false);
    setMenuEditorKind('feature');
    if (!isDesktop) setFeatSheetOpen(true);
  };

  const handlePickFeaturePoster = async (files: File[]) => {
    const first = files[0];
    if (!first) return;
    try {
      let source = first;
      if (isUnsupportedContainerImage(first)) {
        const transcoded = await tryTranscodeStillToJpeg(first);
        if (!transcoded) {
          toast.error(
            locale === 'en'
              ? 'HEIC/HEIF/AVIF originals are not supported directly. Please convert to JPG or PNG first.'
              : '暂不支持直接上传 HEIC/HEIF/AVIF 原图，请先转为 JPG/PNG 后再上传。',
          );
          return;
        }
        source = transcoded;
      }
      const compressed = await compressImage(source, {
        preset: 'dish',
        maxSide: 1280,
        maxBytes: 1.5 * 1024 * 1024,
        preserveMotionPhoto: false,
      });
      const url = URL.createObjectURL(compressed);
      setFeatPosterPreview((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      setFeatPosterFile(compressed);
      setFeatRemovePoster(false);
    } catch {
      toast.error(t('photo.err.BAD_FILE'));
    }
  };

  const handleSaveFeature = async () => {
    if (!featDishId) {
      toast.error(t('err.pickDish'));
      return;
    }
    setFeatSaving(true);
    try {
      if (editingFeat) {
        await api.admin.updateFeature(editingFeat.id, {
          dishId: featDishId,
          title: featTitle.trim(),
          startDate: featStart,
          endDate: featEnd,
          poster: featPosterFile,
          removePoster: featRemovePoster,
        });
      } else {
        await api.admin.createFeature({
          dishId: featDishId,
          title: featTitle.trim() || undefined,
          startDate: featStart || undefined,
          endDate: featEnd || undefined,
          poster: featPosterFile,
        });
      }
      setFeatSheetOpen(false);
      await loadAll();
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setFeatSaving(false);
    }
  };

  const handleMoveFeature = async (id: string, dir: 'up' | 'down') => {
    try {
      await api.admin.moveFeature(id, dir);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    }
  };

  const handleConfirmDeleteFeature = async () => {
    if (!deleteFeatTarget) return;
    try {
      const deletedId = deleteFeatTarget.id;
      await api.admin.deleteFeature(deletedId);
      setDeleteFeatTarget(null);
      if (editingFeat?.id === deletedId) {
        setEditingFeat(null);
        setMenuEditorKind(null);
        setFeatSheetOpen(false);
      }
      await loadAll();
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    }
  };

  // ── 5. Schedules Handlers ──
  const openAddSchedule = () => {
    setEditingSched(null);
    setSchedName('');
    setSchedType('dinner');
    setSchedEnabled(true);
    setSchedDining('18:30');
    setSchedDeadline('16:30');
    setSchedLeadHours('10');
    setSchedWeekdays([0, 1, 2, 3, 4, 5, 6]);
    setSchedEditorDismissed(false);
    setSchedEditorOpen(true);
    if (!isDesktop) setSchedSheetOpen(true);
  };

  const openEditSchedule = (sc: MealScheduleItem) => {
    setEditingSched(sc);
    setSchedName(sc.name);
    setSchedType(sc.mealType);
    setSchedEnabled(sc.enabled);
    setSchedDining(sc.diningTime);
    setSchedDeadline(sc.deadlineTime ?? '');
    setSchedLeadHours(String(sc.createLeadHours));
    setSchedWeekdays(sc.weekdays.length > 0 ? sc.weekdays : [0, 1, 2, 3, 4, 5, 6]);
    setSchedEditorDismissed(false);
    setSchedEditorOpen(true);
    if (!isDesktop) setSchedSheetOpen(true);
  };

  const closeScheduleEditor = () => {
    setSchedSheetOpen(false);
    setSchedEditorOpen(false);
    setSchedEditorDismissed(true);
  };

  const toggleSchedWeekday = (day: number) => {
    setSchedWeekdays((prev) =>
      prev.includes(day)
        ? prev.length > 1
          ? prev.filter((d) => d !== day)
          : prev
        : [...prev, day].sort((a, b) => a - b),
    );
  };

  const handleSaveSchedule = async () => {
    const trimmed = schedName.trim();
    if (!trimmed) {
      toast.error(t('err.scheduleName'));
      return;
    }
    const leadHours = Math.max(
      0,
      Math.min(72, Math.round(Number(schedLeadHours) || 0)),
    );
    const payload: Partial<Omit<MealScheduleItem, 'id'>> = {
      name: trimmed,
      mealType: schedType,
      enabled: schedEnabled,
      diningTime: schedDining || MEAL_TYPE_MAP[schedType].defaultDining,
      deadlineTime: schedDeadline.trim() || null,
      createLeadHours: leadHours,
      weekdays: schedWeekdays,
    };

    setSchedSaving(true);
    try {
      if (editingSched) {
        await api.admin.updateSchedule(editingSched.id, payload);
      } else {
        await api.admin.createSchedule(payload);
      }
      setSchedSheetOpen(false);
      await loadAll();
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setSchedSaving(false);
    }
  };

  const handleQuickToggleSchedule = async (
    sc: MealScheduleItem,
    nextEnabled: boolean,
  ) => {
    try {
      await api.admin.updateSchedule(sc.id, { enabled: nextEnabled });
      if (editingSched?.id === sc.id) {
        setSchedEnabled(nextEnabled);
      }
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    }
  };

  const handleConfirmDeleteSchedule = async () => {
    if (!deleteSchedTarget) return;
    try {
      const deletedId = deleteSchedTarget.id;
      await api.admin.deleteSchedule(deletedId);
      setDeleteSchedTarget(null);
      if (editingSched?.id === deletedId) {
        setEditingSched(null);
        setSchedEditorOpen(false);
        setSchedSheetOpen(false);
      }
      await loadAll();
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    }
  };

  const handleRunSchedulesNow = async () => {
    if (runningSchedules) return;
    setRunningSchedules(true);
    try {
      const res = await api.admin.runSchedules();
      toast.success(
        t('admin.runResult', {
          c: res.created,
          s: res.started,
          f: res.finished,
          p: res.purged,
        }),
      );
      await refreshBootstrap();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setRunningSchedules(false);
    }
  };

  // ── 6. Storage Config Handlers ──
  const buildStoragePayload = (): StorageSettingsData => {
    const trimmedSecret = secretDraft.trim();
    const wire: StorageSettingsWire = {
      driver: storageDriver,
      s3: {
        ...s3Form,
        secretAccessKey: trimmedSecret || undefined,
      },
      secret: trimmedSecret || undefined,
    };
    return wire;
  };

  const handleTestStorage = async () => {
    if (testingStorage) return;
    setTestingStorage(true);
    setStorageTestResult(null);
    try {
      const res = await api.admin.testStorage(buildStoragePayload());
      setStorageTestResult(res);
      if (res.ok) {
        toast.success(t('storage.testOk'));
      } else {
        const failKey = res.step ? `storage.fail.${res.step}` : '';
        const translated = failKey ? t(failKey) : '';
        toast.error(
          translated && translated !== failKey
            ? translated
            : res.message || t('err.network'),
        );
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setTestingStorage(false);
    }
  };

  const handleSaveStorage = async () => {
    if (savingStorage) return;
    setSavingStorage(true);
    try {
      await api.admin.saveStorage(buildStoragePayload());
      toast.success(t('common.saved'));
      setStorageTestResult(null);
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setSavingStorage(false);
    }
  };

  // ── 7. API Tokens Handlers ──
  const handleCreateToken = async () => {
    const trimmed = newTokenName.trim();
    if (!trimmed || creatingToken) return;
    setCreatingToken(true);
    try {
      const res = await api.admin.createToken({
        name: trimmed,
        preset: 'recorder',
      });
      setFreshToken({ token: res.token, name: trimmed });
      setRevealFreshToken(false);
      setNewTokenName('');
      await loadAll();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setCreatingToken(false);
    }
  };

  const handleConfirmRevokeToken = async () => {
    if (!revokeTokenTarget || revokingToken) return;
    setRevokingToken(true);
    try {
      await api.admin.revokeToken(revokeTokenTarget.id);
      setRevokeTokenTarget(null);
      await loadAll();
      toast.success(t('common.saved'));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : t('err.network'));
    } finally {
      setRevokingToken(false);
    }
  };

  // ── 8. Backup Import Handlers ──
  const handlePickBackupFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        format?: string;
        kind?: string;
        tables?: Record<string, unknown[]>;
        files?: Record<string, string>;
      };
      if (parsed.format !== 'gancook-backup') {
        toast.error(t('data.err.BAD_FORMAT'));
        return;
      }
      const kind = parsed.kind === 'dishes' ? 'dishes' : 'full';
      const tables = parsed.tables ?? {};
      setBackupPreview({
        file,
        kind,
        membersCount: Array.isArray(tables.users) ? tables.users.length : 0,
        dishesCount: Array.isArray(tables.dishes) ? tables.dishes.length : 0,
        mealsCount: Array.isArray(tables.meals) ? tables.meals.length : 0,
        filesCount: parsed.files ? Object.keys(parsed.files).length : 0,
      });
    } catch {
      toast.error(t('data.err.BAD_FORMAT'));
    }
  };

  const handleConfirmImportBackup = async () => {
    if (!backupPreview || importingBackup) return;
    setImportingBackup(true);
    try {
      const res = await api.admin.importBackup(backupPreview.file);
      const summary = res.summary as
        | {
            kind?: 'full' | 'dishes';
            records?: number;
            rows?: number;
            files?: number;
            added?: number;
            skipped?: number;
          }
        | undefined;
      if ((summary?.kind ?? backupPreview.kind) === 'dishes') {
        toast.success(
          t('data.doneDishes', {
            a: summary?.added ?? 0,
            s: summary?.skipped ?? 0,
          }),
        );
      } else {
        toast.success(
          t('data.doneFull', {
            n: summary?.records ?? summary?.rows ?? 0,
            f: summary?.files ?? 0,
          }),
        );
      }
      setBackupPreview(null);
      await Promise.all([loadAll(), refreshBootstrap()]);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : '';
      const mapped = code ? t(`data.err.${code}`) : '';
      toast.error(
        mapped && mapped !== `data.err.${code}`
          ? mapped
          : err instanceof ApiError
            ? err.message
            : t('data.err.IMPORT_FAILED'),
      );
    } finally {
      setImportingBackup(false);
    }
  };

  // Compute 4-step Storage test display steps
  const storageTestSteps = useMemo(() => {
    if (!storageTestResult) return [];
    const steps: Array<{
      key: 'put' | 'get' | 'public' | 'delete';
      label: string;
    }> = [
      { key: 'put', label: locale === 'zh' ? '1. 上传 300KB 对象 (PUT)' : '1. Upload 300KB object (PUT)' },
      { key: 'get', label: locale === 'zh' ? '2. 回读校验完整字节 (GET)' : '2. Read & verify bytes (GET)' },
      ...(s3Form.publicBase.trim()
        ? [{ key: 'public' as const, label: locale === 'zh' ? '3. 公开域名访问检测' : '3. Public CDN URL check' }]
        : []),
      {
        key: 'delete',
        label: s3Form.publicBase.trim()
          ? locale === 'zh'
            ? '4. 清理测试文件 (DELETE)'
            : '4. Clean up test object (DELETE)'
          : locale === 'zh'
            ? '3. 清理测试文件 (DELETE)'
            : '3. Clean up test object (DELETE)',
      },
    ];

    const failStep = storageTestResult.step;
    let failedSeen = failStep === 'config';
    return steps.map((s) => {
      if (storageTestResult.ok) {
        return { ...s, status: 'pass' as const };
      }
      if (failedSeen) {
        return { ...s, status: 'skipped' as const };
      }
      if (failStep === s.key) {
        failedSeen = true;
        return { ...s, status: 'fail' as const };
      }
      return { ...s, status: 'pass' as const };
    });
  }, [storageTestResult, s3Form.publicBase, locale]);

  const tabItems: ReadonlyArray<{
    value: AdminTab;
    label: string;
    renderIcon: (active: boolean) => React.ReactNode;
  }> = [
    {
      value: 'family',
      label: locale === 'zh' ? '家庭与成员' : 'Family',
      renderIcon: (active) => <ShieldIcon size={15} active={active} />,
    },
    {
      value: 'menu',
      label: locale === 'zh' ? '菜谱与海报' : 'Menu & Posters',
      renderIcon: (active) => <UtensilsIcon size={15} active={active} />,
    },
    {
      value: 'schedules',
      label: locale === 'zh' ? '定时饭局' : 'Schedules',
      renderIcon: (active) => <CalendarIcon size={15} active={active} />,
    },
    {
      value: 'storage',
      label: locale === 'zh' ? '存储与数据' : 'Storage & Data',
      renderIcon: (active) => <SettingsIcon size={15} active={active} />,
    },
  ];

  const apiOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://gancook.local';

  // Reusable Editor Forms (Rendered inline on desktop split-pane, or inside DialogSheet on mobile)
  const categoryFormBody = (
    <div className="space-y-4">
      {!editingCat && (
        <div>
          <FieldLabel htmlFor="cat-parent">{t('dishform.category')}</FieldLabel>
          <select
            id="cat-parent"
            value={catParentId}
            onChange={(e) => setCatParentId(e.target.value)}
            className={SELECT_V2_CLASS}
          >
            <option value="">
              {locale === 'zh' ? '作为顶层大类' : 'Top-level category'}
            </option>
            {topLevelCreatableParents.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
      )}

      <div>
        <FieldLabel htmlFor="cat-name">{t('catmgr.name')}</FieldLabel>
        <Input
          id="cat-name"
          maxLength={10}
          value={catName}
          placeholder={t('catmgr.namePh')}
          onChange={(e) => setCatName(e.target.value)}
          onKeyDown={(e) => {
            if (isEnterSubmit(e)) void handleSaveCategory();
          }}
        />
      </div>

      <div>
        <FieldLabel htmlFor="cat-badge">{t('catmgr.badge')}</FieldLabel>
        <Input
          id="cat-badge"
          maxLength={6}
          value={catBadge}
          placeholder={t('catmgr.badgePh')}
          onChange={(e) => setCatBadge(e.target.value)}
          onKeyDown={(e) => {
            if (isEnterSubmit(e)) void handleSaveCategory();
          }}
        />
      </div>
    </div>
  );

  const featureFormBody = (
    <div className="space-y-4">
      <div>
        <FieldLabel htmlFor="feat-dish">{t('feature.dish')}</FieldLabel>
        <select
          id="feat-dish"
          value={featDishId}
          onChange={(e) => setFeatDishId(e.target.value)}
          className={SELECT_V2_CLASS}
        >
          <option value="">{t('err.pickDish')}</option>
          {dishes.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
      </div>

      <div>
        <FieldLabel htmlFor="feat-title">{t('feature.title')}</FieldLabel>
        <Input
          id="feat-title"
          maxLength={12}
          value={featTitle}
          placeholder={t('feature.titlePh')}
          onChange={(e) => setFeatTitle(e.target.value)}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <FieldLabel htmlFor="feat-start">{t('feature.start')}</FieldLabel>
          <Input
            id="feat-start"
            type="date"
            value={featStart}
            onChange={(e) => setFeatStart(e.target.value)}
          />
        </div>
        <div>
          <FieldLabel htmlFor="feat-end">{t('feature.end')}</FieldLabel>
          <Input
            id="feat-end"
            type="date"
            value={featEnd}
            onChange={(e) => setFeatEnd(e.target.value)}
          />
        </div>
      </div>
      <p className="text-[12px] text-ink-muted">{t('feature.dateHint')}</p>

      <div className="space-y-2">
        <FieldLabel hint={t('feature.posterHint')}>
          {t('feature.poster')}
        </FieldLabel>
        {(featPosterPreview ||
          (!featRemovePoster && editingFeat?.posterPath)) && (
          <div className="relative aspect-[16/9] overflow-hidden rounded-[16px] bg-surface-muted">
            <img
              src={
                featPosterPreview ?? uploadUrl(editingFeat?.posterPath) ?? ''
              }
              alt=""
              className="h-full w-full object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
            />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <PhotoPickerPair
            onFiles={(files) => void handlePickFeaturePoster(files)}
            disabled={featSaving}
          />
          {editingFeat?.posterPath && !featRemovePoster && !featPosterFile && (
            <Button
              variant="ghost"
              size="md"
              onClick={() => setFeatRemovePoster(true)}
            >
              {t('feature.posterRemove')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );

  const scheduleFormBody = (
    <div className="space-y-4">
      <div>
        <FieldLabel htmlFor="sched-name">{t('catmgr.name')}</FieldLabel>
        <Input
          id="sched-name"
          maxLength={20}
          value={schedName}
          placeholder={locale === 'zh' ? '例如：每日晚餐' : 'e.g. Daily Dinner'}
          onChange={(e) => setSchedName(e.target.value)}
        />
      </div>

      <div>
        <FieldLabel>{t('create.mealType')}</FieldLabel>
        <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5">
          {MEAL_TYPES.map((mt) => {
            const active = schedType === mt.key;
            return (
              <button
                key={mt.key}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setSchedType(mt.key);
                  if (!editingSched) {
                    setSchedDining(mt.defaultDining);
                    setSchedDeadline(mt.defaultDeadline);
                  }
                }}
                className={cn(
                  'flex min-h-[44px] cursor-pointer items-center justify-center rounded-[12px] border px-2 text-[13px] font-semibold',
                  'transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.96]',
                  active
                    ? 'border-brand-strong bg-brand-wash text-brand-text'
                    : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                )}
              >
                <span className="truncate">{t(mt.labelKey)}</span>
              </button>
            );
          })}
        </div>
      </div>

      <Switch
        checked={schedEnabled}
        onChange={setSchedEnabled}
        label={locale === 'zh' ? '启用这条规则' : 'Enable this rule'}
      />

      <div className="grid grid-cols-2 gap-3">
        <div>
          <FieldLabel htmlFor="sched-dining">
            {t('schedule.diningTime')}
          </FieldLabel>
          <Input
            id="sched-dining"
            type="time"
            value={schedDining}
            onChange={(e) => setSchedDining(e.target.value)}
          />
        </div>
        <div>
          <FieldLabel htmlFor="sched-deadline">
            {t('schedule.deadline')}
          </FieldLabel>
          <Input
            id="sched-deadline"
            type="time"
            value={schedDeadline}
            onChange={(e) => setSchedDeadline(e.target.value)}
          />
        </div>
      </div>

      <div>
        <FieldLabel htmlFor="sched-lead" hint={t('schedule.hoursBefore')}>
          {t('schedule.openLead')}
        </FieldLabel>
        <Input
          id="sched-lead"
          type="text"
          inputMode="numeric"
          value={schedLeadHours}
          onChange={(e) => setSchedLeadHours(e.target.value)}
          className="tabular-nums"
        />
      </div>

      <div>
        <FieldLabel>
          {locale === 'zh' ? '生效星期' : 'Repeat weekdays'}
        </FieldLabel>
        <div className="-mx-1.5 grid grid-cols-7 gap-1 sm:mx-0">
          {WEEKDAY_KEYS.map((wk, dIdx) => {
            const active = schedWeekdays.includes(dIdx);
            return (
              <button
                key={wk}
                type="button"
                aria-pressed={active}
                onClick={() => toggleSchedWeekday(dIdx)}
                className={cn(
                  'flex min-h-[44px] cursor-pointer items-center justify-center rounded-[12px] border text-[13px] font-semibold',
                  'transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.94]',
                  active
                    ? 'border-brand-strong bg-brand text-brand-fg'
                    : 'border-hairline bg-surface text-ink-secondary hover:border-hairline-strong hover:text-ink',
                )}
              >
                {t(wk)}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );

  if (loading && !overview) {
    return (
      <div className="space-y-4">
        <PageHeader title={t('admin.title')} backTo="/me" />
        <CardSkeleton rows={3} />
        <CardSkeleton rows={3} />
      </div>
    );
  }

  if (!overview || error) {
    return (
      <div className="space-y-4">
        <PageHeader title={t('admin.title')} backTo="/me" />
        <EmptyState
          icon={<ShieldIcon size={22} />}
          title={error ?? t('err.network')}
          action={
            <Button
              variant="secondary"
              size="md"
              leadingIcon={<RefreshCwIcon size={15} />}
              onClick={() => {
                setLoading(true);
                void loadAll();
              }}
            >
              {t('common.retry')}
            </Button>
          }
        />
      </div>
    );
  }

  const displayedFreshToken = freshToken
    ? revealFreshToken
      ? freshToken.token
      : maskSecretToken(freshToken.token)
    : '';

  const freshCurlCommand = freshToken
    ? `curl -H "Authorization: Bearer ${freshToken.token}" "${apiOrigin}/api/v1/agent/context"`
    : '';

  const displayedCurlCommand = freshToken
    ? `curl -H "Authorization: Bearer ${displayedFreshToken}" \\\n  "${apiOrigin}/api/v1/agent/context"`
    : '';

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('admin.title')}
        subtitle={`v${overview.version} · ${overview.settings.familyName}`}
        backTo="/me"
      />

      {/* V2 Tab Navigation: Independent LayoutGroup Pills on Mobile (< lg), Isolated Underline on Desktop (lg+) */}
      <nav aria-label={t('admin.title')}>
        {!isDesktop ? (
          <LayoutGroup id="admin-mobile-tabs">
            <div
              role="tablist"
              className="gc-scroll-x gc-scroll-x-fade flex items-center gap-2 pb-1"
            >
              {tabItems.map((item) => {
                const active = tab === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    data-admin-tab={item.value}
                    aria-selected={active}
                    onClick={() => setTab(item.value)}
                    className={cn(
                      'group/atab relative inline-flex min-h-[44px] shrink-0 cursor-pointer select-none items-center justify-center rounded-full px-4 text-[13px] whitespace-nowrap transition-colors duration-150',
                      'focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--border-focus)]',
                      active
                        ? 'font-semibold text-action-fg'
                        : 'bg-surface-muted font-medium text-ink-secondary hover:text-ink',
                    )}
                  >
                    {active && (
                      <m.span
                        layoutId="admin-mobile-tab-pill"
                        data-admin-mobile-pill="true"
                        transition={reduceMotion ? { duration: 0 } : SPRINGS.snappy}
                        className="pointer-events-none absolute inset-0 rounded-full bg-action"
                      />
                    )}
                    <span
                      data-press-inner="true"
                      className="relative z-10 inline-flex items-center gap-1.5 transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/atab:scale-[0.94] motion-reduce:group-active/atab:scale-100"
                    >
                      {item.renderIcon(active)}
                      <span>{item.label}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        ) : (
          <LayoutGroup id="admin-desktop-tabs">
            <div
              role="tablist"
              className="flex items-center gap-7 border-b border-hairline"
            >
              {tabItems.map((item) => {
                const active = tab === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    role="tab"
                    data-admin-tab={item.value}
                    aria-selected={active}
                    onClick={() => setTab(item.value)}
                    className={cn(
                      'group/adtab relative inline-flex min-h-[46px] cursor-pointer select-none items-center px-1 text-[15px] whitespace-nowrap transition-colors duration-150',
                      'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                      active
                        ? 'font-semibold text-ink'
                        : 'font-medium text-ink-muted hover:text-ink',
                    )}
                  >
                    <span
                      data-press-inner="true"
                      className="inline-flex items-center gap-2 transition-[transform,scale] duration-100 ease-[var(--ease-out)] group-active/adtab:scale-[0.96] motion-reduce:group-active/adtab:scale-100"
                    >
                      {item.renderIcon(active)}
                      <span>{item.label}</span>
                    </span>
                    {active && (
                      <m.span
                        layoutId="admin-tab-underline"
                        data-admin-desktop-underline="true"
                        transition={reduceMotion ? { duration: 0 } : SPRINGS.snappy}
                        className="absolute inset-x-0 -bottom-px h-[2px] rounded-full bg-brand-indicator"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </LayoutGroup>
        )}
      </nav>

      {/* ===================================================================
          TAB 1: FAMILY SETTINGS & MEMBERS (Split-pane on Desktop, Stack on Mobile)
         =================================================================== */}
      <m.div
        key={`admin-tab-stage-${tab}`}
        initial={reduceMotion ? false : { opacity: 0.85, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { duration: 0.15, ease: EASINGS.out }}
      >
      {tab === 'family' && (
        <div
          data-admin-desktop-split="family"
          className="space-y-8 lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.95fr)] lg:items-start lg:gap-10 lg:space-y-0"
        >
          {/* Left on Desktop: Members List */}
          <section className="space-y-3 order-2 lg:order-1">
            <div className="flex items-baseline justify-between gap-2">
              <h2 className="text-[19px] font-bold tracking-[-0.02em] text-ink">
                {t('admin.members', { n: overview.members.length })}
              </h2>
              <span className="text-[12px] text-ink-muted">{t('me.admin')}</span>
            </div>

            <div className="divide-y divide-hairline-soft border-y border-hairline">
              {overview.members.map((member) => {
                const isMe = member.id === user.id;
                const busy = busyMemberId === member.id;
                return (
                  <div
                    key={member.id}
                    className="flex min-h-[64px] items-center justify-between gap-3 py-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar
                        name={member.name}
                        avatarPath={member.avatarPath}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-[15px] font-semibold text-ink">
                            {member.name}
                          </span>
                          {isMe && (
                            <span className="text-[12px] font-medium text-ink-muted">
                              {t('members.me')}
                            </span>
                          )}
                        </div>
                        {member.isAdmin && (
                          <span className="text-[12px] font-medium text-brand-text">
                            {t('me.admin')}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <Switch
                        checked={member.isAdmin}
                        disabled={isMe || busy}
                        ariaLabel={
                          member.isAdmin
                            ? t('members.unsetAdmin')
                            : t('members.setAdmin')
                        }
                        onChange={(next) =>
                          void handleToggleMemberAdmin(member, next)
                        }
                      />
                      {!isMe ? (
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={t('members.remove')}
                          onClick={() => setRemoveMemberTarget(member)}
                          className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-danger transition-colors hover:bg-danger-bg disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
                        >
                          <Trash2Icon size={16} />
                        </button>
                      ) : (
                        <span className="size-11 shrink-0" aria-hidden="true" />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Right Sticky Panel on Desktop: Family Settings Editor */}
          <section className="space-y-4 order-1 lg:order-2 lg:sticky lg:top-6 lg:rounded-[20px] lg:border lg:border-hairline lg:bg-surface lg:p-6">
            <div>
              <h2 className="text-[19px] font-bold tracking-[-0.02em] text-ink">
                {t('admin.family')}
              </h2>
              <p className="mt-0.5 text-[13px] text-ink-muted">
                {locale === 'zh'
                  ? '修改家庭名称、注册权限与加入口令'
                  : 'Configure family name, registration, and invite code'}
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <FieldLabel htmlFor="admin-family-name">
                  {t('setup.familyName')}
                </FieldLabel>
                <Input
                  id="admin-family-name"
                  maxLength={20}
                  value={familyName}
                  placeholder={t('setup.familyNamePh')}
                  onChange={(e) => setFamilyName(e.target.value)}
                  onKeyDown={(e) => {
                    if (isEnterSubmit(e)) void handleSaveSettings();
                  }}
                />
              </div>

              <Switch
                checked={registrationOpen}
                onChange={setRegistrationOpen}
                label={t('admin.allowReg')}
                description={t('admin.allowRegDesc')}
              />

              <div>
                <FieldLabel htmlFor="admin-join-code">
                  {t('admin.joinCode')}
                </FieldLabel>
                <div className="relative flex items-center">
                  <Input
                    id="admin-join-code"
                    type={revealJoinCode ? 'text' : 'password'}
                    autoComplete="off"
                    value={joinCode}
                    placeholder={t('admin.joinCodePh')}
                    onChange={(e) => setJoinCode(e.target.value)}
                    onKeyDown={(e) => {
                      if (isEnterSubmit(e)) void handleSaveSettings();
                    }}
                    className="pe-12 font-mono text-[14px]"
                  />
                  <button
                    type="button"
                    data-admin-joincode-toggle="true"
                    aria-pressed={revealJoinCode}
                    aria-label={
                      revealJoinCode
                        ? locale === 'zh'
                          ? '隐藏注册口令'
                          : 'Hide invite code'
                        : locale === 'zh'
                          ? '显示注册口令'
                          : 'Show invite code'
                    }
                    onClick={() => setRevealJoinCode((v) => !v)}
                    className="absolute end-0 inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
                  >
                    <SecretEyeIcon revealed={revealJoinCode} />
                  </button>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button
                  variant="primary"
                  size="md"
                  loading={savingSettings}
                  onClick={() => void handleSaveSettings()}
                >
                  {t('admin.saveSettings')}
                </Button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================
          TAB 2: DISH CATEGORIES & SEASONAL POSTERS (Split-pane Desktop / Drawer Mobile)
         =================================================================== */}
      {tab === 'menu' && (
        <div
          data-admin-desktop-split="menu"
          className="space-y-8 lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.95fr)] lg:items-start lg:gap-10 lg:space-y-0"
        >
          {/* Left Column: Categories Tree + Seasonal Posters List */}
          <div className="space-y-8">
            {/* Categories Tree */}
            <section className="space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[19px] font-bold tracking-[-0.02em] text-ink">
                    {t('catmgr.sectionTitle')}
                  </h2>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                    {t('catmgr.sectionDesc')}
                  </p>
                </div>
                <Button
                  variant={isDesktop && menuEditorKind !== null ? 'secondary' : 'primary'}
                  size="md"
                  className="shrink-0 px-4 text-[14px]"
                  leadingIcon={<PlusIcon size={15} />}
                  onClick={() => openAddCategory('')}
                >
                  {t('catmgr.addMain')}
                </Button>
              </div>

              <div className="divide-y divide-hairline border-y border-hairline">
                {categoryTree.map(({ parent, children }, pIdx) => {
                  const isOther = parent.id === 'other';
                  const movableParents = categoryTree.filter(
                    (n) => n.parent.id !== 'other',
                  );
                  const canMoveUp = !isOther && pIdx > 0;
                  const canMoveDown = !isOther && pIdx < movableParents.length - 1;
                  const parentSelected =
                    isDesktop &&
                    menuEditorKind === 'category' &&
                    editingCat?.id === parent.id;

                  return (
                    <div key={parent.id} className="space-y-2 py-3">
                      {/* Parent Row */}
                      <div
                        className={cn(
                          'flex flex-wrap items-center justify-between gap-2 rounded-[14px] px-2.5 py-1.5 transition-colors',
                          parentSelected && 'bg-brand-wash/45',
                        )}
                      >
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                          <span className="truncate text-[15px] font-semibold text-ink">
                            {parent.name}
                          </span>
                          {parent.badge && (
                            <Badge tone="brand" size="xs">
                              {parent.badge}
                            </Badge>
                          )}
                          <span className="text-[12px] tabular-nums text-ink-muted">
                            {t('catmgr.dishN', { n: parent.dishCount ?? 0 })}
                          </span>
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          {!isOther ? (
                            <>
                              <button
                                type="button"
                                disabled={!canMoveUp || busyCatId === parent.id}
                                aria-label={t('catmgr.up')}
                                onClick={() =>
                                  void handleMoveCategory(parent.id, 'up')
                                }
                                className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-[13px] font-medium text-ink-secondary transition-colors hover:bg-surface-muted disabled:opacity-30"
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                disabled={!canMoveDown || busyCatId === parent.id}
                                aria-label={t('catmgr.down')}
                                onClick={() =>
                                  void handleMoveCategory(parent.id, 'down')
                                }
                                className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-[13px] font-medium text-ink-secondary transition-colors hover:bg-surface-muted disabled:opacity-30"
                              >
                                ↓
                              </button>
                              <button
                                type="button"
                                data-admin-edit-cat={parent.id}
                                onClick={() => openEditCategory(parent)}
                                className="inline-flex min-h-[44px] min-w-[48px] cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-semibold text-ink transition-colors hover:bg-surface-muted"
                              >
                                {locale === 'zh' ? '编辑' : 'Edit'}
                              </button>
                              <button
                                type="button"
                                aria-label={t('common.delete')}
                                onClick={() => setDeleteCatTarget(parent)}
                                className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-danger transition-colors hover:bg-danger-bg"
                              >
                                <Trash2Icon size={15} />
                              </button>
                            </>
                          ) : (
                            <Badge tone="neutral" size="xs">
                              {locale === 'zh' ? '系统保留' : 'Protected'}
                            </Badge>
                          )}
                        </div>
                      </div>

                      {/* Child Subcategories */}
                      {!isOther && (
                        <div className="space-y-1 pl-4">
                          {children.map((sub, sIdx) => {
                            const subSelected =
                              isDesktop &&
                              menuEditorKind === 'category' &&
                              editingCat?.id === sub.id;
                            return (
                              <div
                                key={sub.id}
                                className={cn(
                                  'flex flex-wrap items-center justify-between gap-2 rounded-[12px] px-2.5 py-1 transition-colors',
                                  subSelected
                                    ? 'bg-brand-wash/45'
                                    : 'bg-surface-muted/45',
                                )}
                              >
                                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                                  <span className="truncate text-[13.5px] font-medium text-ink">
                                    {sub.name}
                                  </span>
                                  {sub.badge && (
                                    <Badge tone="neutral" size="xs">
                                      {sub.badge}
                                    </Badge>
                                  )}
                                  <span className="text-[11.5px] tabular-nums text-ink-muted">
                                    {t('catmgr.dishN', {
                                      n: sub.dishCount ?? 0,
                                    })}
                                  </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-0.5">
                                  <button
                                    type="button"
                                    disabled={sIdx === 0 || busyCatId === sub.id}
                                    aria-label={t('catmgr.up')}
                                    onClick={() =>
                                      void handleMoveCategory(sub.id, 'up')
                                    }
                                    className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-[12px] text-ink-secondary hover:bg-surface-muted disabled:opacity-30"
                                  >
                                    ↑
                                  </button>
                                  <button
                                    type="button"
                                    disabled={
                                      sIdx === children.length - 1 ||
                                      busyCatId === sub.id
                                    }
                                    aria-label={t('catmgr.down')}
                                    onClick={() =>
                                      void handleMoveCategory(sub.id, 'down')
                                    }
                                    className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-[12px] text-ink-secondary hover:bg-surface-muted disabled:opacity-30"
                                  >
                                    ↓
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditCategory(sub)}
                                    className="inline-flex min-h-[44px] min-w-[48px] cursor-pointer items-center justify-center rounded-full px-3 text-[12.5px] font-medium text-ink-secondary hover:bg-surface-muted hover:text-ink"
                                  >
                                    {locale === 'zh' ? '编辑' : 'Edit'}
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={t('common.delete')}
                                    onClick={() => setDeleteCatTarget(sub)}
                                    className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-danger hover:bg-danger-bg"
                                  >
                                    <Trash2Icon size={14} />
                                  </button>
                                </div>
                              </div>
                            );
                          })}

                          <button
                            type="button"
                            onClick={() => openAddCategory(parent.id)}
                            className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center gap-1.5 px-2 text-[13px] font-semibold text-brand-text hover:underline"
                          >
                            <PlusIcon size={13} />
                            <span>
                              {children.length === 0
                                ? t('catmgr.subs')
                                : t('catmgr.addSubPh')}
                            </span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <p className="text-[12px] text-ink-muted">{t('catmgr.hint')}</p>
            </section>

            {/* Seasonal Posters Manager */}
            <section className="space-y-3.5 border-t border-hairline pt-6">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[19px] font-bold tracking-[-0.02em] text-ink">
                    {t('feature.sectionTitle')}
                  </h2>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                    {t('feature.sectionDesc')}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="md"
                  className="shrink-0 px-4 text-[14px]"
                  leadingIcon={<SparklesIcon size={14} />}
                  disabled={dishes.length === 0}
                  onClick={openAddFeature}
                >
                  {t('common.add')}
                </Button>
              </div>

              {overview.features.length === 0 ? (
                <div className="rounded-[16px] bg-surface-muted/50 px-4 py-6 text-center text-[13px] text-ink-muted">
                  {t('feature.none')}
                </div>
              ) : (
                <div className="divide-y divide-hairline-soft border-y border-hairline">
                  {overview.features.map((feat, idx) => {
                    const status = getFeatureStatus(feat, today);
                    const imgSrc = uploadUrl(
                      feat.posterPath ?? feat.dishImagePath,
                    );
                    const featSelected =
                      isDesktop &&
                      menuEditorKind === 'feature' &&
                      editingFeat?.id === feat.id;

                    return (
                      <div
                        key={feat.id}
                        className={cn(
                          'flex flex-wrap items-center justify-between gap-3 rounded-[14px] px-2 py-3 transition-colors',
                          featSelected && 'bg-brand-wash/45',
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          {imgSrc ? (
                            <img
                              src={imgSrc}
                              alt={feat.dishName ?? ''}
                              loading="lazy"
                              className="h-14 w-20 shrink-0 rounded-[12px] bg-surface-muted object-cover outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
                            />
                          ) : (
                            <div className="flex h-14 w-20 shrink-0 items-center justify-center rounded-[12px] bg-surface-muted text-ink-subtle">
                              <ImageIcon size={18} />
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[14px] font-semibold text-ink">
                                {feat.title || feat.dishName}
                              </span>
                              <Badge
                                tone={
                                  status === 'live'
                                    ? 'success'
                                    : status === 'upcoming'
                                      ? 'info'
                                      : 'neutral'
                                }
                                size="xs"
                              >
                                {t(`feature.${status}`)}
                              </Badge>
                            </div>
                            {feat.title && feat.dishName && (
                              <div className="truncate text-[12.5px] text-ink-secondary">
                                {feat.dishName}
                              </div>
                            )}
                            <div className="mt-0.5 text-[11.5px] tabular-nums text-ink-muted">
                              {feat.startDate || feat.endDate
                                ? `${feat.startDate ?? '…'} → ${feat.endDate ?? '∞'}`
                                : t('feature.anytime')}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() => void handleMoveFeature(feat.id, 'up')}
                            aria-label={t('catmgr.up')}
                            className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-[13px] text-ink-secondary hover:bg-surface-muted disabled:opacity-30"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            disabled={idx === overview.features.length - 1}
                            onClick={() =>
                              void handleMoveFeature(feat.id, 'down')
                            }
                            aria-label={t('catmgr.down')}
                            className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-[13px] text-ink-secondary hover:bg-surface-muted disabled:opacity-30"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            data-admin-edit-feat={feat.id}
                            onClick={() => openEditFeature(feat)}
                            className="inline-flex min-h-[44px] min-w-[48px] cursor-pointer items-center justify-center rounded-full px-3 text-[13px] font-semibold text-ink hover:bg-surface-muted"
                          >
                            {locale === 'zh' ? '编辑' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            aria-label={t('common.delete')}
                            onClick={() => setDeleteFeatTarget(feat)}
                            className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-danger hover:bg-danger-bg"
                          >
                            <Trash2Icon size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <p className="text-[12px] text-ink-muted">{t('feature.hint')}</p>
            </section>
          </div>

          {/* Right Sticky Inline Editor Pane (Desktop Only) */}
          <aside
            data-admin-desktop-editor="menu"
            className="hidden lg:sticky lg:top-6 lg:block"
          >
            <m.div
              key={`menu-ed-${menuEditorKind ?? 'empty'}-${editingCat?.id ?? editingFeat?.id ?? 'new'}`}
              initial={reduceMotion ? false : { opacity: 0.85, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduceMotion ? { duration: 0 } : { duration: 0.15, ease: EASINGS.out }}
            >
            {menuEditorKind === 'category' ? (
              <div className="space-y-5 rounded-[20px] border border-hairline bg-surface p-6">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[11.5px] font-semibold tracking-[0.04em] text-brand-text uppercase">
                      {locale === 'zh' ? '分类编辑' : 'Category editor'}
                    </span>
                    <h3 className="mt-0.5 truncate text-[18px] font-bold text-ink">
                      {editingCat
                        ? t('catmgr.editTitle', { name: editingCat.name })
                        : catParentId
                          ? t('catmgr.addSubPh')
                          : t('catmgr.addMain')}
                    </h3>
                  </div>
                  <button
                    type="button"
                    aria-label={t('common.close')}
                    onClick={closeMenuEditor}
                    className="-mr-1.5 -mt-1.5 inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-surface-muted hover:text-ink"
                  >
                    <XIcon size={16} />
                  </button>
                </div>

                {categoryFormBody}

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <Button
                    variant="secondary"
                    disabled={catSaving}
                    onClick={closeMenuEditor}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    variant="primary"
                    loading={catSaving}
                    onClick={() => void handleSaveCategory()}
                  >
                    {t('common.save')}
                  </Button>
                </div>

                {editingCat && editingCat.id !== 'other' && (
                  <div className="flex items-center justify-between gap-3 border-t border-hairline pt-4">
                    <span className="text-[12px] text-ink-muted">
                      {locale === 'zh'
                        ? '删除后菜品会归入「其他」'
                        : 'Dishes will move to Other'}
                    </span>
                    <Button
                      variant="danger"
                      size="md"
                      leadingIcon={<Trash2Icon size={14} />}
                      onClick={() => setDeleteCatTarget(editingCat)}
                    >
                      {t('common.delete')}
                    </Button>
                  </div>
                )}
              </div>
            ) : menuEditorKind === 'feature' ? (
              <div className="space-y-5 rounded-[20px] border border-hairline bg-surface p-6">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[11.5px] font-semibold tracking-[0.04em] text-brand-text uppercase">
                      {locale === 'zh' ? '海报编辑' : 'Poster editor'}
                    </span>
                    <h3 className="mt-0.5 truncate text-[18px] font-bold text-ink">
                      {editingFeat ? t('feature.editTitle') : t('feature.add')}
                    </h3>
                  </div>
                  <button
                    type="button"
                    aria-label={t('common.close')}
                    onClick={closeMenuEditor}
                    className="-mr-1.5 -mt-1.5 inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-surface-muted hover:text-ink"
                  >
                    <XIcon size={16} />
                  </button>
                </div>

                {featureFormBody}

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <Button
                    variant="secondary"
                    disabled={featSaving}
                    onClick={closeMenuEditor}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    variant="primary"
                    loading={featSaving}
                    onClick={() => void handleSaveFeature()}
                  >
                    {t('common.save')}
                  </Button>
                </div>

                {editingFeat && (
                  <div className="flex items-center justify-between gap-3 border-t border-hairline pt-4">
                    <span className="text-[12px] text-ink-muted">
                      {locale === 'zh'
                        ? '仅撤下当季海报，不删除菜品'
                        : 'Removes banner only, keeps dish'}
                    </span>
                    <Button
                      variant="danger"
                      size="md"
                      leadingIcon={<Trash2Icon size={14} />}
                      onClick={() => setDeleteFeatTarget(editingFeat)}
                    >
                      {t('feature.delete')}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4 rounded-[20px] border border-dashed border-hairline bg-surface-muted/40 p-8 text-center">
                <p className="text-[15px] font-semibold text-ink">
                  {locale === 'zh'
                    ? '选择左侧分类或海报进行编辑'
                    : 'Select a category or poster to edit'}
                </p>
                <p className="text-[13px] text-ink-muted">
                  {locale === 'zh'
                    ? '也可以直接新建菜品大类或当季推荐海报。'
                    : 'Or create a new category or seasonal poster.'}
                </p>
                <div className="flex items-center justify-center gap-2.5 pt-1">
                  <Button
                    variant="primary"
                    size="md"
                    leadingIcon={<PlusIcon size={15} />}
                    onClick={() => openAddCategory('')}
                  >
                    {t('catmgr.addMain')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    disabled={dishes.length === 0}
                    onClick={openAddFeature}
                  >
                    {t('feature.add')}
                  </Button>
                </div>
              </div>
            )}
            </m.div>
          </aside>
        </div>
      )}

      {/* ===================================================================
          TAB 3: MEAL SCHEDULES MANAGER (Split-pane Desktop / Drawer Mobile)
         =================================================================== */}
      {tab === 'schedules' && (
        <div
          data-admin-desktop-split="schedules"
          className="space-y-8 lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.95fr)] lg:items-start lg:gap-10 lg:space-y-0"
        >
          {/* Left Column: Schedule Rules List */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-[19px] font-bold tracking-[-0.02em] text-ink">
                  {t('admin.autoMeals')}
                </h2>
                <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                  {t('admin.autoMealsDesc')}
                </p>
              </div>
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="md"
                  className="px-4 text-[13.5px]"
                  loading={runningSchedules}
                  leadingIcon={
                    <RefreshCwIcon
                      size={14}
                      className={cn(runningSchedules && 'animate-spin motion-reduce:animate-none')}
                    />
                  }
                  onClick={() => void handleRunSchedulesNow()}
                >
                  {t('admin.runNow')}
                </Button>
                <Button
                  variant={isDesktop && schedEditorOpen ? 'secondary' : 'primary'}
                  size="md"
                  className="px-4 text-[13.5px]"
                  leadingIcon={<PlusIcon size={15} />}
                  onClick={openAddSchedule}
                >
                  {t('schedule.add')}
                </Button>
              </div>
            </div>

            {overview.schedules.length === 0 ? (
              <div className="rounded-[16px] bg-surface-muted/50 px-4 py-8 text-center text-[13px] text-ink-muted">
                {locale === 'zh' ? '还没有自动饭局规则' : 'No auto-meal rules yet'}
              </div>
            ) : (
              <div className="divide-y divide-hairline border-y border-hairline">
                {overview.schedules.map((sc) => {
                  const meta = MEAL_TYPE_MAP[sc.mealType] ?? MEAL_TYPE_MAP.dinner;
                  const selected =
                    isDesktop && schedEditorOpen && editingSched?.id === sc.id;

                  return (
                    <div
                      key={sc.id}
                      className={cn(
                        'space-y-2.5 rounded-[14px] px-2.5 py-3.5 transition-colors duration-150',
                        !sc.enabled && 'opacity-65',
                        selected && 'bg-brand-wash/45',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-[15px] font-semibold text-ink">
                            {sc.name}
                          </span>
                          <Badge tone="neutral" size="xs">
                            {t(meta.labelKey)}
                          </Badge>
                        </div>

                        <Switch
                          checked={sc.enabled}
                          ariaLabel={sc.name}
                          onChange={(next) =>
                            void handleQuickToggleSchedule(sc, next)
                          }
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] tabular-nums text-ink-secondary">
                        <span>
                          {t('schedule.diningTime')} {sc.diningTime}
                        </span>
                        <span>
                          {t('schedule.deadline')}{' '}
                          {sc.deadlineTime || `-${sc.deadlineLeadMinutes}m`}
                        </span>
                        <span>
                          {t('schedule.openLead')} {sc.createLeadHours}h
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="flex items-center gap-1">
                          {WEEKDAY_KEYS.map((wk, dIdx) => {
                            const on = sc.weekdays.includes(dIdx);
                            return (
                              <span
                                key={wk}
                                className={cn(
                                  'inline-flex size-6 items-center justify-center rounded-full text-[11px] font-semibold',
                                  on
                                    ? 'bg-brand-wash text-brand-text'
                                    : 'bg-surface-muted text-ink-subtle',
                                )}
                              >
                                {t(wk)}
                              </span>
                            );
                          })}
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            data-admin-edit-sched={sc.id}
                            onClick={() => openEditSchedule(sc)}
                            className="inline-flex min-h-[44px] min-w-[52px] cursor-pointer items-center justify-center rounded-full px-3.5 text-[13px] font-semibold text-ink transition-colors hover:bg-surface-muted"
                          >
                            {locale === 'zh' ? '编辑' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            aria-label={t('common.delete')}
                            onClick={() => setDeleteSchedTarget(sc)}
                            className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-danger transition-colors hover:bg-danger-bg"
                          >
                            <Trash2Icon size={15} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Right Sticky Inline Schedule Editor (Desktop Only) */}
          <aside
            data-admin-desktop-editor="schedules"
            className="hidden lg:sticky lg:top-6 lg:block"
          >
            <m.div
              key={`sched-ed-${schedEditorOpen ? (editingSched?.id ?? 'new') : 'empty'}`}
              initial={reduceMotion ? false : { opacity: 0.85, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={reduceMotion ? { duration: 0 } : { duration: 0.15, ease: EASINGS.out }}
            >
            {schedEditorOpen ? (
              <div className="space-y-5 rounded-[20px] border border-hairline bg-surface p-6">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="text-[11.5px] font-semibold tracking-[0.04em] text-brand-text uppercase">
                      {locale === 'zh' ? '规则编辑' : 'Schedule editor'}
                    </span>
                    <h3 className="mt-0.5 truncate text-[18px] font-bold text-ink">
                      {editingSched ? editingSched.name : t('schedule.add')}
                    </h3>
                  </div>
                  <button
                    type="button"
                    aria-label={t('common.close')}
                    onClick={closeScheduleEditor}
                    className="-mr-1.5 -mt-1.5 inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:bg-surface-muted hover:text-ink"
                  >
                    <XIcon size={16} />
                  </button>
                </div>

                {scheduleFormBody}

                <div className="flex items-center justify-end gap-2.5 pt-2">
                  <Button
                    variant="secondary"
                    disabled={schedSaving}
                    onClick={closeScheduleEditor}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    variant="primary"
                    loading={schedSaving}
                    onClick={() => void handleSaveSchedule()}
                  >
                    {t('common.save')}
                  </Button>
                </div>

                {editingSched && (
                  <div className="flex items-center justify-between gap-3 border-t border-hairline pt-4">
                    <span className="text-[12px] text-ink-muted">
                      {locale === 'zh'
                        ? '删除后不再自动生成该时段饭局'
                        : 'Stops future auto-creation for this rule'}
                    </span>
                    <Button
                      variant="danger"
                      size="md"
                      leadingIcon={<Trash2Icon size={14} />}
                      onClick={() => setDeleteSchedTarget(editingSched)}
                    >
                      {t('common.delete')}
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-4 rounded-[20px] border border-dashed border-hairline bg-surface-muted/40 p-8 text-center">
                <p className="text-[15px] font-semibold text-ink">
                  {locale === 'zh'
                    ? '选择左侧规则进行编辑'
                    : 'Select a schedule rule to edit'}
                </p>
                <p className="text-[13px] text-ink-muted">
                  {locale === 'zh'
                    ? '调整开饭时间、点菜截止与生效星期。'
                    : 'Adjust dining time, order deadline, and repeat days.'}
                </p>
                <Button
                  variant="primary"
                  size="md"
                  leadingIcon={<PlusIcon size={15} />}
                  onClick={openAddSchedule}
                >
                  {t('schedule.add')}
                </Button>
              </div>
            )}
            </m.div>
          </aside>
        </div>
      )}

      {/* ===================================================================
          TAB 4: STORAGE (R2/S3), AI API TOKENS & DATA BACKUP
         =================================================================== */}
      {tab === 'storage' && (
        <div
          data-admin-desktop-split="storage"
          className="space-y-8 lg:grid lg:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] lg:items-start lg:gap-10 lg:space-y-0"
        >
          {/* Left Column: Storage Config (Local vs Cloudflare R2 / S3) */}
          <section className="space-y-4">
            <div>
              <h2 className="text-[19px] font-bold tracking-[-0.02em] text-ink">
                {t('storage.title')}
              </h2>
              <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                {t('storage.desc')}
              </p>
            </div>

            <Segmented<'local' | 's3'>
              value={storageDriver}
              onChange={(next) => {
                setStorageDriver(next);
                setStorageTestResult(null);
              }}
              layoutId="admin-storage-driver-pill"
              ariaLabel={t('storage.title')}
              options={[
                {
                  value: 'local',
                  label: locale === 'zh' ? '本机存储' : t('storage.local'),
                },
                {
                  value: 's3',
                  label: 'Cloudflare R2 / S3',
                },
              ]}
            />

            {storageDriver === 'local' ? (
              <div className="space-y-4">
                <p className="rounded-[14px] bg-surface-muted/65 px-4 py-3 text-[13px] leading-relaxed text-ink-secondary">
                  {t('storage.localDesc')}
                </p>
                <div className="flex justify-end">
                  <Button
                    variant="primary"
                    loading={savingStorage}
                    onClick={() => void handleSaveStorage()}
                  >
                    {t('common.save')}
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <p className="rounded-[14px] bg-surface-muted/65 px-4 py-3 text-[13px] leading-relaxed text-ink-secondary">
                  {t('storage.s3Desc')}
                </p>

                <div>
                  <FieldLabel>{t('storage.provider')}</FieldLabel>
                  <Segmented<'r2' | 's3'>
                    value={s3Form.provider}
                    onChange={(next) => {
                      setS3Form((prev) => ({ ...prev, provider: next }));
                      setStorageTestResult(null);
                    }}
                    layoutId="admin-storage-provider-pill"
                    size="sm"
                    ariaLabel={t('storage.provider')}
                    options={[
                      { value: 'r2', label: 'Cloudflare R2' },
                      { value: 's3', label: t('storage.otherS3') },
                    ]}
                  />
                </div>

                {s3Form.provider === 'r2' ? (
                  <div className="space-y-3">
                    <div>
                      <FieldLabel htmlFor="r2-account">Account ID</FieldLabel>
                      <Input
                        id="r2-account"
                        value={s3Form.accountId}
                        placeholder={t('storage.accountPh')}
                        onChange={(e) =>
                          setS3Form((p) => ({ ...p, accountId: e.target.value }))
                        }
                        className="font-mono text-[14px]"
                      />
                    </div>
                    <p className="rounded-[14px] bg-brand-wash/55 px-3.5 py-2.5 text-[12px] leading-relaxed text-brand-wash-fg">
                      {t('storage.r2Help')}
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <FieldLabel htmlFor="s3-endpoint">Endpoint URL</FieldLabel>
                      <Input
                        id="s3-endpoint"
                        value={s3Form.endpoint}
                        placeholder="https://s3.amazonaws.com"
                        onChange={(e) =>
                          setS3Form((p) => ({ ...p, endpoint: e.target.value }))
                        }
                        className="font-mono text-[14px]"
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="s3-region">Region</FieldLabel>
                      <Input
                        id="s3-region"
                        value={s3Form.region}
                        placeholder="us-east-1"
                        onChange={(e) =>
                          setS3Form((p) => ({ ...p, region: e.target.value }))
                        }
                        className="font-mono text-[14px]"
                      />
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <FieldLabel htmlFor="s3-bucket">
                      {t('storage.bucket')}
                    </FieldLabel>
                    <Input
                      id="s3-bucket"
                      value={s3Form.bucket}
                      placeholder="gancook-media"
                      onChange={(e) =>
                        setS3Form((p) => ({ ...p, bucket: e.target.value }))
                      }
                      className="font-mono text-[14px]"
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="s3-prefix">
                      {t('storage.prefix')}
                    </FieldLabel>
                    <Input
                      id="s3-prefix"
                      value={s3Form.prefix}
                      placeholder="gancook/"
                      onChange={(e) =>
                        setS3Form((p) => ({ ...p, prefix: e.target.value }))
                      }
                      className="font-mono text-[14px]"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <FieldLabel htmlFor="s3-ak">Access Key ID</FieldLabel>
                    <Input
                      id="s3-ak"
                      value={s3Form.accessKeyId}
                      autoComplete="off"
                      onChange={(e) =>
                        setS3Form((p) => ({
                          ...p,
                          accessKeyId: e.target.value,
                        }))
                      }
                      className="font-mono text-[14px]"
                    />
                  </div>
                  <div>
                    <FieldLabel htmlFor="s3-sk">Secret Access Key</FieldLabel>
                    <div className="relative flex items-center">
                      <Input
                        id="s3-sk"
                        type={revealS3Secret ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={secretDraft}
                        placeholder={
                          hasSavedSecret
                            ? t('storage.secretSaved', { tail: savedSecretTail })
                            : '••••••••••••••••'
                        }
                        onChange={(e) => setSecretDraft(e.target.value)}
                        className="pe-12 font-mono text-[14px]"
                      />
                      <button
                        type="button"
                        data-admin-s3-secret-toggle="true"
                        aria-pressed={revealS3Secret}
                        aria-label={
                          revealS3Secret
                            ? locale === 'zh'
                              ? '隐藏密钥'
                              : 'Hide secret'
                            : locale === 'zh'
                              ? '显示密钥'
                              : 'Show secret'
                        }
                        onClick={() => setRevealS3Secret((v) => !v)}
                        className="absolute end-0 inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
                      >
                        <SecretEyeIcon revealed={revealS3Secret} />
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <FieldLabel htmlFor="s3-public">
                    {t('storage.publicBase')}
                  </FieldLabel>
                  <Input
                    id="s3-public"
                    value={s3Form.publicBase}
                    placeholder="https://img.example.com"
                    onChange={(e) =>
                      setS3Form((p) => ({ ...p, publicBase: e.target.value }))
                    }
                    className="font-mono text-[14px]"
                  />
                  <p className="mt-1.5 text-[12px] leading-relaxed text-ink-muted">
                    {t('storage.publicHint')}
                  </p>
                </div>

                {/* 4-Step Connectivity Self-Test Output */}
                {storageTestResult && (
                  <div
                    className={cn(
                      'space-y-2 rounded-[16px] border p-4',
                      storageTestResult.ok
                        ? 'border-[var(--tone-success-border)] bg-success-bg/70'
                        : 'border-[var(--tone-danger-border)] bg-danger-bg/70',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cn(
                          'text-[13px] font-semibold',
                          storageTestResult.ok ? 'text-success' : 'text-danger',
                        )}
                      >
                        {storageTestResult.ok
                          ? t('storage.testOk')
                          : storageTestResult.message ||
                            (storageTestResult.step
                              ? t(`storage.fail.${storageTestResult.step}`)
                              : t('err.network'))}
                      </span>
                      {storageTestResult.latencyMs != null && (
                        <span className="rounded-full bg-surface px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-ink">
                          {storageTestResult.latencyMs} ms
                        </span>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      {storageTestSteps.map((st) => (
                        <div
                          key={st.key}
                          className="flex items-center gap-2 text-[12.5px]"
                        >
                          {st.status === 'pass' ? (
                            <span className="inline-flex size-4 items-center justify-center rounded-full bg-success-bg text-success">
                              <CheckIcon size={11} strokeWidth={2.5} />
                            </span>
                          ) : st.status === 'fail' ? (
                            <span className="inline-flex size-4 items-center justify-center rounded-full bg-danger-bg text-danger">
                              <XIcon size={11} strokeWidth={2.5} />
                            </span>
                          ) : (
                            <span className="inline-block size-4 rounded-full border border-hairline-strong" />
                          )}
                          <span
                            className={cn(
                              st.status === 'fail'
                                ? 'font-semibold text-danger'
                                : st.status === 'pass'
                                  ? 'text-ink'
                                  : 'text-ink-muted',
                            )}
                          >
                            {st.label}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2">
                  <Button
                    variant="secondary"
                    size="md"
                    loading={testingStorage}
                    leadingIcon={
                      <RefreshCwIcon
                        size={14}
                        className={cn(testingStorage && 'animate-spin motion-reduce:animate-none')}
                      />
                    }
                    onClick={() => void handleTestStorage()}
                  >
                    {locale === 'zh'
                      ? '运行 300KB 四步连通测试'
                      : `300KB 4-Step ${t('storage.test')}`}
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    loading={savingStorage}
                    onClick={() => void handleSaveStorage()}
                  >
                    {locale === 'zh' ? '保存配置' : t('common.save')}
                  </Button>
                </div>
                <p className="text-[12px] leading-relaxed text-ink-muted">
                  {t('storage.note')}
                </p>
              </div>
            )}
          </section>

          {/* Right Column: Global Family API Token Governance + Data Backup */}
          <div className="space-y-8 border-t border-hairline pt-6 lg:border-t-0 lg:pt-0">
            {/* Global Family API Token Governance */}
            <section className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[19px] font-bold tracking-[-0.02em] text-ink">
                      {t('admin.tokenGovTitle')}
                    </h2>
                    <span className="text-[12px] font-semibold tabular-nums text-ink-muted">
                      {t('admin.tokenTotalCount', {
                        n: overview.apiTokens.length,
                      })}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                    {t('admin.tokenGovDesc')}
                  </p>
                </div>

                <Button
                  variant="secondary"
                  size="md"
                  className="shrink-0 px-3.5 text-[13px]"
                  leadingIcon={<KeyIcon size={14} />}
                  trailingIcon={<ChevronRightIcon size={14} />}
                  onClick={() => navigate('/me')}
                >
                  {t('admin.tokenCreatePersonal')}
                </Button>
              </div>

              {/* Admin Quick-Create Row */}
              <div className="space-y-2 rounded-[16px] bg-surface-muted/55 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12px] font-semibold text-ink-secondary">
                    {t('admin.tokenQuickCreate')}
                  </span>
                  <Badge tone="brand" size="xs">
                    {t('agent.preset.recorder')}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <Input
                    value={newTokenName}
                    maxLength={48}
                    placeholder={t('agent.namePh')}
                    onChange={(e) => setNewTokenName(e.target.value)}
                    onKeyDown={(e) => {
                      if (isEnterSubmit(e)) void handleCreateToken();
                    }}
                    className="bg-surface"
                  />
                  <Button
                    variant="secondary"
                    size="md"
                    loading={creatingToken}
                    disabled={!newTokenName.trim()}
                    leadingIcon={<PlusIcon size={14} />}
                    onClick={() => void handleCreateToken()}
                  >
                    {t('token.create')}
                  </Button>
                </div>
              </div>

              {/* One-Time Token Banner (Masked by Default!) */}
              {freshToken && (
                <div
                  data-admin-fresh-token-banner="true"
                  className="space-y-3 rounded-[16px] border border-brand-wash-border bg-brand-wash/45 p-4"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-[12.5px] font-semibold text-brand-wash-fg">
                      {t('token.createdNotice')}
                    </p>
                    <button
                      type="button"
                      aria-label={t('common.close')}
                      onClick={() => setFreshToken(null)}
                      className="-mr-1.5 -mt-1.5 inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-brand-wash-fg/80 hover:bg-surface/60"
                    >
                      <XIcon size={15} />
                    </button>
                  </div>

                  <div className="space-y-2 rounded-[14px] border border-hairline bg-surface p-3">
                    <code
                      data-admin-fresh-token-value="true"
                      data-masked={revealFreshToken ? 'false' : 'true'}
                      className="block break-all font-mono text-[12px] font-semibold text-ink"
                    >
                      {displayedFreshToken}
                    </code>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-admin-fresh-token-toggle="true"
                        aria-pressed={revealFreshToken}
                        onClick={() => setRevealFreshToken((v) => !v)}
                        className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full"
                      >
                        <span className="inline-flex h-[34px] items-center gap-1.5 rounded-full border border-hairline bg-surface-muted/75 px-3 text-[12px] font-medium text-ink-secondary">
                          <SecretEyeIcon revealed={revealFreshToken} />
                          <span>
                            {revealFreshToken
                              ? locale === 'zh'
                                ? '隐藏'
                                : 'Hide'
                              : locale === 'zh'
                                ? '显示'
                                : 'Show'}
                          </span>
                        </span>
                      </button>
                      <CopyButton text={freshToken.token} label={t('common.copy')} />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold text-brand-wash-fg">
                        MCP / Agent Context
                      </span>
                      <CopyButton text={freshCurlCommand} label={t('common.copy')} />
                    </div>
                    <pre className="overflow-x-auto rounded-[12px] bg-hero-dark p-3 font-mono text-[11px] leading-relaxed text-[var(--ink-on-dark)]">
                      {displayedCurlCommand}
                    </pre>
                  </div>
                </div>
              )}

              {/* Global Family Active Tokens List */}
              {overview.apiTokens.length === 0 ? (
                <p className="rounded-[14px] bg-surface-muted/50 px-4 py-5 text-center text-[13px] text-ink-muted">
                  {t('token.empty')}
                </p>
              ) : (
                <div className="divide-y divide-hairline-soft border-y border-hairline">
                  {(overview.apiTokens as ApiTokenWire[]).map((tok) => {
                    const pfx = tok.prefix ?? tok.tokenPrefix ?? 'gc_';
                    const ownerMember = tok.userId
                      ? memberMap.get(tok.userId)
                      : undefined;
                    const ownerName =
                      ownerMember?.name ??
                      tok.userName ??
                      t('admin.tokenOwnerUnknown');
                    const isMe = Boolean(tok.userId && tok.userId === user.id);
                    const normPreset = normalizeTokenPreset(tok.preset);
                    const scopes = Array.isArray(tok.scopes) ? tok.scopes : [];
                    const expiryInfo = getExpiryBadgeInfo(
                      tok.expiresAt,
                      t,
                      timezone,
                    );
                    const scopesExpanded = expandedGovTokenId === tok.id;

                    return (
                      <div key={tok.id} className="space-y-2 py-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="flex min-w-0 flex-1 items-start gap-2.5">
                            <Avatar
                              name={ownerName}
                              avatarPath={ownerMember?.avatarPath ?? null}
                              size="sm"
                              className="mt-0.5 shrink-0"
                            />
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-[14.5px] font-semibold text-ink">
                                  {tok.name}
                                </span>
                                <code className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                                  {pfx}••••
                                </code>
                                <Badge
                                  tone={presetBadgeTone(normPreset)}
                                  size="xs"
                                >
                                  {t(`agent.preset.${normPreset}`)}
                                </Badge>
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]">
                                <span className="font-semibold text-ink-secondary">
                                  {ownerName}
                                  {isMe && (
                                    <span className="font-normal text-ink-muted">
                                      {t('members.me')}
                                    </span>
                                  )}
                                </span>

                                <button
                                  type="button"
                                  aria-expanded={scopesExpanded}
                                  onClick={() =>
                                    setExpandedGovTokenId(
                                      scopesExpanded ? null : tok.id,
                                    )
                                  }
                                  className="-my-1.5 inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center px-1"
                                >
                                  <span className="inline-flex h-6 items-center gap-1 rounded-full bg-surface-muted px-2 text-[11px] font-medium tabular-nums text-ink-secondary">
                                    <span>
                                      {t('agent.scopeCount', { n: scopes.length })}
                                    </span>
                                    <ChevronRightIcon
                                      size={11}
                                      className={cn(
                                        'transition-transform duration-150 ease-[var(--ease-out)]',
                                        scopesExpanded && 'rotate-90',
                                      )}
                                    />
                                  </span>
                                </button>

                                <Badge
                                  tone={expiryInfo.tone}
                                  size="xs"
                                  shape="tag"
                                  className="tabular-nums"
                                >
                                  {expiryInfo.label}
                                </Badge>

                                <span className="tabular-nums text-ink-muted">
                                  {tok.lastUsedAt
                                    ? t('agent.lastUsedRel', {
                                        t: formatRelativeTime(
                                          tok.lastUsedAt,
                                          t,
                                          timezone,
                                        ),
                                      })
                                    : t('agent.neverUsed')}
                                </span>
                              </div>
                            </div>
                          </div>

                          <Button
                            variant="danger"
                            size="md"
                            className="shrink-0 px-3.5 text-[13px]"
                            leadingIcon={<Trash2Icon size={14} />}
                            onClick={() => setRevokeTokenTarget(tok)}
                          >
                            {t('admin.tokenEmergencyRevoke')}
                          </Button>
                        </div>

                        <AnimatePresence initial={false}>
                          {scopesExpanded && scopes.length > 0 && (
                            <m.div
                              initial={
                                reduceMotion
                                  ? { opacity: 0 }
                                  : { opacity: 0, height: 0 }
                              }
                              animate={
                                reduceMotion
                                  ? { opacity: 1 }
                                  : { opacity: 1, height: 'auto' }
                              }
                              exit={
                                reduceMotion
                                  ? { opacity: 0 }
                                  : { opacity: 0, height: 0 }
                              }
                              transition={SPRINGS.gentle}
                              className="overflow-hidden ps-10"
                            >
                              <div className="flex flex-wrap gap-1.5 pb-1 pt-0.5">
                                {scopes.map((sc) => (
                                  <code
                                    key={sc}
                                    className="rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[10.5px] text-ink-secondary"
                                  >
                                    {sc}
                                  </code>
                                ))}
                              </div>
                            </m.div>
                          )}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Data Backup & Transfer — Clean V2 Flat Rows */}
            <section className="space-y-3 border-t border-hairline pt-6">
              <div>
                <h2 className="text-[19px] font-bold tracking-[-0.02em] text-ink">
                  {t('data.title')}
                </h2>
                <p className="mt-0.5 text-[13px] leading-relaxed text-ink-muted">
                  {t('data.desc')}
                </p>
              </div>

              <div className="divide-y divide-hairline-soft border-y border-hairline">
                {/* Full Backup Export */}
                <div className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="text-[14.5px] font-semibold text-ink">
                      {t('data.exportFull')}
                    </div>
                    <div className="text-[12.5px] text-ink-muted">
                      {t('data.exportFullDesc')}
                    </div>
                  </div>
                  <a
                    href={api.admin.exportUrl('full')}
                    download
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-full bg-surface-muted px-4 text-[13px] font-semibold text-ink transition-colors duration-150 hover:bg-surface-hover active:scale-[0.97]"
                  >
                    <DownloadIcon size={14} />
                    <span>{t('data.export')}</span>
                  </a>
                </div>

                {/* Dishes Library Export */}
                <div className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="text-[14.5px] font-semibold text-ink">
                      {t('data.exportDishes')}
                    </div>
                    <div className="text-[12.5px] text-ink-muted">
                      {t('data.exportDishesDesc')}
                    </div>
                  </div>
                  <a
                    href={api.admin.exportUrl('dishes')}
                    download
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-full bg-surface-muted px-4 text-[13px] font-semibold text-ink transition-colors duration-150 hover:bg-surface-hover active:scale-[0.97]"
                  >
                    <DownloadIcon size={14} />
                    <span>{t('data.export')}</span>
                  </a>
                </div>

                {/* Import Backup JSON */}
                <div className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <div className="text-[14.5px] font-semibold text-ink">
                      {t('data.import')}
                    </div>
                    <div className="text-[12.5px] text-ink-muted">
                      {t('data.importDesc')}
                    </div>
                  </div>
                  <FileTrigger
                    accept=".json,application/json"
                    ariaLabel={t('data.choose')}
                    onFiles={(files) => void handlePickBackupFile(files)}
                    className="min-h-[44px] min-w-[44px] shrink-0 gap-1.5 rounded-full bg-surface-muted px-4 text-[13px] font-semibold text-ink transition-colors hover:bg-surface-hover"
                  >
                    <UploadIcon size={14} />
                    <span>{t('data.choose')}</span>
                  </FileTrigger>
                </div>
              </div>
            </section>
          </div>
        </div>
      )}
      </m.div>

      {/* ===================================================================
          MOBILE DRAWERS & DESTRUCTIVE CONFIRMATION SHEETS
         =================================================================== */}

      {/* Remove Member Confirm */}
      <DialogSheet
        open={Boolean(removeMemberTarget)}
        onClose={() => setRemoveMemberTarget(null)}
        title={t('members.remove')}
        description={
          removeMemberTarget
            ? t('members.removeConfirm', { name: removeMemberTarget.name })
            : undefined
        }
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              onClick={() => setRemoveMemberTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={Boolean(busyMemberId)}
              onClick={() => void handleConfirmRemoveMember()}
            >
              {t('common.delete')}
            </Button>
          </div>
        }
      >
        {removeMemberTarget && (
          <div className="flex items-center gap-3 rounded-[14px] bg-surface-muted/60 p-3">
            <Avatar
              name={removeMemberTarget.name}
              avatarPath={removeMemberTarget.avatarPath}
              size="md"
            />
            <span className="font-semibold text-ink">
              {removeMemberTarget.name}
            </span>
          </div>
        )}
      </DialogSheet>

      {/* Mobile Add / Edit Category Drawer */}
      <DialogSheet
        open={catSheetOpen && !isDesktop}
        onClose={() => setCatSheetOpen(false)}
        title={
          editingCat
            ? t('catmgr.editTitle', { name: editingCat.name })
            : catParentId
              ? t('catmgr.addSubPh')
              : t('catmgr.addMain')
        }
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={catSaving}
              onClick={() => setCatSheetOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={catSaving}
              onClick={() => void handleSaveCategory()}
            >
              {t('common.save')}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          {categoryFormBody}
          {editingCat && editingCat.id !== 'other' && (
            <div className="border-t border-hairline pt-4">
              <Button
                variant="danger"
                fullWidth
                leadingIcon={<Trash2Icon size={14} />}
                onClick={() => {
                  setCatSheetOpen(false);
                  setDeleteCatTarget(editingCat);
                }}
              >
                {t('common.delete')}
              </Button>
            </div>
          )}
        </div>
      </DialogSheet>

      {/* Delete Category Confirm */}
      <DialogSheet
        open={Boolean(deleteCatTarget)}
        onClose={() => setDeleteCatTarget(null)}
        title={t('common.delete')}
        description={
          deleteCatTarget
            ? deleteCatTarget.parentId
              ? t('catmgr.deleteSubConfirm', {
                  name: deleteCatTarget.name,
                  n: deleteCatTarget.dishCount ?? 0,
                })
              : t('catmgr.deleteConfirm', {
                  name: deleteCatTarget.name,
                  n: deleteCatTarget.dishCount ?? 0,
                })
            : undefined
        }
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              onClick={() => setDeleteCatTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={Boolean(busyCatId)}
              onClick={() => void handleConfirmDeleteCategory()}
            >
              {t('common.delete')}
            </Button>
          </div>
        }
      >
        <p className="text-[15px] font-semibold text-ink">
          {deleteCatTarget?.name}
        </p>
      </DialogSheet>

      {/* Mobile Add / Edit Feature Poster Drawer */}
      <DialogSheet
        open={featSheetOpen && !isDesktop}
        onClose={() => setFeatSheetOpen(false)}
        title={editingFeat ? t('feature.editTitle') : t('feature.add')}
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={featSaving}
              onClick={() => setFeatSheetOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={featSaving}
              onClick={() => void handleSaveFeature()}
            >
              {t('common.save')}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          {featureFormBody}
          {editingFeat && (
            <div className="border-t border-hairline pt-4">
              <Button
                variant="danger"
                fullWidth
                leadingIcon={<Trash2Icon size={14} />}
                onClick={() => {
                  setFeatSheetOpen(false);
                  setDeleteFeatTarget(editingFeat);
                }}
              >
                {t('feature.delete')}
              </Button>
            </div>
          )}
        </div>
      </DialogSheet>

      {/* Delete Feature Confirm */}
      <DialogSheet
        open={Boolean(deleteFeatTarget)}
        onClose={() => setDeleteFeatTarget(null)}
        title={t('feature.delete')}
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              onClick={() => setDeleteFeatTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => void handleConfirmDeleteFeature()}
            >
              {t('common.delete')}
            </Button>
          </div>
        }
      >
        <p className="text-[15px] font-semibold text-ink">
          {deleteFeatTarget?.title || deleteFeatTarget?.dishName}
        </p>
      </DialogSheet>

      {/* Mobile Add / Edit Schedule Drawer */}
      <DialogSheet
        open={schedSheetOpen && !isDesktop}
        onClose={() => setSchedSheetOpen(false)}
        title={editingSched ? editingSched.name : t('schedule.add')}
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={schedSaving}
              onClick={() => setSchedSheetOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="primary"
              loading={schedSaving}
              onClick={() => void handleSaveSchedule()}
            >
              {t('common.save')}
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          {scheduleFormBody}
          {editingSched && (
            <div className="border-t border-hairline pt-4">
              <Button
                variant="danger"
                fullWidth
                leadingIcon={<Trash2Icon size={14} />}
                onClick={() => {
                  setSchedSheetOpen(false);
                  setDeleteSchedTarget(editingSched);
                }}
              >
                {t('common.delete')}
              </Button>
            </div>
          )}
        </div>
      </DialogSheet>

      {/* Delete Schedule Confirm */}
      <DialogSheet
        open={Boolean(deleteSchedTarget)}
        onClose={() => setDeleteSchedTarget(null)}
        title={t('common.delete')}
        description={t('schedule.deleteConfirm')}
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              onClick={() => setDeleteSchedTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              onClick={() => void handleConfirmDeleteSchedule()}
            >
              {t('common.delete')}
            </Button>
          </div>
        }
      >
        <p className="text-[15px] font-semibold text-ink">
          {deleteSchedTarget?.name}
        </p>
      </DialogSheet>

      {/* Revoke API Token Confirm */}
      <DialogSheet
        open={Boolean(revokeTokenTarget)}
        onClose={() => !revokingToken && setRevokeTokenTarget(null)}
        dismissible={!revokingToken}
        title={t('admin.tokenEmergencyRevoke')}
        description={
          revokeTokenTarget
            ? t('admin.tokenRevokeConfirmOwner', {
                owner:
                  (revokeTokenTarget.userId
                    ? memberMap.get(revokeTokenTarget.userId)?.name
                    : undefined) ??
                  revokeTokenTarget.userName ??
                  t('admin.tokenOwnerUnknown'),
                name: revokeTokenTarget.name,
              })
            : undefined
        }
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={revokingToken}
              onClick={() => setRevokeTokenTarget(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="danger"
              loading={revokingToken}
              onClick={() => void handleConfirmRevokeToken()}
            >
              {t('admin.tokenEmergencyRevoke')}
            </Button>
          </div>
        }
      >
        {revokeTokenTarget && (
          <div className="flex items-center gap-3 rounded-[14px] bg-surface-muted/70 px-3.5 py-2.5">
            <Avatar
              name={
                (revokeTokenTarget.userId
                  ? memberMap.get(revokeTokenTarget.userId)?.name
                  : undefined) ??
                revokeTokenTarget.userName ??
                t('admin.tokenOwnerUnknown')
              }
              avatarPath={
                (revokeTokenTarget.userId
                  ? memberMap.get(revokeTokenTarget.userId)?.avatarPath
                  : null) ?? null
              }
              size="sm"
            />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="truncate text-[14px] font-semibold text-ink">
                  {revokeTokenTarget.name}
                </span>
                <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                  {revokeTokenTarget.prefix ??
                    revokeTokenTarget.tokenPrefix ??
                    'gc_'}
                  ••••
                </code>
                <Badge
                  tone={presetBadgeTone(
                    normalizeTokenPreset(revokeTokenTarget.preset),
                  )}
                  size="xs"
                >
                  {t(
                    `agent.preset.${normalizeTokenPreset(revokeTokenTarget.preset)}`,
                  )}
                </Badge>
              </div>
            </div>
          </div>
        )}
      </DialogSheet>

      {/* Import Backup Confirm Dialog */}
      <DialogSheet
        open={Boolean(backupPreview)}
        onClose={() => !importingBackup && setBackupPreview(null)}
        dismissible={!importingBackup}
        title={
          backupPreview?.kind === 'dishes'
            ? t('data.kindDishes')
            : t('data.kindFull')
        }
        description={
          backupPreview
            ? backupPreview.kind === 'dishes'
              ? t('data.previewDishes', {
                  d: backupPreview.dishesCount,
                  f: backupPreview.filesCount,
                })
              : t('data.previewFull', {
                  m: backupPreview.membersCount,
                  d: backupPreview.dishesCount,
                  l: backupPreview.mealsCount,
                  f: backupPreview.filesCount,
                })
            : undefined
        }
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              variant="secondary"
              disabled={importingBackup}
              onClick={() => setBackupPreview(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant={backupPreview?.kind === 'full' ? 'danger' : 'primary'}
              loading={importingBackup}
              onClick={() => void handleConfirmImportBackup()}
            >
              {backupPreview?.kind === 'dishes'
                ? t('data.doMerge')
                : t('data.doRestore')}
            </Button>
          </div>
        }
      >
        {backupPreview && (
          <div
            className={cn(
              'rounded-[14px] border p-3.5 text-[12.5px] leading-relaxed',
              backupPreview.kind === 'full'
                ? 'border-[var(--tone-danger-border)] bg-danger-bg text-danger'
                : 'border-brand-wash-border bg-brand-wash/60 text-brand-wash-fg',
            )}
          >
            {backupPreview.kind === 'full'
              ? t('data.warnFull')
              : t('data.hintDishes')}
          </div>
        )}
      </DialogSheet>
    </div>
  );
}
