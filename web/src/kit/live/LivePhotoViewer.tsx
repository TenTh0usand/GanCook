import { useLayoutEffect, useRef } from 'react'
import { m } from 'motion/react'
import { useKitLocale, useKitMotion } from '../shared'
import { LivePhotoCard, stopCurrentPlayback } from './LivePhotoCard'
import type { LivePhotoCardProps, LivePhoto } from './LivePhotoCard'

export interface LivePhotoViewerProps extends Pick<LivePhotoCardProps, 'muted' | 'onMutedChange' | 'onPlaybackChange'> {
  photos: readonly LivePhoto[]
  activeId: string | null
  onChange: (id: string | null) => void
}

export function LivePhotoViewer({ photos, activeId, onChange, ...playback }: LivePhotoViewerProps) {
  const index = photos.findIndex(item => item.id === activeId)
  const current = photos[index]
  const dialog = useRef<HTMLDialogElement>(null)
  const backdrop = useRef(false)
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const open = !!current

  useLayoutEffect(() => {
    const element = dialog.current
    if (!open || !element) return
    const previous = document.activeElement
    stopCurrentPlayback()
    element.showModal()
    return () => {
      element.close()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [open])

  if (!current) return null
  const step = (offset: -1 | 1) => onChange(photos[(index + offset + photos.length) % photos.length].id)
  const many = photos.length > 1
  const caption = current.status === 'denied' ? '' : current.caption || current.alt

  return (
    <dialog ref={dialog} className="gc-live-viewer" aria-label={en ? 'Photo viewer' : '照片浏览'}
      data-reduce={reduce}
      onCancel={event => { event.preventDefault(); onChange(null) }}
      onKeyDown={event => {
        event.stopPropagation()
        if (!many || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
        event.preventDefault()
        step(event.key === 'ArrowLeft' ? -1 : 1)
      }}
      onPointerDown={event => { backdrop.current = event.target === event.currentTarget }}
      onPointerCancel={() => { backdrop.current = false }}
      onClick={event => {
        event.stopPropagation()
        if (backdrop.current && event.target === event.currentTarget) {
          event.preventDefault()
          onChange(null)
        }
      }}
    >
      <div className="gc-live-bar flex items-center justify-between">
        <span aria-live="polite">{index + 1} / {photos.length}</span>
        <button type="button" aria-label={en ? 'Close' : '关闭'} onClick={() => onChange(null)}>
          <span><Icon path="M6 6l12 12M6 18 18 6" /></span>
        </button>
      </div>
      <m.div className="gc-live-stage" key={current.id}
        initial={reduce ? false : { opacity: 0.4 }} animate={{ opacity: 1 }}
        transition={{ duration: reduce ? 0 : 0.18 }}>
        <LivePhotoCard {...playback} photo={current} onSwipe={many ? step : undefined} fit="contain" />
      </m.div>
      <div className="gc-live-controls flex items-center justify-between gap-3">
        {many && <button type="button" aria-label={en ? 'Previous' : '上一张'} onClick={() => step(-1)}>
          <span><Icon path="m15 5-7 7 7 7" /></span>
        </button>}
        <p aria-live="polite">{caption}</p>
        {many && <button type="button" aria-label={en ? 'Next' : '下一张'} onClick={() => step(1)}>
          <span><Icon path="m9 5 7 7-7 7" /></span>
        </button>}
      </div>
    </dialog>
  )
}

function Icon({ path }: { path: string }) {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" aria-hidden="true"><path d={path} /></svg>
}
