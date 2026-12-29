import type { ReactNode } from 'react'
import type { LivePhoto } from '../live'

export interface JournalRef {
  id: string
  label: string
}

export interface JournalChapter {
  heading?: string
  paragraphs: readonly string[]
}

interface Entry {
  id: string
  date: string
  author: string
  title: string
  summary: string
  photos: readonly LivePhoto[]
  chapters: readonly JournalChapter[]
  canEdit?: boolean
}

export interface DiningEntry extends Entry {
  kind: 'dining'
  venue: JournalRef
  city: JournalRef
  category: JournalRef
  rating?: number | null
}

export interface KitchenNote extends Entry {
  kind: 'notes'
  dish?: JournalRef
  dishes?: readonly JournalRef[]
}

export type JournalEntry = DiningEntry | KitchenNote
export type StatsSection = 'cooking' | JournalEntry['kind']
export type DiningView = 'timeline' | 'browse'

export interface DiningQuery {
  city?: string
  category?: string
  minRating?: number
}

export interface JournalTimelineProps {
  entries: readonly JournalEntry[]
  onOpen: (id: string) => void
  muted: boolean
  onMutedChange: (muted: boolean) => void
}

export interface DiningBrowseProps extends Omit<JournalTimelineProps, 'entries'> {
  entries: readonly DiningEntry[]
}

export interface JournalDetailProps {
  entry: JournalEntry
  onBack: () => void
  backLabel?: string
  onEdit?: (articleId: string) => void
  onDish?: (dishId: string) => void
  activePhotoId: string | null
  onPhotoChange: (id: string | null) => void
  muted: boolean
  onMutedChange: (muted: boolean) => void
}

export interface DiningFiltersProps {
  entries: readonly DiningEntry[]
  cities?: readonly JournalRef[]
  categories?: readonly JournalRef[]
  value: DiningQuery
  onChange: (query: DiningQuery) => void
}

export interface JournalWorkspaceProps extends Pick<JournalDetailProps, 'onDish' | 'onEdit'> {
  value: StatsSection
  onChange: (section: StatsSection) => void
  cooking: ReactNode
  entries: readonly JournalEntry[]
  activeEntry?: JournalEntry | null
  totalCount?: number
  hasMore?: boolean
  loadingMore?: boolean
  onLoadMore?: () => void
  facetCities?: readonly JournalRef[]
  facetCategories?: readonly JournalRef[]
  articleId: string | null
  onArticleChange: (id: string | null) => void
  filters: DiningQuery
  onFiltersChange: (filters: DiningQuery) => void
  diningView?: DiningView
  onDiningViewChange?: (view: DiningView) => void
  status?: 'ready' | 'loading' | 'error' | 'denied'
  onRetry?: () => void
}
