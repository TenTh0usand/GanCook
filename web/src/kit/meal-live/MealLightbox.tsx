import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { m } from 'motion/react'
import { LivePhotoCard, type LivePhotoCardProps, type PlaybackState } from '../live'
import { stopCurrentPlayback } from '../live/LivePhotoCard'
import { useKitLocale, useKitMotion } from '../shared'
import { Mark } from './Marks'
import { hasMotion, identity, photoKey, samePhoto, voteCount, type MealShot, type PhotoKey } from './model'

export interface MealLightboxProps extends Pick<LivePhotoCardProps, 'muted' | 'onMutedChange'> {
  photos: readonly MealShot[]
  active: PhotoKey | null
  onChange: (photo: PhotoKey | null) => void
  onDelete?: (photo: PhotoKey) => Promise<void>
  onPlaybackChange?: (state: PlaybackState, photo: PhotoKey) => void
  returnFocus?: RefObject<HTMLElement | null>
}

function Author({ photo }: { photo: MealShot }) {
  const [broken, setBroken] = useState<string>()
  return <div className="gml-author">
    {photo.avatar && photo.avatar !== broken
      ? <img src={photo.avatar} alt="" onError={() => setBroken(photo.avatar)} />
      : <span aria-hidden="true">{Array.from(photo.author)[0] || '?'}</span>}
    <div><strong>{photo.author}</strong><small>{photo.time}</small></div>
  </div>
}

export function MealLightbox({
  photos, active, onChange, onDelete, returnFocus, onPlaybackChange, ...playback
}: MealLightboxProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const dialog = useRef<HTMLDialogElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const trash = useRef<HTMLButtonElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const mouseMoved = useRef(false)
  const backdrop = useRef(false)
  const locked = useRef(false)
  const deleting = useRef<string | null>(null)
  const confirmed = useRef<string | null>(null)
  const cancelGuardUntil = useRef(0)
  const cancelShieldTimer = useRef<number | null>(null)
  const [pending, setPending] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [cancelShield, setCancelShield] = useState(false)
  const [failed, setFailed] = useState(false)
  const [zoom, setZoom] = useState(false)
  const [gesture, setGesture] = useState(0)
  const [closing, setClosing] = useState(false)

  const group = photos.filter(photo => photo.scope === active?.scope && photo.status !== 'denied')
  const index = group.findIndex(photo => samePhoto(photo, active))
  const current = group[index]
  const visible = !!current
  const key = current && identity(current)
  const live = current && hasMotion(current)
  const removable = !!current?.canDelete && !!onDelete
  const many = group.length > 1

  // The caller owns the selection. Retain only the empty top layer during dismissal.
  useLayoutEffect(() => {
    const node = dialog.current
    if (!node) return
    if (visible) {
      if (!node.open) {
        opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        stopCurrentPlayback()
        node.showModal()
        closeButton.current?.focus({ preventScroll: true })
      }
      setClosing(false)
      return
    }
    if (!node.open) return
    setClosing(true)
    const timer = window.setTimeout(() => {
      node.close()
      setClosing(false)
      const target = opener.current?.isConnected ? opener.current : returnFocus?.current
      target?.focus({ preventScroll: true })
      opener.current = null
    }, reduce ? 90 : 170)
    return () => window.clearTimeout(timer)
  }, [visible, reduce, returnFocus])

  useLayoutEffect(() => {
    const node = dialog.current
    return () => {
      if (cancelShieldTimer.current !== null) window.clearTimeout(cancelShieldTimer.current)
      if (node?.open) node.close()
      if (opener.current?.isConnected) opener.current.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    if (active && !visible && !pending) onChange(null)
  }, [active, visible, pending, onChange])

  useLayoutEffect(() => {
    if (deleting.current !== key) deleting.current = null
    mouseMoved.current = false
    setZoom(false)
    setFailed(false)
    setConfirm(false)
    confirmed.current = null
    if (visible && (cancel.current || !dialog.current?.contains(document.activeElement))) {
      closeButton.current?.focus({ preventScroll: true })
    }
  }, [key, current?.cover, live, removable, visible])

  useLayoutEffect(() => {
    if (confirm) cancel.current?.focus({ preventScroll: true })
    if (zoom && viewport.current) {
      const node = viewport.current
      node.scrollTo((node.scrollWidth - node.clientWidth) / 2, (node.scrollHeight - node.clientHeight) / 2)
    }
  }, [confirm, zoom])

  function clearConfirmation(guardPager = false) {
    confirmed.current = null
    setConfirm(false)
    if (guardPager) {
      cancelGuardUntil.current = performance.now() + 450
      setCancelShield(true)
      if (cancelShieldTimer.current !== null) window.clearTimeout(cancelShieldTimer.current)
      cancelShieldTimer.current = window.setTimeout(() => {
        cancelShieldTimer.current = null
        setCancelShield(false)
      }, 450)
    }
    trash.current?.focus({ preventScroll: true })
  }

  function dismiss() {
    if (locked.current || !current || closing) return
    if (confirm) return clearConfirmation(true)
    stopCurrentPlayback()
    onChange(null)
  }

  function step(offset: -1 | 1, fromKeyboard = false) {
    if (!many || locked.current || closing) return
    if (!fromKeyboard && performance.now() < cancelGuardUntil.current) return
    confirmed.current = null
    stopCurrentPlayback()
    onChange(photoKey(group[(index + offset + group.length) % group.length]))
  }

  async function remove() {
    const target = current
    const targetKey = target && identity(target)
    if (!target || !targetKey || !removable || !onDelete || locked.current || confirmed.current !== targetKey || closing) return
    locked.current = true
    deleting.current = targetKey
    clearConfirmation(false)
    setPending(true)
    setFailed(false)
    stopCurrentPlayback()
    try {
      await onDelete(photoKey(target))
      if (deleting.current === targetKey) onChange(null)
    } catch {
      if (deleting.current === targetKey) {
        setFailed(true)
        trash.current?.focus({ preventScroll: true })
      }
    } finally {
      deleting.current = null
      locked.current = false
      setPending(false)
    }
  }

  const hint = live
    ? reduce ? (en ? 'Press LIVE to play' : '点 LIVE 播放')
      : (en ? 'Hold the photo or press LIVE' : '长按照片或点 LIVE 播放')
    : zoom ? (en ? 'Tap to fit' : '轻点还原') : (en ? 'Tap to zoom' : '轻点放大')

  return <dialog ref={dialog} className="gc-lightbox gml-box" data-reduce={reduce}
    data-closing={closing || undefined} data-active-photo-id={current?.id}
    aria-label={en ? 'Meal photos' : '饭局照片'}
    onCancel={event => { event.preventDefault(); dismiss() }}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!event.repeat) dismiss()
      }
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        step(event.key === 'ArrowLeft' ? -1 : 1, true)
      }
    }}
    onPointerMoveCapture={event => {
      if (event.pointerType === 'mouse' && (event.movementX || event.movementY)) mouseMoved.current = true
    }}
    onPointerDownCapture={event => {
      backdrop.current = event.target === event.currentTarget
      // A second finger can land on a control outside the core's captured hit area.
      if (!event.isPrimary) {
        setGesture(value => value + 1)
        event.preventDefault()
      }
    }}
    onPointerCancel={() => { backdrop.current = false }}
    onClick={event => {
      event.stopPropagation()
      if (backdrop.current && event.target === event.currentTarget) {
        event.preventDefault()
        dismiss()
      }
      backdrop.current = false
    }}>
    {current && <>
      <header className="gml-bar">
        <span aria-live="polite">{index + 1} / {group.length}</span>
        <button type="button" ref={closeButton} onClick={dismiss} aria-disabled={pending}
          aria-label={en ? 'Close' : '关闭'}><Mark name="close" size={22} /></button>
      </header>

      <m.div className="gml-stage" key={key} ref={viewport} data-zoom={zoom}
        initial={reduce ? false : { opacity: .35 }} animate={{ opacity: 1 }}
        transition={{ duration: reduce ? 0 : .2 }}
        onPointerEnter={event => {
          // Rendering a slide underneath a stationary mouse is not a hover gesture.
          if (event.pointerType === 'mouse' && !mouseMoved.current) event.stopPropagation()
        }}>
        <div inert={pending || confirm}>
          <LivePhotoCard key={gesture} {...playback} fit="contain" photo={current}
            onPlaybackChange={state => onPlaybackChange?.(state, photoKey(current))}
            onOpen={live ? undefined : () => setZoom(value => !value)}
            openLabel={live ? undefined : hint + ' · ' + current.alt}
            onSwipe={many && !zoom ? step : undefined} />
        </div>
      </m.div>

      <footer className="gml-foot">
        <div className="gml-byline">
          <Author photo={current} />
          <span className="gml-tally"><Mark name="heart" size={15} />{voteCount(en, current.votes)}</span>
          {removable && <button type="button" ref={trash} aria-label={en ? 'Delete photo' : '删除照片'}
            aria-expanded={confirm} aria-disabled={pending} onClick={() => {
              if (locked.current) return
              if (confirm) return clearConfirmation(true)
              stopCurrentPlayback()
              setGesture(value => value + 1)
              confirmed.current = key
              setFailed(false)
              setConfirm(true)
            }}><Mark name="trash" /></button>}
        </div>
        {failed && <p role="alert">{en ? 'Could not delete. Try again.' : '删除失败，请重试。'}</p>}
        {confirm ? <div className="gml-confirm">
          <span>{en ? 'Delete this photo?' : '删除这张照片？'}</span>
          <button type="button" ref={cancel} onClick={() => clearConfirmation(true)}>{en ? 'Cancel' : '取消'}</button>
          <button type="button" className="gml-solid" onClick={() => void remove()}>{en ? 'Delete' : '确认删除'}</button>
        </div> : pending ? <p role="status">{en ? 'Deleting…' : '正在删除…'}</p>
          : <div className="gml-pager" inert={cancelShield || closing || undefined}>
              {many && <button type="button" aria-label={en ? 'Previous photo' : '上一张'} onClick={() => step(-1)}>
                <Mark name="prev" />
              </button>}
              <div aria-live="polite"><strong>{current.caption || current.alt}</strong><small>{hint}</small></div>
              {many && <button type="button" aria-label={en ? 'Next photo' : '下一张'} onClick={() => step(1)}>
                <Mark name="next" />
              </button>}
            </div>}
      </footer>
    </>}
  </dialog>
}
