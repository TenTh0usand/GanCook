import { useId, useLayoutEffect, useRef, useState } from 'react'
import { AnimatePresence, LayoutGroup, m } from 'motion/react'
import { SectionNav } from '../menu'
import { useKitLocale, useKitMotion } from '../shared'
import { DiningBrowse, JournalDetail, JournalTimeline } from './JournalArticle'
import type { DiningEntry, DiningFiltersProps, DiningView, JournalDetailProps, JournalWorkspaceProps } from './types'
import './journal.css'

function ViewChoice({ value, onChange }: { value: DiningView; onChange: (next: DiningView) => void }) {
  const group = useId()
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const labels = en ? { timeline: 'Timeline', browse: 'Browse by city' } : { timeline: '时间线', browse: '分类浏览' }
  return <LayoutGroup id={group}>
    <div className="gc-j-views" role="radiogroup" aria-label={en ? 'View visits' : '食经视图'}>
      {(['timeline', 'browse'] as const).map(view => (
        <label key={view}>
          <input type="radio" name={group} checked={value === view} onChange={() => onChange(view)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.click()
              }
            }} />
          {value === view && (reduce ? <span className="gc-j-marker" /> :
            <m.span className="gc-j-marker" layoutId="dining-view"
              transition={{ type: 'spring', duration: 0.3, bounce: 0 }} />)}
          <span className="gc-j-view-label">
            <svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true" fill="none"
              stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d={view === 'timeline'
                ? 'M4 2v16M2 5h4m-4 10h4M9 5h9M9 15h7'
                : 'M2 2h6v6H2zM12 2h6v6h-6zM2 12h6v6H2zM12 12h6v6h-6z'} />
            </svg>
            {labels[view]}
          </span>
        </label>
      ))}
    </div>
  </LayoutGroup>
}

export function DiningFilters({ entries, cities, categories, value, onChange }: DiningFiltersProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const labels = en ? { city: 'City', category: 'Cuisine' } : { city: '城市', category: '品类' }

  return (
    <div className="gc-j-filter" role="group" aria-label={en ? 'Filter visits' : '筛选探店记录'} data-reduce={reduce}>
      {(['city', 'category'] as const).map(field => {
        const options = new Map<string, string>()
        const external = field === 'city' ? cities : categories
        if (external) {
          for (const opt of external) options.set(opt.id, opt.label)
        }
        for (const entry of entries) {
          if (!options.has(entry[field].id)) options.set(entry[field].id, entry[field].label)
        }
        if (value[field] && !options.has(value[field]!)) {
          options.set(value[field]!, value[field]!)
        }
        return (
          <label key={field}>
            {labels[field]}
            <select value={value[field] || ''} onChange={event =>
              onChange({ ...value, [field]: event.target.value || undefined })}>
              <option value="">{en ? 'All' : '全部'}</option>
              {[...options].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        )
      })}
      <label>
        {en ? 'Rating' : '评分'}
        <select value={value.minRating ?? ''} onChange={event =>
          onChange({ ...value, minRating: Number(event.target.value) || undefined })}>
          <option value="">{en ? 'Any' : '不限'}</option>
          {[3, 4, 4.5, 5].map(rating => <option key={rating} value={rating}>
            {rating === 5 ? '5.0' : rating.toFixed(1) + '+'}
          </option>)}
        </select>
      </label>
      <button type="button" className="gc-j-button" onClick={() => onChange({})}
        disabled={!value.city && !value.category && !value.minRating}>
        <span>{en ? 'Reset' : '重置'}</span>
      </button>
    </div>
  )
}

function ReadingPane(props: Omit<JournalDetailProps, 'activePhotoId' | 'onPhotoChange'>) {
  const [activePhotoId, onPhotoChange] = useState<string | null>(null)
  return <JournalDetail {...props} activePhotoId={activePhotoId} onPhotoChange={onPhotoChange} />
}

export function JournalWorkspace({
  value, onChange, cooking, entries, activeEntry, totalCount, hasMore, loadingMore, onLoadMore,
  facetCities, facetCategories, articleId, onArticleChange, filters, onFiltersChange,
  onEdit, onDish, status = 'ready', onRetry, diningView, onDiningViewChange,
}: JournalWorkspaceProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const [muted, onMutedChange] = useState(true)
  const [localView, setLocalView] = useState<DiningView>('timeline')
  const view = diningView ?? localView
  const browse = value === 'dining' && view === 'browse'
  const listKey = value === 'dining' ? view : value
  const positions = useRef(new Map<string, number>())
  const panel = useRef<HTMLDivElement>(null)
  const lastArticle = useRef<string | null>(null)
  const playback = { muted, onMutedChange }
  const dining = entries.filter((entry): entry is DiningEntry => entry.kind === 'dining')
  const visits = dining.filter(entry =>
    (!filters.city || entry.city.id === filters.city) &&
    (!filters.category || entry.category.id === filters.category) &&
    (!filters.minRating || (entry.rating != null && entry.rating >= filters.minRating))
  )
  const filtered = value === 'dining' ? visits : entries.filter(entry => entry.kind === 'notes')
  filtered.sort((left, right) => right.date.localeCompare(left.date))
  const displayTotal = totalCount ?? filtered.length
  const active = (activeEntry && activeEntry.id === articleId && activeEntry.kind === value)
    ? activeEntry
    : entries.find(entry => entry.id === articleId && entry.kind === value)
  const ready = status === 'ready' && value !== 'cooking'

  function remember() {
    if (ready && !articleId) positions.current.set(listKey, window.scrollY)
  }

  function open(id: string) {
    remember()
    onArticleChange(id)
  }

  useLayoutEffect(() => {
    if (!ready) {
      lastArticle.current = null
      return
    }
    const previous = lastArticle.current
    lastArticle.current = articleId
    if (articleId) {
      const back = panel.current?.querySelector<HTMLButtonElement>('[data-journal-back]')
      back?.focus({ preventScroll: true })
      back?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      return
    }
    const offset = positions.current.get(listKey)
    if (offset !== undefined) window.scrollTo({ top: offset, behavior: 'instant' })
    if (previous) {
      const titles = panel.current?.querySelectorAll<HTMLButtonElement>('[data-article]')
      const title = Array.from(titles ?? []).find(button => button.dataset.article === previous)
      title?.focus({ preventScroll: offset !== undefined })
    }
  }, [articleId, listKey, ready])

  const message = {
    error: en ? 'Could not load entries.' : '文章加载失败。',
    loading: en ? 'Loading entries…' : '正在读取文章…',
    denied: en ? 'You do not have access to this journal.' : '暂无权限查看此栏目。',
    ready: en ? 'This entry is unavailable.' : '这篇文章暂时无法查看。',
  }[status]

  function content() {
    if (value === 'cooking') return cooking
    if (!ready || (articleId && !active)) return (
      <div className="gc-j-state" role="status">
        <p>{message}</p>
        {status === 'error' && onRetry &&
          <button type="button" className="gc-j-button" onClick={onRetry}>
            <span>{en ? 'Try again' : '重新加载'}</span>
          </button>}
        {articleId && <button type="button" className="gc-j-button" data-journal-back="" onClick={() => onArticleChange(null)}>
          <span>{en ? 'Back' : '返回'}</span>
        </button>}
      </div>
    )
    if (active) return <ReadingPane entry={active} {...playback} onBack={() => onArticleChange(null)}
      backLabel={browse ? (en ? 'Back to browse' : '返回分类浏览') : undefined}
      onEdit={onEdit} onDish={onDish} />

    return <>
      <header className="gc-j-heading flex flex-wrap items-center gap-2">
        <h2>{value === 'dining' ? (en ? 'Royal dining' : '天子食经') : (en ? 'Kitchen notes' : '尚膳司手札')}</h2>
        <div className="gc-j-total" aria-live="polite" aria-atomic="true">
          <AnimatePresence initial={false} mode="popLayout">
            <m.span key={displayTotal} initial={reduce ? false : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}
              transition={{ duration: reduce ? 0 : 0.15 }}>
              {displayTotal} {en ? (displayTotal === 1 ? 'entry' : 'entries') : '篇'}
            </m.span>
          </AnimatePresence>
        </div>
        {value === 'dining' && <ViewChoice value={view} onChange={next => {
          remember()
          if (diningView === undefined) setLocalView(next)
          onDiningViewChange?.(next)
        }} />}
      </header>
      {value === 'dining' ? <DiningFilters entries={dining} cities={facetCities} categories={facetCategories} value={filters} onChange={next => {
        positions.current.delete('timeline')
        positions.current.delete('browse')
        onFiltersChange(next)
      }} /> :
        <p className="gc-j-intro">{en ? 'Home cooking, recipe trials and kitchen notes.' : '居家做菜笔记与食谱心得'}</p>}
      {!filtered.length ?
        <div role="status" className="gc-j-state">
          {value === 'dining' && (dining.length > 0 || filters.city || filters.category || filters.minRating)
            ? (en ? 'No matching visits. Try resetting the filters.' : '没有符合条件的探店记录，可以重置筛选。')
            : (en ? 'No entries yet.' : '还没有文章。')}
        </div> :
        <m.div key={listKey} className="gc-j-results" initial={reduce ? false : { opacity: 0.45 }}
          animate={{ opacity: 1 }} transition={{ duration: reduce ? 0 : 0.18 }}>
          {browse ? <DiningBrowse entries={visits} {...playback} onOpen={open} /> :
            <JournalTimeline entries={filtered} {...playback} onOpen={open} />}
          {hasMore && onLoadMore && (
            <div className="mt-6 flex justify-center">
              <button
                type="button"
                data-journal-load-more="true"
                className="gc-j-button"
                disabled={loadingMore}
                onClick={onLoadMore}
              >
                <span>
                  {loadingMore
                    ? en ? 'Loading more…' : '正在加载更多…'
                    : en
                      ? `Load more (${filtered.length} / ${displayTotal})`
                      : `加载更多（已显示 ${filtered.length} / ${displayTotal} 篇）`}
                </span>
              </button>
            </div>
          )}
        </m.div>}
    </>
  }

  return (
    <section className="gc-j-workspace" data-reduce={reduce}>
      <div className="gc-j-nav">
        <SectionNav section="stats" variant="inline" value={value} onChange={next => {
          if (next === 'dining' || next === 'notes' || next === 'cooking') {
            remember()
            onArticleChange(null)
            onChange(next)
          }
        }} />
      </div>
      <m.div ref={panel} className="gc-j-panel" key={value + '/' + (articleId ?? '')}
        initial={reduce ? false : { opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }}
        transition={{ duration: reduce ? 0 : 0.2 }}>
        {content()}
      </m.div>
    </section>
  )
}
