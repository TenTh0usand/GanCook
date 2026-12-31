import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { normalizeNotesQuery, notesKey } from './model'
import type { NotesLoader, NotesPage, NotesQuery, NotesServerSource, NotesStatus } from './model'

interface Snapshot {
  key: string
  loader: NotesLoader
  status: NotesStatus
  page?: NotesPage
  loadingMore?: boolean
  moreError?: boolean
}

export function accessDenied(error: unknown) {
  return error instanceof Object && 'status' in error && (error.status === 401 || error.status === 403)
}

/** Keep loader stable for a given data scope. Change it on user change or refresh. */
export function useNotesPages(input: NotesQuery, loader: NotesLoader, limit = 20): NotesServerSource {
  const { quick, type, tag, dishId } = normalizeNotesQuery(input)
  const key = notesKey(input)
  const active = useRef<AbortController | null>(null)
  const [snapshot, setSnapshot] = useState<Snapshot>()
  const current = snapshot?.key === key && snapshot.loader === loader ? snapshot : undefined

  const request = useCallback(async (previous?: NotesPage) => {
    if (previous && active.current) return
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    const base = { key, loader }
    setSnapshot(previous
      ? { ...base, page: previous, status: 'ready', loadingMore: true }
      : { ...base, status: 'loading' })
    try {
      const offset = previous?.entries.length ?? 0
      const page = await loader({ query: { quick, type, tag, dishId }, offset, limit, signal })
      if (signal.aborted) return
      const entries = [...(previous?.entries ?? []), ...page.entries]
      if (!Number.isSafeInteger(page.total) || page.total < entries.length ||
          (!page.entries.length && entries.length < page.total) ||
          new Set(entries.map(entry => entry.id)).size !== entries.length ||
          entries.some(entry => entry.kind !== 'notes') ||
          (previous && page.total !== previous.total)) {
        // A changed offset window must restart, never look like a complete list.
        setSnapshot({ ...base, status: 'error' })
        return
      }
      setSnapshot({ ...base, status: 'ready', page: { ...page, entries } })
    } catch (error) {
      if (signal.aborted) return
      if (accessDenied(error)) setSnapshot({ ...base, status: 'denied' })
      else if (previous) setSnapshot({ ...base, status: 'ready', page: previous, moreError: true })
      else setSnapshot({ ...base, status: 'error' })
    } finally {
      if (active.current === controller) active.current = null
    }
  }, [key, loader, limit, quick, type, tag, dishId])

  useLayoutEffect(() => {
    void request()
    return () => active.current?.abort()
  }, [request])

  return {
    mode: 'server', query: { quick, type, tag, dishId },
    status: current?.status ?? 'loading',
    page: current?.page,
    loadingMore: current?.loadingMore,
    moreError: current?.moreError,
    onRetry: () => request(),
    onLoadMore: () => {
      const page = current?.page
      if (page && page.entries.length < page.total) return request(page)
    },
  }
}
