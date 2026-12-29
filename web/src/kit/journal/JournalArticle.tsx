import { useId } from 'react'
import { LayoutGroup, m } from 'motion/react'
import { LivePhotoCard, LivePhotoViewer } from '../live'
import { useKitLocale, useKitMotion } from '../shared'
import type { DiningBrowseProps, DiningEntry, JournalDetailProps, JournalEntry, JournalTimelineProps } from './types'
import './journal.css'

const icons = {
  back: 'M20 12H4m7-7-7 7 7 7',
  edit: 'm4 15-1 6 6-1L21 8l-5-5zM13 6l5 5',
  dish: 'M3 16h18M5 16a7 7 0 0 1 14 0M12 9V6m-2 0h4M6 19h12',
  next: 'm9 5 7 7-7 7',
  star: 'm12 3 3 6 6 1-4.5 4.5 1 6L12 18l-5.5 2.5 1-6L3 10l6-1Z',
}

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"
    stroke="currentColor" strokeWidth="1.8" fill={name === 'star' ? 'currentColor' : 'none'}
    strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]} /></svg>
}

function Byline({ entry }: { entry: JournalEntry }) {
  const en = useKitLocale() === 'en'
  const label = new Date(entry.date).toLocaleDateString(en ? 'en-US' : 'zh-CN', {
    timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric',
  })
  return <div className="gc-j-byline flex flex-wrap items-center gap-x-3 gap-y-1">
    <time dateTime={entry.date}>{label}</time>
    <span>{entry.author}</span>
  </div>
}

function Metadata({ entry, grouped }: { entry: JournalEntry; grouped?: boolean }) {
  const en = useKitLocale() === 'en'
  if (entry.kind === 'notes') {
    const linked = entry.dishes && entry.dishes.length > 0
      ? entry.dishes
      : entry.dish
        ? [entry.dish]
        : []
    return <div className="gc-j-meta">
      <span className="gc-j-note">{en ? 'Home cooking' : '居家做菜'}</span>
      {linked.map(d => <span key={d.id}>{d.label}</span>)}
    </div>
  }
  return <div className="gc-j-meta">
    <strong>{entry.venue.label}</strong>
    {!grouped && <span>{entry.city.label}</span>}
    <span>{entry.category.label}</span>
    {entry.rating != null && (
      <span className="gc-j-rating">
        <Icon name="star" /> {entry.rating.toFixed(1)} / 5
      </span>
    )}
  </div>
}

export function JournalTimeline({ entries, onOpen, ...playback }: JournalTimelineProps) {
  const reduce = useKitMotion()
  const group = useId()
  return (
    <LayoutGroup id={group}>
      <ol className="gc-j-list" data-reduce={reduce}>
        {entries.map(entry => {
          const cover = entry.photos[0]
          return (
            <m.li key={entry.id} layout={reduce ? false : 'position'}
              initial={reduce ? false : { y: 6, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={reduce ? { duration: 0 } : {
                duration: 0.19, layout: { type: 'spring', duration: 0.32, bounce: 0 },
              }}>
              <article className="gc-j-row" data-cover={!!cover}>
                <Byline entry={entry} />
                {cover && <LivePhotoCard photo={cover} {...playback}
                  openLabel={entry.title} onOpen={() => onOpen(entry.id)} />}
                <div className="gc-j-copy">
                  <Metadata entry={entry} />
                  <h3>
                    <button className="gc-j-button gc-j-title" type="button"
                      data-article={entry.id} onClick={() => onOpen(entry.id)}>
                      <span>{entry.title}</span>
                    </button>
                  </h3>
                  <p>{entry.summary}</p>
                </div>
              </article>
            </m.li>
          )
        })}
      </ol>
    </LayoutGroup>
  )
}

export function DiningBrowse({ entries, onOpen, ...playback }: DiningBrowseProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const cities = new Map<string, DiningEntry[]>()
  for (const entry of entries) {
    const group = cities.get(entry.city.id)
    if (group) group.push(entry)
    else cities.set(entry.city.id, [entry])
  }

  return <div className="gc-j-browse" data-reduce={reduce}>
    {[...cities].map(([id, visits]) => (
      <section className="gc-j-city" key={id}>
        <h3>{visits[0].city.label}
          <small>{visits.length} {en ? (visits.length === 1 ? 'visit' : 'visits') : '篇'}</small>
        </h3>
        <ul>
          {visits.map(entry => {
            const cover = entry.photos[0]
            return <li key={entry.id}>
              <article data-cover={!!cover}>
                {cover && <LivePhotoCard photo={cover} {...playback}
                  openLabel={entry.title} onOpen={() => onOpen(entry.id)} />}
                <div className="gc-j-copy">
                  <Metadata entry={entry} grouped />
                  <h4>
                    <button className="gc-j-button gc-j-title" type="button"
                      data-article={entry.id} onClick={() => onOpen(entry.id)}>
                      <span>{entry.title}</span>
                    </button>
                  </h4>
                  <Byline entry={entry} />
                </div>
              </article>
            </li>
          })}
        </ul>
      </section>
    ))}
  </div>
}

export function JournalDetail({ entry, onBack, backLabel, onEdit, onDish, activePhotoId, onPhotoChange, ...playback }: JournalDetailProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const [hero, ...others] = entry.photos
  const linkedDishes = entry.kind === 'notes'
    ? (entry.dishes && entry.dishes.length > 0
        ? entry.dishes
        : entry.dish
          ? [entry.dish]
          : [])
    : []
  return (
    <article className="gc-j-article" data-reduce={reduce}>
      <div className="gc-j-tools flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="gc-j-button" onClick={onBack} data-journal-back="">
          <span><Icon name="back" />{backLabel ?? (en ? 'Back to entries' : '返回时间线')}</span>
        </button>
        {entry.canEdit && onEdit &&
          <button type="button" className="gc-j-button" onClick={() => onEdit(entry.id)}>
            <span><Icon name="edit" />{en ? 'Edit' : '编辑'}</span>
          </button>}
      </div>
      <header>
        <Byline entry={entry} />
        <h2>{entry.title}</h2>
        <Metadata entry={entry} />
        <p>{entry.summary}</p>
      </header>
      {hero && <figure>
        <LivePhotoCard {...playback} photo={hero} onOpen={() => onPhotoChange(hero.id)} />
        {hero.status !== 'denied' && hero.caption && <figcaption>{hero.caption}</figcaption>}
      </figure>}
      {entry.chapters.map((chapter, i) => (
        <section key={i} className="gc-j-chapter">
          {chapter.heading && <h3>{chapter.heading}</h3>}
          {chapter.paragraphs.map((paragraph, j) => <p key={j}>{paragraph}</p>)}
        </section>
      ))}
      {others.length > 0 && <div className="gc-j-gallery">
        {others.map(photo =>
          <figure key={photo.id}>
            <LivePhotoCard {...playback} photo={photo} onOpen={() => onPhotoChange(photo.id)} />
            {photo.status !== 'denied' && photo.caption && <figcaption>{photo.caption}</figcaption>}
          </figure>
        )}
      </div>}
      {linkedDishes.length > 0 && onDish && (
        <div className="gc-j-dishes" data-journal-linked-dishes="true">
          {linkedDishes.map(dish => (
            <button
              key={dish.id}
              type="button"
              data-linked-dish-id={dish.id}
              className="gc-j-button gc-j-dish"
              onClick={() => onDish(dish.id)}
            >
              <span><Icon name="dish" />{en ? 'View dish' : '查看关联菜品'} · {dish.label}<Icon name="next" /></span>
            </button>
          ))}
        </div>
      )}
      <LivePhotoViewer {...playback} photos={entry.photos} activeId={activePhotoId} onChange={onPhotoChange} />
    </article>
  )
}
