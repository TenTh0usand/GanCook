import { useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { LivePhotoCard, LivePhotoViewer } from '../live'
import { useKitLocale, useKitMotion } from '../shared'
import { Icon, names, NoteTypeLabel } from './Controls'
import { linkedDishes, noteGroup, noteTypes } from './model'
import type { NoteEntry, NoteGroup, NotesQuery } from './model'

export interface NotesPlayback {
  muted: boolean
  onMutedChange: (muted: boolean) => void
}

export interface NotesListProps extends NotesPlayback {
  entries: readonly NoteEntry[]
  onOpen: (id: string) => void
  query: NotesQuery
  onQueryChange: (query: NotesQuery) => void
  partial?: boolean
}

export type NoteAction = (id: string) => void | Promise<void>
export interface NoteDetailProps extends NotesPlayback {
  entry: NoteEntry
  onDish?: NoteAction
  onEdit?: NoteAction
  children?: ReactNode
}

function dateLabel(date: string, en: boolean, format: Intl.DateTimeFormatOptions) {
  const parsed = new Date(date.slice(0, 10))
  return Number.isNaN(parsed.getTime()) ? date :
    parsed.toLocaleDateString(en ? 'en-US' : 'zh-CN', { ...format, timeZone: 'UTC' })
}

function Preview({ entry, browse, onOpen, muted, onMutedChange, query, onQueryChange }:
  Omit<NotesListProps, 'entries'> & { entry: NoteEntry; browse?: boolean }) {
  const en = useKitLocale() === 'en'
  const cover = entry.photos[0]
  const dishes = linkedDishes(entry)
  const tags = [...new Set(entry.tags?.filter(Boolean))]
  const Heading = browse ? 'h4' : 'h5'
  return <article className="gcn-preview" data-note={entry.id} data-photo={!!cover}>
    {cover && <LivePhotoCard photo={cover} muted={muted} onMutedChange={onMutedChange}
      openLabel={entry.title} onOpen={() => onOpen(entry.id)} />}
    <div className="gcn-copy">
      <div className="gcn-byline">
        {browse
          ? <time dateTime={entry.date}>{dateLabel(entry.date, en, { year: 'numeric', month: 'short', day: 'numeric' })}</time>
          : <NoteTypeLabel value={entry.noteType} />}
        <span>{entry.author}</span>
      </div>
      <Heading>
        <button type="button" className="gcn-action gcn-title" data-title="" onClick={() => onOpen(entry.id)}>
          <span>{entry.title}</span>
        </button>
      </Heading>
      {!browse && entry.summary && <p>{entry.summary}</p>}
      {(dishes.length > 0 || tags.length > 0) && <div className="gcn-links">
        {dishes.map(dish => <button type="button" className="gcn-action" key={'dish-' + dish.id}
          aria-label={(en ? 'Filter by dish, ' : '筛选菜品，') + dish.label}
          aria-pressed={query.dishId === dish.id}
          onClick={() => onQueryChange({ ...query, dishId: query.dishId === dish.id ? undefined : dish.id })}>
          <span><Icon name="dish" />{dish.label}</span>
        </button>)}
        {tags.map(tag => <button type="button" className="gcn-action" key={'tag-' + tag}
          aria-label={(en ? 'Filter by tag, ' : '筛选标签，') + tag}
          aria-pressed={query.tag === tag}
          onClick={() => onQueryChange({ ...query, tag: query.tag === tag ? undefined : tag })}>
          <span>#{tag}</span>
        </button>)}
      </div>}
    </div>
  </article>
}

function groupBy(entries: readonly NoteEntry[], key: (entry: NoteEntry) => string) {
  const groups = new Map<string, NoteEntry[]>()
  for (const item of entries) {
    const id = key(item)
    const group = groups.get(id)
    if (group) group.push(item)
    else groups.set(id, [item])
  }
  return groups
}

function Sections({ entries, browse, partial, ...props }: NotesListProps & { browse: boolean }) {
  const locale = useKitLocale()
  const en = locale === 'en'
  const reduce = useKitMotion()
  const prefix = useId()
  const index = useRef<HTMLDivElement>(null)
  const groups = groupBy(entries, entry => browse ? noteGroup(entry.noteType) : entry.date.slice(0, 7))
  const keys = browse ? [...noteTypes, 'unclassified'].filter(name => groups.has(name))
    : [...groups.keys()].sort().reverse()
  const label = (key: string) => browse ? names[locale][key as NoteGroup]
    : dateLabel(key + '-01', en, { year: 'numeric', month: 'long' })
  function jump(destination: HTMLElement | null) {
    destination?.focus({ preventScroll: true })
    destination?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }

  return <div className={browse ? 'gcn-browse' : 'gcn-timeline'} data-reduce={reduce}>
    <div className="gcn-index" ref={index} tabIndex={-1} role="group"
      aria-label={browse ? (en ? 'Jump to type' : '跳转类型') : (en ? 'Jump to month' : '跳转月份')}>
      {partial && <small>{en ? 'Loaded' : '已加载'}</small>}
      {keys.map(key => <button type="button" key={key} className="gcn-action"
        aria-controls={prefix + key} onClick={() => jump(document.getElementById(prefix + key))}>
        <span>{label(key)} <small>{groups.get(key)?.length}</small></span>
      </button>)}
    </div>
    {keys.map(key => {
      const items = groups.get(key)!
      return <section key={key} aria-labelledby={prefix + key} className="gcn-section">
        <div className="gcn-section-line">
          <h3 id={prefix + key} tabIndex={-1}>
            {browse && <Icon name={key as NoteGroup} />}
            {label(key)}
            <small>{partial && (en ? 'Loaded ' : '已加载 ')}{items.length}</small>
          </h3>
          <button type="button" className="gcn-action" aria-label={en ? 'Back to index' : '返回索引'}
            onClick={() => jump(index.current)}><span><Icon name="up" /></span></button>
        </div>
        {browse ?
          <ul className="gcn-grid">
            {items.map(entry => <li key={entry.id}><Preview {...props} entry={entry} browse /></li>)}
          </ul> :
          [...groupBy(items, item => item.date.slice(0, 10))].sort(([a], [b]) => b.localeCompare(a)).map(([date, day]) =>
            <div className="gcn-day" key={date}>
              <h4><time dateTime={date}>
                <strong>{date.slice(8, 10)}</strong>
                {dateLabel(date, en, { weekday: 'short' })}
              </time></h4>
              <ol>{day.map(entry => <li key={entry.id}><Preview {...props} entry={entry} /></li>)}</ol>
            </div>)}
      </section>
    })}
  </div>
}

export function NotesTimeline(props: NotesListProps) {
  return <Sections {...props} browse={false} />
}

export function NotesBrowse(props: NotesListProps) {
  return <Sections {...props} browse />
}

export function NoteDetail({ entry, onDish, onEdit, children, ...playback }: NoteDetailProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const [active, setActive] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [hero, ...gallery] = entry.photos
  async function act(action: NoteAction, id: string) {
    if (pending) return
    setPending(true)
    setFailed(false)
    try {
      await action(id)
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }
  function figure(photo: NoteEntry['photos'][number]) {
    return <figure key={photo.id}>
      <LivePhotoCard {...playback} photo={photo} onOpen={() => setActive(photo.id)} />
      {photo.status !== 'denied' && photo.caption && <figcaption>{photo.caption}</figcaption>}
    </figure>
  }
  const lede = 'subtitle' in entry
    ? entry.subtitle
    : (entry.summary && entry.summary !== entry.chapters[0]?.paragraphs[0] ? entry.summary : undefined)
  return <article className="gcn-detail" data-reduce={reduce}>
    <div className="gcn-byline">
      <NoteTypeLabel value={entry.noteType} />
      <time dateTime={entry.date}>{dateLabel(entry.date, en, { month: 'long', day: 'numeric', year: 'numeric' })}</time>
      {entry.author}
      {entry.canEdit && onEdit && <button type="button" className="gcn-action" aria-disabled={pending}
        onClick={() => void act(onEdit, entry.id)}>
        <span><Icon name="edit" />{en ? 'Edit' : '编辑'}</span>
      </button>}
    </div>
    {failed && <p role="alert">{en ? 'Could not open. Try again.' : '打开失败，请重试。'}</p>}
    <h2>{entry.title}</h2>
    {lede && <p className="gcn-lede">{lede}</p>}
    {hero && figure(hero)}
    {children ?? entry.chapters.map((chapter, index) => <section className="gcn-chapter" key={index}>
      {chapter.heading && <h3>{chapter.heading}</h3>}
      {chapter.paragraphs.map((paragraph, i) => <p key={i}>{paragraph}</p>)}
    </section>)}
    {gallery.length > 0 && <div className="gcn-gallery">{gallery.map(figure)}</div>}
    {entry.tags?.length ? <p className="gcn-tags">{entry.tags.map(tag => '#' + tag).join('　')}</p> : null}
    {onDish && linkedDishes(entry).map(dish =>
      <button key={dish.id} type="button" className="gcn-action gcn-linked" aria-disabled={pending}
        onClick={() => void act(onDish, dish.id)}>
        <span><Icon name="dish" />{en ? 'View dish' : '查看关联菜品'} · {dish.label}</span>
      </button>)}
    <LivePhotoViewer {...playback} photos={entry.photos} activeId={active} onChange={setActive} />
  </article>
}
