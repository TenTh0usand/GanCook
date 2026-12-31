import { useId } from 'react'
import { LayoutGroup, m } from 'motion/react'
import { useKitLocale, useKitMotion } from '../shared'
import { normalizeNotesQuery, noteGroup, noteTypes } from './model'
import type { NoteGroup, NotesFacets, NotesQuery, NotesView, NoteType } from './model'
import './notes.css'

export const names = {
  zh: { daily: '每日做饭', recipe: '食谱心得', practice: '练菜复盘', tip: '厨房技巧', unclassified: '未分类' },
  en: { daily: 'Daily cooking', recipe: 'Recipe notes', practice: 'Practice reviews', tip: 'Kitchen tips', unclassified: 'Unclassified' },
}

const paths = {
  daily: 'M3 10h18l-2 9H5zM1 12h2m18 0h2M4 7h16m-9-3h2',
  recipe: 'M12 6C9 4 6 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1v14',
  practice: 'M4 10a8 8 0 1 1 2 8M4 4v6h6m0 2 2 2 4-4',
  tip: 'M9 17c0-4-4-4-4-9a7 7 0 0 1 14 0c0 5-4 5-4 9ZM10 21h4',
  unclassified: 'M5 3h14v18H5zM8 8h8m-8 4h6',
  back: 'M20 12H4m7-7-7 7 7 7',
  edit: 'M4 15 3 21l6-1L21 8l-5-5ZM13 6l5 5',
  dish: 'M3 16h18M5 16a7 7 0 0 1 14 0M12 9V6m-2 0h4M6 19h12',
  up: 'M12 21V4M5 11l7-7 7 7',
}

export function Icon({ name }: { name: keyof typeof paths }) {
  return <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>
}

export interface NoteTypeLabelProps { value?: NoteType | null }
export function NoteTypeLabel({ value }: NoteTypeLabelProps) {
  const group = noteGroup(value)
  return <span className="gcn-type" data-type={group} data-reduce={useKitMotion()}>
    <Icon name={group} />{names[useKitLocale()][group]}
  </span>
}

export interface NoteTypeSelectProps {
  value: NoteType | null
  onChange: (type: NoteType | null) => void
  disabled?: boolean
  required?: boolean
}
export function NoteTypeSelect({ value, onChange, disabled, required }: NoteTypeSelectProps) {
  const locale = useKitLocale()
  const en = locale === 'en'
  return <label className="gcn-field">
    {en ? 'Note type' : '手札类型'}
    <select value={value ?? ''} disabled={disabled} required={required}
      onChange={event => onChange(noteTypes.find(type => type === event.target.value) ?? null)}>
      <option value="">{required ? (en ? 'Choose a type' : '请选择类型') : names[locale].unclassified}</option>
      {noteTypes.map(type => <option key={type} value={type}>{names[locale][type]}</option>)}
    </select>
  </label>
}

export interface NotesViewChoiceProps {
  value: NotesView
  onChange: (view: NotesView) => void
}
export function NotesViewChoice({ value, onChange }: NotesViewChoiceProps) {
  const group = useId()
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const labels = en ? { timeline: 'Timeline', browse: 'Browse by type' } : { timeline: '时间线', browse: '分类浏览' }
  return <LayoutGroup id={group}>
    <div className="gcn-views" role="radiogroup" aria-label={en ? 'Notes view' : '手札视图'} data-reduce={reduce}>
      {(['timeline', 'browse'] as const).map(view => (
        <label key={view}>
          <input type="radio" name={group} checked={value === view} onChange={() => onChange(view)}
            onKeyDown={event => {
              if (event.key === 'Enter') {
                event.preventDefault()
                event.currentTarget.click()
              }
            }} />
          {value === view && (reduce ? <span className="gcn-marker" /> :
            <m.span className="gcn-marker" layoutId="notes-view"
              transition={{ type: 'spring', duration: 0.3, bounce: 0 }} />)}
          <span className="gcn-view-label">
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

export interface NotesFiltersProps {
  value: NotesQuery
  onChange: (query: NotesQuery) => void
  facets?: NotesFacets
}

export function NotesQuickNav({ value, facets, onChange }: NotesFiltersProps) {
  const group = useId()
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const labels = en ? { all: 'All', daily: 'Daily cooking', insights: 'Insights' }
    : { all: '全部', daily: '只看每日做饭', insights: '只看心得' }
  const counts = facets?.counts
  const totals = counts && {
    all: Object.values(counts).reduce((a, b) => a + b, 0),
    daily: counts.daily,
    insights: counts.recipe + counts.practice + counts.tip,
  }
  const query = normalizeNotesQuery(value)
  const description = en ? 'Insights include recipe notes, practice reviews and kitchen tips.'
    : '心得包括食谱心得、练菜复盘和厨房技巧。'
  return <LayoutGroup id={group}>
    <div className="gcn-quick" role="group" aria-label={en ? 'Quick filters' : '快捷筛选'} data-reduce={reduce}>
      {(['all', 'daily', 'insights'] as const).map(quick =>
        <button type="button" key={quick} aria-pressed={query.quick === quick}
          aria-describedby={quick === 'insights' ? group : undefined}
          onClick={() => onChange({ ...query, quick, type: undefined })}>
          <span>{labels[quick]} <small>{totals?.[quick] ?? '–'}</small></span>
          {query.quick === quick && (reduce ? <i /> :
            <m.i layoutId="quick" transition={{ type: 'spring', duration: 0.3, bounce: 0 }} />)}
        </button>)}
      <span hidden id={group}>{description}</span>
    </div>
  </LayoutGroup>
}

export function NotesFilters({ value, facets, onChange }: NotesFiltersProps) {
  const locale = useKitLocale()
  const en = locale === 'en'
  const query = normalizeNotesQuery(value)
  const type: NoteGroup | undefined = query.quick === 'daily' ? 'daily' : query.type
  const dishes = new Map(facets?.dishes.map(d => [d.id, d.label]))
  const tags = new Set(facets?.tags)
  if (query.dishId && !dishes.has(query.dishId)) dishes.set(query.dishId, en ? 'Selected dish' : '已选菜品')
  if (query.tag) tags.add(query.tag)
  const all = en ? 'All' : '全部'
  return <div className="gcn-filters" role="group" aria-label={en ? 'Filter notes' : '筛选手札'} data-reduce={useKitMotion()}>
    <label className="gcn-field">{en ? 'Type' : '手札类型'}
      <select value={type ?? ''} onChange={event => onChange(normalizeNotesQuery({
        ...query, quick: 'all', type: event.target.value ? noteGroup(event.target.value) : undefined,
      }))}>
        <option value="">{query.quick === 'insights' && !type ? (en ? 'All insights' : '全部心得') : all}</option>
        {[...noteTypes, 'unclassified' as const].map(name =>
          <option key={name} value={name}>{names[locale][name]}</option>)}
      </select>
    </label>
    <label className="gcn-field">{en ? 'Dish' : '关联菜品'}
      <select value={query.dishId ?? ''} onChange={event => onChange({ ...query, dishId: event.target.value || undefined })}>
        <option value="">{all}</option>
        {[...dishes].map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
    <label className="gcn-field">{en ? 'Tag' : '标签'}
      <select value={query.tag ?? ''} onChange={event => onChange({ ...query, tag: event.target.value || undefined })}>
        <option value="">{all}</option>
        {[...tags].map(tag => <option key={tag} value={tag}>{tag}</option>)}
      </select>
    </label>
    <button className="gcn-action" type="button" onClick={() => onChange({})}
      disabled={query.quick === 'all' && !type && !query.dishId && !query.tag}>
      <span>{en ? 'Reset' : '重置'}</span>
    </button>
  </div>
}
