import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, m } from 'motion/react';
import { PageHeader } from '@/components/AppShell';
import { ChevronRightIcon, PlusIcon, useIconHover } from '@/components/icons';
import { SteamBowlIcon } from '@/components/illustrations/KitchenArt';
import { DishFormSheet } from '@/components/menu/DishFormSheet';
import { AppleSearchBar, MenuBrowser } from '@/components/menu/MenuBrowser';
import { Button, EmptyState, Skeleton } from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import {
  MenuWorkspace,
  type MenuControls,
  type ReadyDish,
  type ReadyStage,
} from '@/kit/menu';
import { api } from '@/lib/api';
import { cn, uploadUrl } from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
import type { DishItem, MenuData, PrepKind } from '@/lib/types';

function prepKindToReadyStage(kind?: PrepKind | null): ReadyStage {
  if (kind === 'learning') return 'learning';
  if (kind === 'learned') return 'learned';
  return 'wish';
}

function readyStageToPrepKind(stage: ReadyStage): PrepKind {
  if (stage === 'learning') return 'learning';
  if (stage === 'learned') return 'learned';
  return 'wishlist';
}

export default function DishesPage() {
  const { today, user } = useApp();
  const { locale, t } = useI18n();
  const reduce = useLiveReducedMotion();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const mobPlus = useIconHover<HTMLButtonElement>();
  const deskPlus = useIconHover<HTMLButtonElement>();

  const section: 'official' | 'ready' =
    location.pathname === '/dishes/prep' || searchParams.get('tab') === 'ready'
      ? 'ready'
      : 'official';

  const [menu, setMenu] = useState<MenuData | null>(null);
  const [prepDishes, setPrepDishes] = useState<DishItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState('');
  const [prepControls, setPrepControls] = useState<MenuControls>({
    query: '',
    filter: 'all',
    view: 'gallery',
  });
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingDishId, setEditingDishId] = useState<string | null>(null);
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const [prepArchivedExpanded, setPrepArchivedExpanded] = useState(false);
  const openerBtnRef = useRef<HTMLButtonElement | null>(null);

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [formalData, prepData] = await Promise.all([
        api.menu.get({ includeArchived: true, stage: 'formal' }),
        api.menu.get({ includeArchived: true, stage: 'prep' }),
      ]);
      setMenu(formalData);
      const rawPrep = Array.isArray(prepData?.dishes) ? prepData.dishes : [];
      setPrepDishes(rawPrep.filter((d) => d.menuStage === 'prep'));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Deep-link support from Kitchen Notes (`?dish=<id>`)
  const deepDishId = searchParams.get('dish');
  useEffect(() => {
    if (!deepDishId || loading) return;
    const existsInFormal = menu?.dishes.some((d) => d.id === deepDishId);
    const existsInPrep = prepDishes.some((d) => d.id === deepDishId);
    if (existsInFormal || existsInPrep) {
      setEditingDishId(deepDishId);
      setSheetOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('dish');
      setSearchParams(next, { replace: true });
    }
  }, [deepDishId, loading, menu, prepDishes, searchParams, setSearchParams]);

  const { activeDishes, archivedDishes, editingDish } = useMemo(() => {
    const all = menu?.dishes ?? [];
    const active: DishItem[] = [];
    const archived: DishItem[] = [];
    let found: DishItem | null = null;
    for (const d of all) {
      if (d.status === 'archived') archived.push(d);
      else active.push(d);
      if (editingDishId && d.id === editingDishId) {
        found = d;
      }
    }
    if (!found && editingDishId) {
      found = prepDishes.find((d) => d.id === editingDishId) ?? null;
    }
    return { activeDishes: active, archivedDishes: archived, editingDish: found };
  }, [menu, prepDishes, editingDishId]);

  const catNameMap = useMemo(
    () => new Map((menu?.categories ?? []).map((c) => [c.id, c.name])),
    [menu],
  );

  const { activePrepDishes, archivedPrepDishes } = useMemo(() => {
    const active: DishItem[] = [];
    const archived: DishItem[] = [];
    for (const d of prepDishes) {
      if (d.status === 'archived') archived.push(d);
      else active.push(d);
    }
    return { activePrepDishes: active, archivedPrepDishes: archived };
  }, [prepDishes]);

  const readyItems = useMemo<ReadyDish[]>(
    () =>
      activePrepDishes.map((d) => ({
        id: d.id,
        name: d.name,
        stage: prepKindToReadyStage(d.prepKind),
        category: d.category ? catNameMap.get(d.category) : undefined,
        tags: d.tags,
        imageUrl: uploadUrl(d.imagePath),
        canEdit: d.canEdit,
      })),
    [activePrepDishes, catNameMap],
  );

  const handleSectionChange = useCallback(
    (next: string) => {
      if (next === 'ready') {
        navigate('/dishes/prep');
      } else {
        navigate('/dishes');
      }
    },
    [navigate],
  );

  const handleStageChange = useCallback(
    async (id: string, nextStage: ReadyStage) => {
      const target = prepDishes.find((d) => d.id === id);
      if (!target || !target.canEdit) return;
      const nextKind = readyStageToPrepKind(nextStage);
      const res = await api.dishes.update(id, {
        name: target.name,
        description: target.description ?? '',
        tags: target.tags,
        category: target.category,
        subcategory: target.subcategory,
        pinned: target.pinned,
        menuStage: 'prep',
        prepKind: nextKind,
        recipeMd: target.recipeMd ?? '',
        sourceUrl: target.sourceUrl ?? '',
      });
      setPrepDishes((prev) =>
        prev.map((d) => (d.id === id ? res.dish : d)),
      );
    },
    [prepDishes],
  );

  const handlePromote = useCallback(
    async (id: string) => {
      await api.dishes.promote(id);
      await loadAll();
    },
    [loadAll],
  );

  const openCreate = () => {
    openerBtnRef.current = null;
    setEditingDishId(null);
    setSheetOpen(true);
  };

  const openEdit = useCallback((dish: DishItem) => {
    openerBtnRef.current = null;
    setEditingDishId(dish.id);
    setSheetOpen(true);
  }, []);

  const openPrepById = useCallback((id: string, source: HTMLButtonElement) => {
    openerBtnRef.current = source;
    setEditingDishId(id);
    setSheetOpen(true);
  }, []);

  const closeSheet = useCallback(() => {
    setSheetOpen(false);
    const opener = openerBtnRef.current;
    openerBtnRef.current = null;
    if (opener && opener.isConnected) {
      requestAnimationFrame(() => opener.focus({ preventScroll: true }));
    }
  }, []);

  const countLabel =
    section === 'ready'
      ? locale === 'en'
        ? `${readyItems.length} practice`
        : `${readyItems.length} 道预备菜`
      : menu
        ? locale === 'en'
          ? `${activeDishes.length} dishes`
          : `${activeDishes.length} 道菜`
        : undefined;

  const addButtonLabel =
    section === 'ready'
      ? locale === 'en'
        ? 'Add practice dish'
        : '添加预备菜'
      : t('dishform.addTitle');

  const officialContent = loading ? (
    <div className="space-y-4">
      <Skeleton className="h-[44px] w-full rounded-[15px]" />
      <div className="grid grid-cols-2 gap-3.5 pt-4 lg:grid-cols-4 lg:gap-5">
        <Skeleton className="aspect-[1.21] rounded-[18px]" />
        <Skeleton className="aspect-[1.21] rounded-[18px]" />
        <Skeleton className="aspect-[1.21] rounded-[18px]" />
        <Skeleton className="aspect-[1.21] rounded-[18px]" />
      </div>
    </div>
  ) : error || !menu ? (
    <EmptyState
      title={error || t('err.network')}
      action={
        <Button variant="secondary" size="sm" onClick={() => void loadAll()}>
          {t('common.retry')}
        </Button>
      }
    />
  ) : activeDishes.length === 0 && archivedDishes.length === 0 ? (
    <EmptyState
      icon={<SteamBowlIcon size={26} />}
      title={t('dishes.emptyTitle')}
      description={t('dishes.emptyDesc')}
      action={
        <Button
          variant="primary"
          leadingIcon={<PlusIcon size={17} strokeWidth={2.2} />}
          onClick={openCreate}
        >
          {t('dishes.addFirst')}
        </Button>
      }
    />
  ) : (
    <div>
      <MenuBrowser
        menu={menu}
        mode="browse"
        query={query}
        onQueryChange={setQuery}
        onDishClick={openEdit}
        segmentedLayoutId="dishes-cat-underline"
      />

      {/* Quiet Collapsible Archived Section (No Box Container) */}
      {archivedDishes.length > 0 && (
        <section className="mt-8 border-t border-hairline pt-4">
          <button
            type="button"
            aria-expanded={archivedExpanded}
            onClick={() => setArchivedExpanded((v) => !v)}
            className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 text-left"
          >
            <span className="text-[15px] font-semibold text-ink-muted">
              {t('dishes.archived')}
              <span className="ml-1.5 font-normal">{archivedDishes.length}</span>
            </span>
            <span
              className={cn(
                'text-ink-muted transition-transform duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
                archivedExpanded && 'rotate-90',
              )}
            >
              <ChevronRightIcon size={16} strokeWidth={2} />
            </span>
          </button>

          <AnimatePresence initial={false}>
            {archivedExpanded && (
              <m.div
                key="archived-list"
                initial={reduce ? false : { height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={
                  reduce
                    ? { opacity: 0, transition: { duration: 0 } }
                    : { height: 0, opacity: 0, transition: { duration: 0.14, ease: EASINGS.exit } }
                }
                transition={reduce ? { duration: 0 } : { duration: 0.18, ease: EASINGS.out }}
                className="overflow-hidden divide-y divide-hairline"
              >
                {archivedDishes.map((dish) => {
                  const imgSrc = uploadUrl(dish.imagePath);
                  return (
                    <button
                      key={dish.id}
                      type="button"
                      onClick={() => openEdit(dish)}
                      className="flex min-h-[76px] w-full cursor-pointer items-center gap-3.5 py-2 text-left opacity-70 transition-opacity hover:opacity-100"
                    >
                      <div className="size-[56px] shrink-0 overflow-hidden rounded-[13px] bg-surface-muted">
                        {imgSrc ? (
                          <img
                            src={imgSrc}
                            alt={dish.name}
                            loading="lazy"
                            className="size-full object-cover grayscale"
                          />
                        ) : (
                          <div className="flex size-full items-center justify-center text-ink-muted">
                            <SteamBowlIcon size={20} />
                          </div>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[16px] font-semibold text-ink">
                          {dish.name}
                        </p>
                        <p className="text-[13px] text-ink-muted">
                          {dish.cookTotal > 0
                            ? t('dish.cookedN', { n: dish.cookTotal })
                            : t('dish.cookedNone')}
                        </p>
                      </div>
                      <span className="text-[13px] text-ink-muted">
                        {t('dishform.restore')}
                      </span>
                    </button>
                  );
                })}
              </m.div>
            )}
          </AnimatePresence>
        </section>
      )}
    </div>
  );

  return (
    <div style={{ ['--gcm-notice-bottom' as string]: '92px' }}>
      {/* Header: 菜品库 (Mobile: [+] round; Desktop: [Search 322px (official)] [+ 添加菜品]) */}
      <PageHeader
        title={locale === 'en' ? 'Dishes' : '菜品库'}
        subtitle={countLabel}
        right={
          <>
            {section === 'official' && menu && activeDishes.length > 0 && (
              <AppleSearchBar
                value={query}
                onChange={setQuery}
                showCancel={false}
                placeholder={
                  locale === 'en'
                    ? 'Search dishes, tags, or categories'
                    : '搜索菜名、标签或分类'
                }
                className="hidden w-[322px] lg:flex"
              />
            )}

            {/* Mobile quiet circular + tool button */}
            <button
              type="button"
              aria-label={addButtonLabel}
              {...mobPlus.activationProps}
              onClick={openCreate}
              className="group/dplus inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)] lg:hidden"
            >
              <span
                data-press-inner="true"
                className="inline-flex size-10 items-center justify-center rounded-full bg-surface-muted transition-[transform,scale,background-color] duration-100 ease-[var(--ease-out)] group-hover/dplus:bg-surface-hover group-active/dplus:scale-[0.94] motion-reduce:transition-none motion-reduce:group-active/dplus:scale-100"
              >
                <PlusIcon ref={mobPlus.ref} size={22} strokeWidth={2} />
              </span>
            </button>

            {/* Desktop primary ink button */}
            <button
              type="button"
              {...deskPlus.activationProps}
              onClick={openCreate}
              className="group/dplusd hidden h-[44px] cursor-pointer items-center rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)] lg:inline-flex"
            >
              <span
                data-press-inner="true"
                className="inline-flex h-[44px] items-center gap-1.5 rounded-[14px] bg-action px-5 text-[15px] font-semibold text-action-fg transition-[transform,scale,background-color] duration-100 ease-[var(--ease-out)] group-hover/dplusd:bg-action-hover group-active/dplusd:scale-[0.97] motion-reduce:transition-none motion-reduce:group-active/dplusd:scale-100"
              >
                <PlusIcon ref={deskPlus.ref} size={17} strokeWidth={2.2} />
                <span>{addButtonLabel}</span>
              </span>
            </button>
          </>
        }
      />

      <MenuWorkspace
        value={section}
        onChange={handleSectionChange}
        official={officialContent}
        items={readyItems}
        controls={prepControls}
        onControlsChange={setPrepControls}
        isAdmin={user?.isAdmin === true}
        onPromote={user?.isAdmin ? handlePromote : undefined}
        onStageChange={handleStageChange}
        onOpen={openPrepById}
        loading={loading}
        error={error}
        onRetry={() => {
          setLoading(true);
          void loadAll();
        }}
        renderLayout={({ inline, content }) => (
          <div>
            <div className="mb-4 lg:hidden">{inline}</div>
            {content}
            {section === 'ready' && archivedPrepDishes.length > 0 && (
              <section
                data-prep-archived-section="true"
                className="mt-8 border-t border-hairline pt-4"
              >
                <button
                  type="button"
                  data-prep-archived-toggle="true"
                  aria-expanded={prepArchivedExpanded}
                  onClick={() => setPrepArchivedExpanded((v) => !v)}
                  className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-2 text-left"
                >
                  <span className="text-[15px] font-semibold text-ink-muted">
                    {locale === 'en' ? 'Archived practice dishes' : '已归档预备菜'}
                    <span className="ml-1.5 font-normal">
                      {archivedPrepDishes.length}
                    </span>
                  </span>
                  <span
                    className={cn(
                      'text-ink-muted transition-transform duration-200 ease-[var(--ease-out)] motion-reduce:transition-none',
                      prepArchivedExpanded && 'rotate-90',
                    )}
                  >
                    <ChevronRightIcon size={16} strokeWidth={2} />
                  </span>
                </button>

                <AnimatePresence initial={false}>
                  {prepArchivedExpanded && (
                    <m.div
                      key="prep-archived-list"
                      initial={reduce ? false : { height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={
                        reduce
                          ? { opacity: 0, transition: { duration: 0 } }
                          : {
                              height: 0,
                              opacity: 0,
                              transition: { duration: 0.14, ease: EASINGS.exit },
                            }
                      }
                      transition={
                        reduce ? { duration: 0 } : { duration: 0.18, ease: EASINGS.out }
                      }
                      className="overflow-hidden divide-y divide-hairline"
                    >
                      {archivedPrepDishes.map((dish) => {
                        const imgSrc = uploadUrl(dish.imagePath);
                        return (
                          <button
                            key={dish.id}
                            type="button"
                            onClick={() => openEdit(dish)}
                            className="flex min-h-[76px] w-full cursor-pointer items-center gap-3.5 py-2 text-left opacity-70 transition-opacity hover:opacity-100"
                          >
                            <div className="size-[56px] shrink-0 overflow-hidden rounded-[13px] bg-surface-muted">
                              {imgSrc ? (
                                <img
                                  src={imgSrc}
                                  alt={dish.name}
                                  loading="lazy"
                                  className="size-full object-cover grayscale"
                                />
                              ) : (
                                <div className="flex size-full items-center justify-center text-ink-muted">
                                  <SteamBowlIcon size={20} />
                                </div>
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[16px] font-semibold text-ink">
                                {dish.name}
                              </p>
                              <p className="text-[13px] text-ink-muted">
                                {dish.category ? catNameMap.get(dish.category) ?? '' : ''}
                              </p>
                            </div>
                            <span className="text-[13px] text-ink-muted">
                              {t('dishform.restore')}
                            </span>
                          </button>
                        );
                      })}
                    </m.div>
                  )}
                </AnimatePresence>
              </section>
            )}
          </div>
        )}
      />

      <DishFormSheet
        key={editingDish?.id ?? 'new-dish'}
        open={sheetOpen}
        dish={editingDish}
        categories={menu?.categories ?? []}
        today={today}
        defaultMenuStage={section === 'ready' ? 'prep' : 'formal'}
        onClose={closeSheet}
        onSaved={loadAll}
      />
    </div>
  );
}
