import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, m } from 'motion/react';
import { PageHeader } from '@/components/AppShell';
import { ChartBarBigIcon, CheckIcon, PlusIcon, TuneIcon } from '@/components/icons';
import { JournalEditorSheet } from '@/components/journal/JournalEditorSheet';
import {
  Avatar,
  Button,
  EmptyState,
  Heatmap,
  Skeleton,
} from '@/components/ui';
import { useApp } from '@/context/AppContext';
import { useI18n } from '@/i18n';
import {
  JournalWorkspace,
  type DiningQuery,
  type DiningView,
  type JournalChapter,
  type JournalEntry,
  type StatsSection,
} from '@/kit/journal';
import type { LivePhoto } from '@/kit/live';
import { SectionNav } from '@/kit/menu';
import {
  NotesWorkspace,
  noteGroup,
  useNotesPages,
  type NoteEntry,
  type NotesLoader,
  type NotesQuery,
  type NotesView,
} from '@/kit/notes';
import { api } from '@/lib/api';
import { cn, formatCents, formatScoreX10, uploadUrl } from '@/lib/format';
import { EASINGS, useLiveReducedMotion } from '@/lib/motion';
import { ROLE_KINDS, ROLE_META } from '@/lib/roles';
import type {
  DishItem,
  JournalDetailResponse,
  JournalFacets,
  JournalSummary,
  MemberStatsItem,
  RoleKind,
  StatsData,
} from '@/lib/types';

const JOURNAL_PAGE_SIZE = 20;
const EMPTY_FACETS: JournalFacets = {
  cities: [],
  categories: [],
  venues: [],
  years: [],
};

const STORAGE_KEY = 'gancook.stats.visibleKinds';
const DEFAULT_KINDS: RoleKind[] = ['cook', 'order'];

const ROLE_SOLID_VAR: Record<RoleKind, string> = {
  prep: 'var(--role-prep-solid)',
  cook: 'var(--role-cook-solid)',
  order: 'var(--role-order-solid)',
  clean: 'var(--role-clean-solid)',
};

function readStoredVisibleKinds(): RoleKind[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_KINDS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = parsed.filter((k): k is RoleKind =>
        ROLE_KINDS.includes(k as RoleKind),
      );
      if (valid.length > 0) {
        return ROLE_KINDS.filter((k) => valid.includes(k));
      }
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_KINDS;
}

function saveVisibleKinds(kinds: RoleKind[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(kinds));
  } catch {
    // ignore storage errors
  }
}

function visibleTotalFor(
  member: MemberStatsItem,
  kinds: ReadonlyArray<RoleKind>,
): number {
  let total = 0;
  for (const k of kinds) {
    total += member.totals[k] ?? 0;
  }
  return total;
}

function parseMarkdownToChapters(bodyMd: string): JournalChapter[] {
  const lines = bodyMd.replace(/\r\n/g, '\n').split('\n');
  const chapters: JournalChapter[] = [];
  let currentHeading: string | undefined = undefined;
  let currentParas: string[] = [];
  let buffer: string[] = [];

  const flushPara = () => {
    const joined = buffer.join(' ').trim();
    if (joined) currentParas.push(joined);
    buffer = [];
  };
  const flushChapter = () => {
    flushPara();
    if (currentHeading || currentParas.length > 0) {
      chapters.push({ heading: currentHeading, paragraphs: currentParas });
    }
    currentHeading = undefined;
    currentParas = [];
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flushPara();
      continue;
    }
    const h = /^#{1,4}\s+(.+)$/.exec(line);
    if (h) {
      flushChapter();
      currentHeading = h[1].trim();
      continue;
    }
    if (/^[-*•]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
      flushPara();
      currentParas.push(line);
      continue;
    }
    buffer.push(line);
  }
  flushChapter();
  return chapters;
}

function mapSummaryToKitEntry(
  summary: JournalSummary,
  detail: JournalDetailResponse | undefined,
  locale: 'zh' | 'en',
): JournalEntry {
  const photos: LivePhoto[] = detail
    ? detail.media.map((m) => ({
        id: m.mediaId,
        cover: uploadUrl(m.media.imagePath) ?? uploadUrl(m.media.thumbPath) ?? '',
        alt: m.caption || summary.title,
        caption: m.caption ?? undefined,
        video: uploadUrl(m.media.liveVideoPath) ?? undefined,
      }))
    : summary.coverMedia
      ? [
          {
            id: summary.coverMedia.id,
            cover:
              uploadUrl(summary.coverMedia.imagePath) ??
              uploadUrl(summary.coverMedia.thumbPath) ??
              '',
            alt: summary.title,
            video: uploadUrl(summary.coverMedia.liveVideoPath) ?? undefined,
          },
        ]
      : [];

  const chapters: JournalChapter[] = detail
    ? parseMarkdownToChapters(detail.journal.bodyMd)
    : summary.excerpt
      ? [{ paragraphs: [summary.excerpt] }]
      : [];

  const base = {
    id: summary.id,
    date: summary.visitedAt,
    author: summary.author?.name ?? (locale === 'en' ? 'Family' : '家人'),
    title: summary.title,
    summary: summary.subtitle || summary.excerpt || summary.title,
    photos,
    chapters,
    canEdit: summary.canEdit,
  };

  if (summary.section === 'shijing') {
    const venueLabel =
      summary.venueName?.trim() || (locale === 'en' ? 'Restaurant' : '私房小馆');
    const cityLabel =
      summary.city?.trim() || (locale === 'en' ? 'Other' : '其他城市');
    const catLabel =
      summary.cuisineCategory?.trim() ||
      (locale === 'en' ? 'Dining' : '风味');
    return {
      ...base,
      kind: 'dining',
      venue: { id: summary.venueId || venueLabel, label: venueLabel },
      city: { id: cityLabel, label: cityLabel },
      category: { id: catLabel, label: catLabel },
      rating: summary.scoreX10 != null ? summary.scoreX10 / 10 : null,
    };
  }

  const rawDishes = detail?.dishes ?? summary.dishes ?? [];
  const mappedDishes = rawDishes.map((d) => ({ id: d.id, label: d.name }));
  return {
    ...base,
    kind: 'notes',
    dish: mappedDishes[0],
    dishes: mappedDishes,
  };
}

function toNote(
  summary: JournalSummary,
  detail: JournalDetailResponse | undefined,
  locale: 'zh' | 'en',
): NoteEntry {
  const entry = mapSummaryToKitEntry(summary, detail, locale);
  if (entry.kind !== 'notes') throw new Error('Expected shouza');
  const group = noteGroup(summary.noteType);
  return {
    ...entry,
    subtitle: summary.subtitle?.trim() || undefined,
    noteType: group === 'unclassified' ? null : group,
    tags: summary.tags,
  };
}

function createServerNotesLoader(locale: 'zh' | 'en'): NotesLoader {
  return async ({ query, offset, limit, signal }) => {
    signal.throwIfAborted();
    const res = await api.journals.list({
      section: 'shouza',
      noteQuick: query.quick,
      noteType: query.type,
      dishId: query.dishId,
      tag: query.tag,
      sort: 'visited_desc',
      offset,
      limit,
    });
    signal.throwIfAborted();
    const counts = res.facets.noteTypeCounts ?? {
      daily: 0,
      recipe: 0,
      practice: 0,
      tip: 0,
      unclassified: 0,
    };
    return {
      entries: res.journals.map((row) => toNote(row, undefined, locale)),
      total: res.total,
      facets: {
        counts: {
          daily: counts.daily,
          recipe: counts.recipe,
          practice: counts.practice,
          tip: counts.tip,
          unclassified: counts.unclassified,
        },
        dishes: (res.facets.dishes ?? []).map((d) => ({
          id: d.id,
          label: d.name,
        })),
        tags: (res.facets.tags ?? []).map((t) => t.name),
      },
    };
  };
}

function KitchenSection({
  locale,
  articleId,
  revision,
  handleSectionChange,
  handleArticleChange,
  openComposer,
  navigate,
}: {
  locale: 'zh' | 'en';
  articleId: string | null;
  revision: number;
  handleSectionChange: (section: StatsSection) => void;
  handleArticleChange: (id: string | null) => void;
  openComposer: (id: string) => Promise<void>;
  navigate: (path: string) => void;
}) {
  const [query, setQuery] = useState<NotesQuery>({});
  const [view, setView] = useState<NotesView>('timeline');
  const loader = useMemo(
    () => createServerNotesLoader(locale),
    [locale, revision],
  );
  const source = useNotesPages(query, loader, JOURNAL_PAGE_SIZE);
  const loadDetail = useCallback(
    async (id: string, signal: AbortSignal) => {
      const detail = await api.journals.detail(id);
      signal.throwIfAborted();
      return toNote(detail.journal, detail, locale);
    },
    [locale, revision],
  );

  return (
    <div className="mx-auto max-w-[960px]">
      <div className="gc-j-nav">
        <SectionNav
          section="stats"
          variant="inline"
          value="notes"
          onChange={(next) => {
            if (next === 'cooking' || next === 'dining') {
              handleSectionChange(next);
            }
          }}
        />
      </div>
      <NotesWorkspace
        source={source}
        query={query}
        onQueryChange={setQuery}
        view={view}
        onViewChange={setView}
        articleId={articleId}
        onArticleChange={handleArticleChange}
        loadDetail={loadDetail}
        onEdit={openComposer}
        onDish={(id) => navigate('/dishes?dish=' + encodeURIComponent(id))}
      />
    </div>
  );
}

export default function StatsPage() {
  const { user, familyName, today } = useApp();
  const { locale, t } = useI18n();
  const reduce = useLiveReducedMotion();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const section: StatsSection =
    location.pathname === '/stats/dining' || searchParams.get('tab') === 'dining'
      ? 'dining'
      : location.pathname === '/stats/notes' || searchParams.get('tab') === 'notes'
        ? 'notes'
        : 'cooking';

  // Cooking stats state (existing)
  const [data, setData] = useState<StatsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [visibleKinds, setVisibleKinds] = useState<RoleKind[]>(readStoredVisibleKinds);
  const [tuneSeq, setTuneSeq] = useState(0);
  const [roleToggleSeq, setRoleToggleSeq] = useState(0);

  // Dual journals state (server-driven pagination + facets)
  const [diningItems, setDiningItems] = useState<JournalSummary[]>([]);
  const [diningTotal, setDiningTotal] = useState(0);
  const [diningFacets, setDiningFacets] = useState<JournalFacets>(EMPTY_FACETS);
  const [notesRevision, setNotesRevision] = useState(0);
  const [journalDetails, setJournalDetails] = useState<
    Record<string, JournalDetailResponse>
  >({});
  const [journalsStatus, setJournalsStatus] = useState<
    'ready' | 'loading' | 'error'
  >('ready');
  const [loadingMore, setLoadingMore] = useState(false);
  const [diningView, setDiningView] = useState<DiningView>(() =>
    searchParams.get('view') === 'browse' ? 'browse' : 'timeline',
  );
  const [filters, setFilters] = useState<DiningQuery>({});
  const [articleId, setArticleId] = useState<string | null>(
    () => searchParams.get('article') || null,
  );

  // Editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingDetail, setEditingDetail] =
    useState<JournalDetailResponse | null>(null);
  const [availableDishes, setAvailableDishes] = useState<DishItem[]>([]);

  const loadStats = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.stats.get();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('err.network'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  const loadDiningPage = useCallback(
    async (offset: number, query: DiningQuery, append: boolean) => {
      if (append) setLoadingMore(true);
      else setJournalsStatus('loading');
      try {
        const res = await api.journals.list({
          section: 'shijing',
          city: query.city,
          category: query.category,
          minScore: query.minRating,
          offset,
          limit: JOURNAL_PAGE_SIZE,
        });
        const rows = Array.isArray(res?.journals) ? res.journals : [];
        setDiningTotal(typeof res?.total === 'number' ? res.total : rows.length);
        if (res?.facets) setDiningFacets(res.facets);
        setDiningItems((prev) => {
          if (!append) return rows;
          const seen = new Set(prev.map((j) => j.id));
          return [...prev, ...rows.filter((j) => !seen.has(j.id))];
        });
        setJournalsStatus('ready');
      } catch {
        if (!append) setJournalsStatus('error');
      } finally {
        setLoadingMore(false);
      }
    },
    [],
  );

  const reloadCurrentJournals = useCallback(async () => {
    if (section === 'dining') {
      await loadDiningPage(0, filters, false);
    } else if (section === 'notes') {
      setNotesRevision((r) => r + 1);
    }
  }, [section, filters, loadDiningPage]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  useEffect(() => {
    if (section === 'dining') {
      void loadDiningPage(0, filters, false);
    }
  }, [section, filters, loadDiningPage]);

  // Fetch full detail (bodyMd + full media[] + dishes[] + sameVenueHistory[]) whenever a dining article opens
  useEffect(() => {
    if (!articleId || section === 'notes') return;
    let cancelled = false;
    api.journals
      .detail(articleId)
      .then((res) => {
        if (!cancelled) {
          setJournalDetails((prev) => ({ ...prev, [articleId]: res }));
        }
      })
      .catch(() => {
        // Keep summary fallback if detail fetch transiently fails
      });
    return () => {
      cancelled = true;
    };
  }, [articleId, section]);

  const handleSectionChange = useCallback(
    (next: StatsSection) => {
      setArticleId(null);
      if (next === 'dining') navigate('/stats/dining');
      else if (next === 'notes') navigate('/stats/notes');
      else navigate('/stats');
    },
    [navigate],
  );

  const handleArticleChange = useCallback(
    (nextId: string | null) => {
      setArticleId(nextId);
      const next = new URLSearchParams(searchParams);
      if (nextId) next.set('article', nextId);
      else next.delete('article');
      setSearchParams(next, { replace: true });
    },
    [searchParams, setSearchParams],
  );

  const openComposer = async (editId?: string) => {
    try {
      const [formalMenu, prepMenu] = await Promise.all([
        api.menu.get({ stage: 'formal' }),
        api.menu.get({ stage: 'prep' }),
      ]);
      setAvailableDishes([...formalMenu.dishes, ...prepMenu.dishes]);
    } catch {
      // non-fatal
    }
    if (editId) {
      let detail = journalDetails[editId];
      if (!detail) {
        try {
          detail = await api.journals.detail(editId);
          setJournalDetails((prev) => ({ ...prev, [editId]: detail! }));
        } catch {
          return;
        }
      }
      setEditingDetail(detail);
    } else {
      setEditingDetail(null);
    }
    setEditorOpen(true);
  };

  const kitEntries = useMemo<JournalEntry[]>(
    () =>
      diningItems.map((s) =>
        mapSummaryToKitEntry(s, journalDetails[s.id], locale),
      ),
    [diningItems, journalDetails, locale],
  );

  const activeDetail = articleId ? journalDetails[articleId] : undefined;
  const activeEntry = useMemo<JournalEntry | null>(() => {
    if (!articleId || !activeDetail || section === 'notes') return null;
    return mapSummaryToKitEntry(activeDetail.journal, activeDetail, locale);
  }, [articleId, activeDetail, locale, section]);

  const facetCities = useMemo(
    () => diningFacets.cities.map((c) => ({ id: c.name, label: c.name })),
    [diningFacets],
  );
  const facetCategories = useMemo(
    () => diningFacets.categories.map((c) => ({ id: c.name, label: c.name })),
    [diningFacets],
  );

  const sectionTotalCount = section === 'dining' ? diningTotal : undefined;
  const sectionHasMore =
    section === 'dining' ? diningItems.length < diningTotal : false;
  const handleLoadMore = useCallback(() => {
    if (loadingMore) return;
    if (section === 'dining') {
      void loadDiningPage(diningItems.length, filters, true);
    }
  }, [loadingMore, section, diningItems.length, filters, loadDiningPage]);

  const toggleKind = (kind: RoleKind) => {
    setVisibleKinds((prev) => {
      const has = prev.includes(kind);
      if (has && prev.length <= 1) return prev;
      const next = has
        ? prev.filter((k) => k !== kind)
        : ROLE_KINDS.filter((k) => prev.includes(k) || k === kind);
      saveVisibleKinds(next);
      return next;
    });
    setRoleToggleSeq((s) => s + 1);
  };

  const toggleAllKinds = () => {
    const allSelected = visibleKinds.length === ROLE_KINDS.length;
    const next = allSelected ? DEFAULT_KINDS : [...ROLE_KINDS];
    setVisibleKinds(next);
    saveVisibleKinds(next);
    setTuneSeq((s) => s + 1);
    setRoleToggleSeq((s) => s + 1);
  };

  const sortedMembers = useMemo(() => {
    if (!data) return [];
    return data.members.slice().sort((a, b) => {
      const diff =
        visibleTotalFor(b, visibleKinds) - visibleTotalFor(a, visibleKinds);
      if (diff !== 0) return diff;
      if (b.totals.all !== a.totals.all) return b.totals.all - a.totals.all;
      return b.totals.cook - a.totals.cook;
    });
  }, [data, visibleKinds]);

  const weeksSubtitle = data
    ? locale === 'en'
      ? `Last ${data.weeks} weeks`
      : `近 ${data.weeks} 周`
    : undefined;

  const cookingContent = (
    <div className="pt-2">
      {/* 4 Role Filter Pills: Multi-select per-pill fill + animated CheckIcon signal */}
      <div
        role="group"
        aria-label={t('stats.title')}
        className="flex items-center justify-between gap-1.5 sm:gap-2 lg:justify-start lg:gap-2.5"
      >
        {ROLE_KINDS.map((kind) => {
          const meta = ROLE_META[kind];
          const active = visibleKinds.includes(kind);
          const label = locale === 'en' ? t(meta.shortKey) : t(meta.labelKey);

          return (
            <button
              key={kind}
              type="button"
              data-stats-role-pill={kind}
              aria-pressed={active}
              onClick={() => toggleKind(kind)}
              className={cn(
                'group/rolepill inline-flex min-h-[44px] min-w-[44px] cursor-pointer select-none items-center justify-center rounded-full border px-2.5 sm:px-3.5 text-[14px] font-medium transition-colors duration-150',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--border-focus)]',
                active
                  ? cn('border-transparent', meta.bgClass, meta.fgClass)
                  : 'border-hairline bg-canvas text-ink hover:bg-surface-muted',
              )}
            >
              <span
                data-press-inner="true"
                className={cn(
                  'inline-flex items-center justify-center gap-1 transition-[transform,scale] duration-100 ease-[var(--ease-out)]',
                  !reduce &&
                    'group-active/rolepill:scale-[0.94] motion-reduce:group-active/rolepill:scale-100',
                )}
              >
                <span className="inline-flex size-3.5 shrink-0 items-center justify-center">
                  <AnimatePresence mode="popLayout" initial={false}>
                    {active ? (
                      <m.span
                        key="check"
                        initial={reduce ? false : { opacity: 0, scale: 0.65 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={
                          reduce ? { opacity: 0 } : { opacity: 0, scale: 0.65 }
                        }
                        transition={
                          reduce
                            ? { duration: 0 }
                            : { duration: 0.16, ease: EASINGS.out }
                        }
                        className="inline-flex items-center justify-center"
                        style={{ color: ROLE_SOLID_VAR[kind] }}
                      >
                        <CheckIcon
                          size={12}
                          strokeWidth={2.7}
                          active={active}
                          playOnMount={roleToggleSeq > 0}
                        />
                      </m.span>
                    ) : (
                      <m.i
                        key="dot"
                        aria-hidden="true"
                        initial={reduce ? false : { opacity: 0, scale: 0.65 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={
                          reduce ? { opacity: 0 } : { opacity: 0, scale: 0.65 }
                        }
                        transition={
                          reduce
                            ? { duration: 0 }
                            : { duration: 0.14, ease: EASINGS.out }
                        }
                        className="inline-block size-[7px] rounded-full"
                        style={{ backgroundColor: '#bdbdbc' }}
                      />
                    )}
                  </AnimatePresence>
                </span>
                <span className="whitespace-nowrap">{label}</span>
              </span>
            </button>
          );
        })}
      </div>

      {/* Cardless Member Sections + 18-Week Equal-Spaced Heatmaps */}
      {loading ? (
        <div className="mt-7 space-y-6">
          <Skeleton className="h-[168px] w-full rounded-[16px]" />
          <Skeleton className="h-[168px] w-full rounded-[16px]" />
        </div>
      ) : error || !data ? (
        <EmptyState
          title={error || t('err.network')}
          action={
            <Button variant="secondary" size="sm" onClick={() => void loadStats()}>
              {t('common.retry')}
            </Button>
          }
        />
      ) : sortedMembers.length === 0 ? (
        <EmptyState
          icon={<ChartBarBigIcon size={24} />}
          title={t('wall.emptyTitle')}
          description={t('stats.emptyDesc')}
        />
      ) : (
        <div className="divide-y divide-hairline">
          {sortedMembers.map((member, idx) => {
            const visTotal = visibleTotalFor(member, visibleKinds);
            const isMe = member.user.id === user?.id;

            return (
              <section
                key={member.user.id}
                className={cn(idx === 0 ? 'pt-[30px] pb-[26px]' : 'py-[26px]')}
              >
                <div className="flex items-center gap-[10px]">
                  <Avatar
                    name={member.user.name}
                    avatarPath={member.user.avatarPath}
                    size="md"
                    className="size-[40px] text-[16px]"
                  />
                  <h2 className="truncate text-[18px] font-bold leading-[24px] tracking-[-0.02em] text-ink">
                    {member.user.name}
                  </h2>
                  {isMe && (
                    <span className="text-[13px] text-ink-muted">
                      {locale === 'en' ? 'Me' : '我'}
                    </span>
                  )}
                  <b className="ml-auto shrink-0 text-[25px] font-bold tracking-[-0.03em] text-ink">
                    {visTotal}
                    <span className="ml-1 text-[13px] font-normal text-ink-muted">
                      {t('stats.unitTimes')}
                    </span>
                  </b>
                </div>

                {visTotal > 0 && visibleKinds.length > 1 && (
                  <div className="mt-4 flex h-2 gap-1" aria-hidden="true">
                    {visibleKinds.map(
                      (kind) =>
                        member.totals[kind] > 0 && (
                          <span
                            key={kind}
                            className="rounded-full"
                            style={{
                              flex: member.totals[kind],
                              backgroundColor: ROLE_SOLID_VAR[kind],
                            }}
                          />
                        ),
                    )}
                  </div>
                )}

                <div className="lg:grid lg:grid-cols-2 lg:gap-x-10">
                  {visibleKinds.map((kind) => (
                    <Heatmap
                      key={kind}
                      role={kind}
                      today={data.today}
                      weeks={data.weeks}
                      days={member.days}
                      totalCount={member.totals[kind]}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );

  const headerSubtitle =
    section === 'cooking'
      ? weeksSubtitle
      : section === 'dining'
        ? locale === 'en'
          ? 'Royal dining chronicle'
          : '外食探店志'
        : locale === 'en'
          ? 'Home cooking notes'
          : '居家做菜手札';

  return (
    <div className="lg:[&_.gc-j-nav]:hidden">
      <PageHeader
        title={t('stats.title')}
        subtitle={headerSubtitle}
        right={
          section === 'cooking' ? (
            <button
              type="button"
              data-stats-tune="true"
              aria-label={
                visibleKinds.length === ROLE_KINDS.length
                  ? locale === 'en'
                    ? 'Reset roles'
                    : '恢复默认角色'
                  : locale === 'en'
                    ? 'Show all roles'
                    : '展开全部角色'
              }
              onClick={toggleAllKinds}
              className="group/tune inline-flex size-11 cursor-pointer items-center justify-center rounded-full text-ink focus-visible:outline-2 focus-visible:outline-[var(--border-focus)]"
            >
              <span
                data-press-inner="true"
                className={cn(
                  'inline-flex size-10 items-center justify-center rounded-full bg-surface-muted transition-[background-color,transform,scale] duration-100 ease-[var(--ease-out)] group-hover/tune:bg-surface-hover',
                  !reduce &&
                    'group-active/tune:scale-[0.94] motion-reduce:group-active/tune:scale-100',
                )}
              >
                <TuneIcon
                  size={21}
                  active={visibleKinds.length === ROLE_KINDS.length}
                  triggerKey={tuneSeq}
                />
              </span>
            </button>
          ) : (
            <Button
              variant="primary"
              size="md"
              data-journal-create-btn="true"
              leadingIcon={<PlusIcon size={16} strokeWidth={2.2} />}
              onClick={() => void openComposer()}
            >
              {section === 'dining'
                ? locale === 'en'
                  ? 'New visit'
                  : '记一笔探店'
                : locale === 'en'
                  ? 'New note'
                  : '写一篇手札'}
            </Button>
          )
        }
      />

      {section === 'notes' ? (
        <KitchenSection
          key={`${user?.id ?? 'guest'}:${familyName}`}
          locale={locale}
          articleId={articleId}
          revision={notesRevision}
          handleSectionChange={handleSectionChange}
          handleArticleChange={handleArticleChange}
          openComposer={openComposer}
          navigate={(path) => navigate(path)}
        />
      ) : (
        <JournalWorkspace
          value={section}
          onChange={handleSectionChange}
          cooking={cookingContent}
          entries={kitEntries}
          activeEntry={activeEntry}
          totalCount={section === 'cooking' ? undefined : sectionTotalCount}
          hasMore={sectionHasMore}
          loadingMore={loadingMore}
          onLoadMore={handleLoadMore}
          facetCities={facetCities}
          facetCategories={facetCategories}
          articleId={articleId}
          onArticleChange={handleArticleChange}
          filters={filters}
          onFiltersChange={setFilters}
          diningView={diningView}
          onDiningViewChange={setDiningView}
          status={journalsStatus}
          onRetry={() => void reloadCurrentJournals()}
          onEdit={(id) => void openComposer(id)}
          onDish={(dishId) =>
            navigate(`/dishes?dish=${encodeURIComponent(dishId)}`)
          }
        />
      )}

      {/* Same-venue historical visits comparison strip when reading a Royal Dining article */}
      {section === 'dining' &&
        activeDetail &&
        activeDetail.sameVenueHistory.length > 0 && (
          <section
            data-same-venue-history="true"
            className="mt-8 border-t border-hairline pt-5"
          >
            <h3 className="text-[16px] font-bold text-ink">
              {locale === 'en'
                ? `Other visits to ${activeDetail.journal.venueName || 'this venue'}`
                : `同店历次探访 · ${activeDetail.journal.venueName || ''}`}
            </h3>
            <ul className="mt-3 divide-y divide-hairline-soft">
              {activeDetail.sameVenueHistory.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => handleArticleChange(item.id)}
                    className="flex min-h-[52px] w-full cursor-pointer items-center justify-between gap-3 py-2 text-left transition-opacity hover:opacity-80"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[15px] font-semibold text-ink">
                        {item.title}
                      </div>
                      <div className="text-[12.5px] text-ink-muted tabular-nums">
                        {item.visitedAt}
                        {item.costCents != null && ` · ¥${formatCents(item.costCents)}`}
                      </div>
                    </div>
                    {item.scoreX10 != null && (
                      <span className="shrink-0 text-[13px] font-semibold text-brand-text tabular-nums">
                        ★ {formatScoreX10(item.scoreX10)}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

      <JournalEditorSheet
        open={editorOpen}
        section={section === 'notes' ? 'shouza' : 'shijing'}
        today={today}
        editingDetail={editingDetail}
        availableDishes={availableDishes}
        onClose={() => setEditorOpen(false)}
        onSaved={async (savedId, deleted) => {
          setJournalDetails((prev) => {
            const next = { ...prev };
            delete next[savedId];
            return next;
          });
          await reloadCurrentJournals();
          if (deleted) {
            handleArticleChange(null);
          } else if (section !== 'notes') {
            try {
              const fresh = await api.journals.detail(savedId);
              setJournalDetails((prev) => ({ ...prev, [savedId]: fresh }));
            } catch {
              // ignore
            }
          }
        }}
      />
    </div>
  );
}
