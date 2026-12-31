import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { m } from 'motion/react'
import { useKitLocale, useKitMotion } from '../shared'
import { Icon, NotesFilters, NotesQuickNav, NotesViewChoice } from './Controls'
import { NoteDetail, NotesBrowse, NotesTimeline } from './Entries'
import type { NoteAction, NotesPlayback } from './Entries'
import { normalizeNotesQuery, notesKey, selectNotes } from './model'
import type { NoteEntry, NotesAction, NotesQuery, NotesSource, NotesStatus, NotesView } from './model'
import { accessDenied } from './useNotesPages'

export interface NotesWorkspaceProps {
  source: NotesSource
  view: NotesView
  onViewChange: (view: NotesView) => void
  query: NotesQuery
  onQueryChange: (query: NotesQuery) => void
  articleId: string | null
  onArticleChange: (id: string | null) => void
  loadDetail?: (id: string, signal: AbortSignal) => Promise<NoteEntry>
  renderBody?: (entry: NoteEntry) => ReactNode
  onDish?: NoteAction
  onEdit?: NoteAction
}

function ActionButton({ action, children, pending }: { action: NotesAction; children: ReactNode; pending?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const en = useKitLocale() === 'en'
  async function run() {
    if (busy || pending) return
    setBusy(true)
    try {
      await action()
      setFailed(false)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return <button type="button" className="gcn-action" aria-disabled={busy || pending} onClick={() => void run()}>
    <span>{failed ? (en ? 'Failed. Retry' : '加载失败，重试') : children}</span>
  </button>
}

function Notice({ status, retry }: { status: NotesStatus; retry?: NotesAction }) {
  const en = useKitLocale() === 'en'
  const labels = en ? {
    loading: 'Loading…', error: 'Could not load notes.', denied: 'You do not have access to these notes.', ready: 'Note unavailable.',
  } : { loading: '正在读取…', error: '读取失败。', denied: '暂无权限查看手札。', ready: '这篇手札暂时无法查看。' }
  return <div role="status" className="gcn-state">
    <p>{labels[status]}</p>
    {status === 'error' && retry && <ActionButton action={retry}>{en ? 'Retry' : '重新加载'}</ActionButton>}
  </div>
}

interface ReadingProps extends NotesPlayback, Pick<NotesWorkspaceProps, 'loadDetail' | 'renderBody' | 'onEdit' | 'onDish'> {
  id: string
  entry?: NoteEntry
}

function Reading({ id, entry, loadDetail, renderBody, ...props }: ReadingProps) {
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ status: NotesStatus; data?: NoteEntry }>()
  useLayoutEffect(() => {
    if (!loadDetail) return
    const controller = new AbortController()
    const { signal } = controller
    setResult({ status: 'loading' })
    async function fetchEntry(load: NonNullable<typeof loadDetail>) {
      try {
        const data = await load(id, signal)
        if (signal.aborted) return
        if (data.id !== id || data.kind !== 'notes') setResult({ status: 'denied' })
        else setResult({ status: 'ready', data })
      } catch (error) {
        if (!signal.aborted) setResult({ status: accessDenied(error) ? 'denied' : 'error' })
      }
    }
    void fetchEntry(loadDetail)
    return () => controller.abort()
  }, [id, loadDetail, retry])
  const full = loadDetail ? result?.data : entry
  if (!full || full.kind !== 'notes') return <Notice status={loadDetail ? result?.status ?? 'loading' : 'ready'}
    retry={() => setRetry(value => value + 1)} />
  return <NoteDetail entry={full} {...props}>{renderBody?.(full)}</NoteDetail>
}

function scrollParent(root: HTMLElement) {
  for (let node = root.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node
  }
  return document.scrollingElement ?? document.documentElement
}

export function NotesWorkspace({
  source, view, onViewChange, query: input, onQueryChange, articleId, onArticleChange,
  loadDetail, renderBody, onDish, onEdit,
}: NotesWorkspaceProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const [muted, onMutedChange] = useState(true)
  const playback = { muted, onMutedChange }
  const root = useRef<HTMLElement>(null)
  const bar = useRef<HTMLElement>(null)
  const saved = useRef(new Map<string, { offset: number; cover: boolean }>())
  const appended = useRef<{ context: string; start: number } | null>(null)
  const previous = useRef({ view, articleId })
  const fromLink = useRef(false)
  const query = normalizeNotesQuery(input)
  const key = notesKey(query)
  const context = view + key
  const local = source.mode === 'local' ? source.entries : undefined
  const remote = source.mode === 'server' ? source : undefined
  const { quick, type, dishId, tag } = query
  const matches = useMemo(() => local && selectNotes(local, { quick, type, dishId, tag }),
    [local, quick, type, dishId, tag])
  const stale = remote && remote.status !== 'denied' && notesKey(remote.query) !== key
  const status = stale ? 'loading' : remote?.status ?? 'ready'
  const page = status === 'ready' ? matches ?? remote?.page : undefined
  const partial = !!page && page.entries.length < page.total
  const entries = page?.entries ?? []
  const selected = (local ?? entries).find(entry => entry.id === articleId)
  const List = view === 'browse' ? NotesBrowse : NotesTimeline
  const filtered = key !== notesKey({})

  function remember() {
    if (!root.current) return
    const offset = scrollParent(root.current).scrollTop
    const cover = !!document.activeElement?.classList.contains('gc-live-hit')
    saved.current.set(context, { offset, cover })
  }

  function change(next: NotesQuery) {
    const normalized = normalizeNotesQuery(next)
    if (notesKey(normalized) === key) return
    saved.current.clear()
    onQueryChange(normalized)
  }

  useLayoutEffect(() => {
    const request = appended.current
    if (!request) return
    if (request.context !== context || articleId || status !== 'ready') {
      appended.current = null
      return
    }
    const next = entries[request.start]
    if (!next) return
    appended.current = null
    const active = document.activeElement
    if (active !== document.body && !active?.closest('.gcn-more')) return
    const tile = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-note]') ?? [])
      .find(node => node.dataset.note === next.id)
    tile?.querySelector<HTMLElement>('[data-title]')?.focus()
  }, [entries, context, articleId, status])

  useLayoutEffect(() => {
    const element = root.current
    const header = bar.current
    if (!element || !header) return
    const measure = () => element.style.setProperty('--gcn-height', header.offsetHeight + 'px')
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(header)
    return () => observer.disconnect()
  }, [articleId, status === 'denied'])

  useLayoutEffect(() => {
    const element = root.current
    if (!element || status === 'denied') return
    const last = previous.current
    if (articleId) {
      if (last.articleId !== articleId) {
        const back = element.querySelector<HTMLElement>('[data-back]')
        back?.focus({ preventScroll: true })
        element.scrollIntoView({ block: 'start', behavior: 'instant' })
      }
    } else if (fromLink.current) {
      fromLink.current = false
      element.querySelector<HTMLElement>('[data-filters] select')?.focus({ preventScroll: true })
      element.scrollIntoView({ block: 'start', behavior: 'instant' })
    } else if (last.articleId || last.view !== view) {
      if (status === 'loading') return
      const position = saved.current.get(context)
      const scroll = scrollParent(element)
      if (position) scroll.scrollTo({ top: position.offset, behavior: 'instant' })
      else if (element.getBoundingClientRect().top < 0 || last.articleId) {
        element.scrollIntoView({ block: 'start', behavior: 'instant' })
      }
      if (last.articleId) {
        const tile = Array.from(element.querySelectorAll<HTMLElement>('[data-note]'))
          .find(node => node.dataset.note === last.articleId)
        const photo = position?.cover && tile?.querySelector<HTMLElement>('.gc-live-hit')
        const target = photo || tile?.querySelector<HTMLElement>('[data-title]') ||
          element.querySelector<HTMLElement>('input:checked')
        target?.focus({ preventScroll: true })
        if (!position || !tile) target?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
      }
    }
    previous.current = { view, articleId }
  }, [view, articleId, context, status])

  const filters = { value: query, onChange: change, facets: page?.facets }
  const transition = { duration: reduce ? 0 : 0.2 }
  const initial = reduce ? false : { opacity: 0.45 }
  return <section className="gcn-workspace" ref={root} data-reduce={reduce}
    aria-label={en ? 'Kitchen notes' : '尚膳司手札'}>
    {status === 'denied' ? <Notice status="denied" /> : articleId ?
      <m.div key={articleId} initial={initial} animate={{ opacity: 1 }} transition={transition} className="gcn-reading">
        <button type="button" className="gcn-action" data-back="" onClick={() => onArticleChange(null)}>
          <span><Icon name="back" />{view === 'browse' ? (en ? 'Back to browse' : '返回分类浏览')
            : (en ? 'Back to timeline' : '返回时间线')}</span>
        </button>
        {loadDetail || selected
          ? <Reading id={articleId} entry={selected} loadDetail={loadDetail} renderBody={renderBody}
              onEdit={onEdit} onDish={onDish} {...playback} />
          : <Notice status={status} retry={remote?.onRetry} />}
      </m.div> :
      <>
        <header className="gcn-bar" ref={bar}>
          <div className="gcn-heading">
            <h2>{en ? 'Kitchen notes' : '尚膳司手札'}</h2>
            <span className="gcn-count" aria-live="polite" aria-atomic="true">
              {page && <m.span key={page.total} initial={reduce ? false : { opacity: 0 }}
                animate={{ opacity: 1 }} transition={{ duration: reduce ? 0 : 0.16 }}>
                {page.total} {en ? (page.total === 1 ? 'note' : 'notes') : '篇'}
              </m.span>}
            </span>
            <NotesViewChoice value={view} onChange={next => { remember(); onViewChange(next) }} />
          </div>
          <NotesQuickNav {...filters} />
        </header>
        <div data-filters=""><NotesFilters {...filters} /></div>
        {query.quick === 'insights' && <p className="gcn-hint">
          {en ? 'Insights include recipe notes, practice reviews and kitchen tips.' : '心得包括食谱心得、练菜复盘和厨房技巧。'}
        </p>}
        {!page ? <Notice status={status === 'ready' ? 'error' : status} retry={remote?.onRetry} /> :
          !entries.length ? <div role="status" className="gcn-state">
            {filtered ? <>
              <p>{en ? 'No notes match these filters.' : '没有符合条件的手札。'}</p>
              <button type="button" className="gcn-action" onClick={() => { fromLink.current = true; change({}) }}>
                <span>{en ? 'Clear filters' : '清除全部筛选'}</span>
              </button>
            </> : (en ? 'No kitchen notes yet.' : '还没有手札。')}
          </div> :
          <m.div className="gcn-results" key={context} initial={initial} animate={{ opacity: 1 }} transition={transition}>
            <List entries={entries} partial={partial} query={query} {...playback}
              onOpen={id => { remember(); onArticleChange(id) }}
              onQueryChange={next => { fromLink.current = true; change(next) }} />
            {remote && partial && <div className="gcn-more" aria-live="polite">
              <span>{en ? 'Showing' : '已显示'} {entries.length} / {page.total}</span>
              <ActionButton pending={remote.loadingMore} action={() => {
                appended.current = { context, start: entries.length }
                return remote.onLoadMore()
              }}>
                {remote.loadingMore ? (en ? 'Loading…' : '正在加载…')
                  : remote.moreError ? (en ? 'Retry loading more' : '加载失败，重试')
                  : (en ? 'Load more' : '加载更多')}
              </ActionButton>
            </div>}
          </m.div>}
      </>}
  </section>
}
