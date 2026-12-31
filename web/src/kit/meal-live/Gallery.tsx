import { useRef, useState } from 'react'
import { m } from 'motion/react'
import { useKitLocale, useKitMotion } from '../shared'
import { LiveMark, Mark, Still } from './Marks'
import { hasMotion, identity, photoKey, samePhoto, voteCount, type MealShot, type PhotoKey } from './model'

interface OpenProps {
  onOpen: (photo: PhotoKey) => void
}

export interface MealPhotoGridProps extends OpenProps {
  photos: readonly MealShot[]
  cover: PhotoKey | null
}

export interface ReviewPhotosProps extends OpenProps {
  photos: readonly MealShot[]
}

export interface HeroLiveEntryProps extends OpenProps {
  photo: MealShot | null
}

export interface MealPhotoVotesProps {
  photos: readonly MealShot[]
  cover: PhotoKey | null
  voted: PhotoKey | null
  canVote: boolean
  onVote: (photo: PhotoKey) => Promise<void>
}

function Tiles({ photos, cover, review, onOpen }: MealPhotoGridProps & { review: boolean }) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  if (!photos.length) {
    return review ? null : <p className="gml-empty">{en ? 'No photos yet' : '还没有照片'}</p>
  }
  return <div className={review ? 'gml-reviews' : 'gml-grid'} data-reduce={reduce}>
    {photos.map(photo => {
      const denied = photo.status === 'denied'
      const top = !review && photo.votes > 0 && samePhoto(photo, cover)
      const label = [
        en ? 'View' : '查看', photo.alt, hasMotion(photo) && 'LIVE',
        top && (en ? 'Cover' : '封面'), !review && voteCount(en, photo.votes),
      ].filter(Boolean).join(' · ')
      return <button type="button" key={identity(photo)} className="gml-tile" disabled={denied}
        aria-label={denied ? (en ? 'No access' : '无权查看') : label} aria-haspopup="dialog"
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true })
          onOpen(photoKey(photo))
        }}>
        <Still src={denied ? undefined : photo.thumb || photo.cover} />
        {!denied && <>
          {top && <span className="gml-crown"><Mark name="crown" size={13} /></span>}
          {hasMotion(photo) && <LiveMark />}
          {!review && <span className="gml-count"><Mark name="heart" size={12} />{photo.votes}</span>}
        </>}
      </button>
    })}
  </div>
}

export function MealPhotoGrid(props: MealPhotoGridProps) {
  return <Tiles {...props} review={false} />
}

export function ReviewPhotos(props: ReviewPhotosProps) {
  return <Tiles {...props} cover={null} review />
}

/** Place in the hero's existing lower metadata row, beside the time. */
export function HeroLiveEntry({ photo, onOpen }: HeroLiveEntryProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  if (!photo || !hasMotion(photo)) return null
  return <button type="button" className="gml-entry" data-reduce={reduce}
    aria-label={(en ? 'View live photo · ' : '查看实况 · ') + photo.alt} aria-haspopup="dialog"
    onClick={event => {
      event.currentTarget.focus({ preventScroll: true })
      onOpen(photoKey(photo))
    }}><LiveMark /></button>
}

export function MealPhotoVotes({ photos, cover, voted, canVote, onVote }: MealPhotoVotesProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const lock = useRef(false)
  const [pending, setPending] = useState<PhotoKey | null>(null)
  const [failed, setFailed] = useState(false)
  if (photos.length < 2) return null
  const hasVotes = photos.some(photo => photo.votes > 0)

  async function vote(photo: MealShot) {
    if (lock.current || !canVote || photo.status === 'denied') return
    lock.current = true
    setPending(photoKey(photo))
    setFailed(false)
    try {
      await onVote(photoKey(photo))
    } catch {
      setFailed(true)
    } finally {
      lock.current = false
      setPending(null)
    }
  }

  return <div className="gml-votes" data-reduce={reduce}>
    <div className="gml-strip" aria-busy={!!pending}>
      {photos.map(photo => {
        const selected = samePhoto(photo, voted)
        const top = hasVotes && samePhoto(photo, cover)
        const denied = photo.status === 'denied'
        const action = selected ? (en ? 'Undo vote' : '取消投票') : (en ? 'Vote' : '投票')
        const label = [action, photo.alt, top && 'TOP', hasMotion(photo) && 'LIVE', voteCount(en, photo.votes)]
          .filter(Boolean).join(' · ')
        return <button type="button" key={identity(photo)} className="gml-vote"
          aria-pressed={!denied && selected} disabled={!canVote || denied} aria-disabled={!!pending || !canVote || denied}
          aria-label={denied ? (en ? 'No access' : '无权查看') : label} onClick={() => void vote(photo)}>
          <span className="gml-frame">
            <Still src={denied ? undefined : photo.thumb || photo.cover} />
            {!denied && <>
              {top && <span className="gml-crown"><Mark name="crown" size={14} />TOP</span>}
              <m.span key={String(selected)} className="gml-heart"
                initial={reduce ? false : { scale: .82 }} animate={{ scale: 1 }}
                transition={{ duration: reduce ? 0 : .18 }}>
                <Mark name="heart" size={16} filled={selected} />
              </m.span>
              {hasMotion(photo) && <LiveMark />}
            </>}
          </span>
          <span className="gml-score">
            {denied ? '—' : samePhoto(photo, pending) ? (en ? 'Saving…' : '提交中…') : voteCount(en, photo.votes)}
            {!denied && photo.voterStack}
          </span>
        </button>
      })}
    </div>
    {failed && <p role="alert" className="gml-error">{en ? 'Vote failed. Tap to try again.' : '投票失败，点选照片重试。'}</p>}
  </div>
}
