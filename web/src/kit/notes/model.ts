import type { LivePhoto } from '../live'

export const noteTypes = ['daily', 'recipe', 'practice', 'tip'] as const
export type NoteType = typeof noteTypes[number]
export type NoteGroup = NoteType | 'unclassified'
export type NotesView = 'timeline' | 'browse'
export type NotesQuick = 'all' | 'daily' | 'insights'
export type NoteDish = { id: string; label: string }

/** Structurally compatible with the host's KitchenNote, including legacy dish. */
export interface NoteEntry {
  kind: 'notes'
  id: string
  date: string
  title: string
  author: string
  summary: string
  /** Optional explicit subtitle; when present (even undefined), NoteDetail shows only explicit subtitles instead of repeating body excerpts. */
  subtitle?: string
  photos: readonly LivePhoto[]
  chapters: readonly { heading?: string; paragraphs: readonly string[] }[]
  dish?: NoteDish
  dishes?: readonly NoteDish[]
  noteType?: NoteType | null
  tags?: readonly string[]
  canEdit?: boolean
}

export interface NotesQuery {
  quick?: NotesQuick
  type?: NoteGroup
  dishId?: string
  tag?: string
}

export interface NotesFacets {
  dishes: readonly NoteDish[]
  tags: readonly string[]
  /** Access-scoped counts after dish + tag, before quick or exact type. */
  counts: Record<NoteGroup, number>
}

export interface NotesPage {
  entries: readonly NoteEntry[]
  total: number
  facets: NotesFacets
}
export type NotesStatus = 'loading' | 'ready' | 'error' | 'denied'
export type NotesAction = () => void | Promise<void>

export interface NotesServerSource {
  mode: 'server'
  query: NotesQuery
  status: NotesStatus
  page?: NotesPage
  loadingMore?: boolean
  moreError?: boolean
  onLoadMore: NotesAction
  onRetry: NotesAction
}
export type NotesSource = NotesServerSource | { mode: 'local'; entries: readonly NoteEntry[] }
export type NotesLoader = (request: {
  query: NotesQuery
  offset: number
  limit: number
  signal: AbortSignal
}) => Promise<NotesPage>

export function noteGroup(value: unknown): NoteGroup {
  return noteTypes.find(type => type === value) ?? 'unclassified'
}

export function linkedDishes(entry: NoteEntry): NoteDish[] {
  const dishes = new Map<string, NoteDish>()
  if (entry.dish) dishes.set(entry.dish.id, entry.dish)
  for (const dish of entry.dishes ?? []) dishes.set(dish.id, dish)
  return [...dishes.values()]
}

// Exact type wins on external input. A quick-nav action explicitly drops it.
export function normalizeNotesQuery(input: NotesQuery): NotesQuery {
  const type = input.type === 'unclassified' ? input.type : noteTypes.find(item => item === input.type)
  let quick: NotesQuick = input.quick === 'daily' || input.quick === 'insights' ? input.quick : 'all'
  if (type === 'daily') quick = 'daily'
  else if (type === 'unclassified') quick = 'all'
  else if (type) quick = 'insights'
  return {
    quick,
    type: type === 'daily' ? undefined : type,
    dishId: input.dishId || undefined,
    tag: input.tag || undefined,
  }
}

export function notesKey(query: NotesQuery) {
  return JSON.stringify(normalizeNotesQuery(query))
}

export function selectNotes(entries: readonly NoteEntry[], input: NotesQuery): NotesPage {
  const query = normalizeNotesQuery(input)
  const counts = { daily: 0, recipe: 0, practice: 0, tip: 0, unclassified: 0 }
  const tags = new Set<string>()
  const dishes = new Map<string, NoteDish>()
  const matches = entries.filter(entry => {
    const linked = linkedDishes(entry)
    for (const dish of linked) dishes.set(dish.id, dish)
    for (const tag of entry.tags ?? []) if (tag) tags.add(tag)
    if (query.dishId && !linked.some(dish => dish.id === query.dishId)) return false
    if (query.tag && !entry.tags?.includes(query.tag)) return false
    const group = noteGroup(entry.noteType)
    counts[group]++
    if (query.type) return group === query.type
    if (query.quick === 'daily') return group === 'daily'
    if (query.quick === 'insights') return group === 'recipe' || group === 'practice' || group === 'tip'
    return true
  })
  matches.sort((a, b) => b.date.localeCompare(a.date))
  return {
    entries: matches,
    total: matches.length,
    facets: { counts, dishes: [...dishes.values()], tags: [...tags] },
  }
}
