import { useLayoutEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { useKitLocale, useKitMotion } from '../shared'
import './live.css'

export interface LivePhoto {
  id: string
  cover: string
  alt: string
  caption?: string
  video?: string
  fallbackMp4?: string
  status?: 'ready' | 'processing' | 'failed' | 'denied'
}

export type PlaybackState = 'idle' | 'loading' | 'playing' | 'error'

export interface LivePhotoCardProps {
  photo: LivePhoto
  muted: boolean
  onMutedChange: (muted: boolean) => void
  onOpen?: () => void
  openLabel?: string
  onPlaybackChange?: (state: PlaybackState, id: string) => void
  fit?: 'cover' | 'contain'
  onSwipe?: (step: -1 | 1) => void
}

type Trigger = 'hover' | 'hold' | 'click'
interface Playback {
  trigger: Trigger
  stop: (error?: boolean) => void
}
interface Gesture {
  id: number
  x: number
  y: number
  timer?: number
  moved: boolean
  held: boolean
}

// One owner across galleries, standalone cards and the top-layer viewer.
let owner: Playback | null = null

export function stopCurrentPlayback() {
  owner?.stop()
}

export function LivePhotoCard(props: LivePhotoCardProps) {
  const { id, cover, video, fallbackMp4, status } = props.photo
  return <Frame key={JSON.stringify([id, cover, video, fallbackMp4, status])} {...props} />
}

function Frame({ photo, muted, onMutedChange, onOpen, openLabel, onPlaybackChange, onSwipe, fit = 'cover' }: LivePhotoCardProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const box = useRef<HTMLDivElement>(null)
  const player = useRef<HTMLVideoElement>(null)
  const session = useRef<Playback | null>(null)
  const gesture = useRef<Gesture | null>(null)
  const suppressClick = useRef(false)
  const [broken, setBroken] = useState(false)
  const [state, setState] = useState<PlaybackState>('idle')
  const report = useRef(onPlaybackChange)
  const soundOff = useRef(muted)
  const denied = photo.status === 'denied'
  const playable = (!photo.status || photo.status === 'ready') && !!(photo.video || photo.fallbackMp4)
  const busy = state === 'loading' || state === 'playing'

  useLayoutEffect(() => {
    report.current = onPlaybackChange
    soundOff.current = muted
    if (player.current) player.current.muted = muted
  }, [muted, onPlaybackChange])

  function change(next: PlaybackState) {
    setState(next)
    report.current?.(next, photo.id)
  }

  function play(trigger: Trigger) {
    const video = player.current
    const source = photo.video || photo.fallbackMp4
    if (!video || !source || !playable || document.hidden) return
    if (trigger !== 'click' && (reduce || session.current)) return
    stopCurrentPlayback()
    const current: Playback = {
      trigger,
      stop(error = false) {
        if (session.current !== current) return
        session.current = null
        if (owner === current) owner = null
        video.onplaying = video.onended = video.onerror = video.onpause = null
        video.pause()
        video.removeAttribute('src')
        video.load()
        change(error ? 'error' : 'idle')
      },
    }
    session.current = owner = current
    change('loading')
    video.onplaying = () => {
      if (!video.paused && session.current === current) change('playing')
    }
    video.onended = () => current.stop()
    video.onpause = () => {
      if (video.paused) current.stop()
    }

    function attempt(url: string) {
      if (!video) return
      function failed() {
        if (session.current !== current || video?.getAttribute('src') !== url) return
        if (photo.fallbackMp4 && photo.fallbackMp4 !== url) attempt(photo.fallbackMp4)
        else current.stop(true)
      }
      video.onerror = failed
      video.muted = soundOff.current
      video.src = url
      void video.play().catch(failed)
    }
    attempt(source)
  }

  function toggle() {
    if (session.current) session.current.stop()
    else play('click')
  }

  function cancelGesture() {
    const current = gesture.current
    if (!current) return
    clearTimeout(current.timer)
    gesture.current = null
    suppressClick.current = true
    if (session.current?.trigger === 'hold') session.current.stop()
  }

  useLayoutEffect(() => {
    function reset() {
      cancelGesture()
      session.current?.stop()
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (!entries.at(-1)?.isIntersecting) reset()
    })
    if (box.current) observer?.observe(box.current)
    document.addEventListener('visibilitychange', reset)
    window.addEventListener('pagehide', reset)
    window.addEventListener('blur', reset)
    return () => {
      observer?.disconnect()
      document.removeEventListener('visibilitychange', reset)
      window.removeEventListener('pagehide', reset)
      window.removeEventListener('blur', reset)
      reset()
    }
  }, [])

  useLayoutEffect(() => {
    if (reduce) {
      cancelGesture()
      if (session.current?.trigger !== 'click') session.current?.stop()
    }
  }, [reduce])

  function begin(event: PointerEvent<HTMLElement>) {
    cancelGesture()
    if (!event.isPrimary) {
      suppressClick.current = true
      return
    }
    suppressClick.current = false
    if (event.pointerType === 'mouse' || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const current: Gesture = {
      id: event.pointerId, x: event.clientX, y: event.clientY, moved: false, held: false,
    }
    gesture.current = current
    if (playable) {
      current.timer = window.setTimeout(() => {
        current.held = true
        if (!reduce) play('hold')
      }, 320)
    }
  }

  function move(event: PointerEvent<HTMLElement>) {
    const current = gesture.current
    if (!current || current.id !== event.pointerId) return
    if (Math.hypot(event.clientX - current.x, event.clientY - current.y) > 10) {
      current.moved = true
      clearTimeout(current.timer)
      if (session.current?.trigger === 'hold') session.current.stop()
    }
  }

  function finish(event: PointerEvent<HTMLElement>) {
    const current = gesture.current
    if (!current || current.id !== event.pointerId) return
    move(event)
    cancelGesture()
    suppressClick.current = current.held || current.moved
    const dx = event.clientX - current.x
    const dy = event.clientY - current.y
    if (!current.held && Math.abs(dx) > Math.max(48, Math.abs(dy) * 1.5)) {
      onSwipe?.(dx > 0 ? -1 : 1)
    }
  }

  const gestures = {
    onPointerDown: begin, onPointerMove: move, onPointerUp: finish,
    onPointerCancel: cancelGesture, onLostPointerCapture: cancelGesture,
  }
  const playLabel = busy ? (en ? 'Stop' : '停止播放') : (en ? 'Play live photo' : '播放实况')
  const audioLabel = muted ? (en ? 'Unmute' : '开启声音') : (en ? 'Mute' : '静音')
  const notice = denied ? (en ? 'No access' : '无权查看')
    : broken || !photo.cover ? (en ? 'Image unavailable' : '图片加载失败')
    : photo.status === 'processing' ? (en ? 'Processing' : '实况处理中')
    : photo.status === 'failed' ? (en ? 'Still only' : '实况处理失败')
    : state === 'error' ? (en ? 'Playback failed · retry LIVE' : '播放失败 · 点 LIVE 重试')
    : null

  return (
    <div className="gc-live relative isolate overflow-hidden" ref={box} data-fit={fit}
      data-state={state} data-reduce={reduce}
      onPointerLeave={() => {
        if (session.current?.trigger === 'hover') session.current.stop()
      }}
    >
      {!denied && !broken && photo.cover &&
        <img className="gc-live-media" src={photo.cover} alt={photo.alt} draggable={false} onError={() => setBroken(true)} />}
      {playable &&
        <video ref={player} className="gc-live-media" playsInline preload="none" aria-hidden="true" disablePictureInPicture />}
      {onSwipe && (denied || (!onOpen && !playable)) &&
        <div className="gc-live-hit" data-swipe="true" {...gestures} />}
      {!denied && (onOpen || playable) &&
        <button type="button" className="gc-live-hit" data-swipe={!!onSwipe}
          aria-label={onOpen ? openLabel || (en ? 'Enlarge ' : '放大查看') + photo.alt : playLabel}
          {...gestures}
          onPointerEnter={event => {
            if (event.pointerType === 'mouse' && muted && !owner && !event.buttons) play('hover')
          }}
          onContextMenu={event => { if (gesture.current) event.preventDefault() }}
          onClick={event => {
            if (event.detail && suppressClick.current) {
              event.preventDefault()
              return
            }
            if (onOpen) {
              event.currentTarget.focus({ preventScroll: true })
              session.current?.stop()
              onOpen()
            } else if (playable) toggle()
          }}
        />}
      {playable && <>
        <button type="button" className="gc-live-badge" aria-label={playLabel} aria-pressed={busy} onClick={toggle}>
          <span>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <circle cx="12" cy="12" r="10" strokeDasharray="1.6 2.33" className="gc-live-ring" />
              <circle cx="12" cy="12" r="6.5" />
              {busy ? <rect x="9" y="9" width="6" height="6" rx="1" fill="currentColor" />
                : <circle cx="12" cy="12" r="2.6" fill="currentColor" />}
            </svg>
            LIVE
          </span>
        </button>
        <button type="button" className="gc-live-audio" aria-label={audioLabel} onClick={() => onMutedChange(!muted)}>
          <span>
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 9h4l5-4v14l-5-4H3z" />
              <path key={String(muted)} d={muted ? 'm16 10 5 5m0-5-5 5' : 'M16 9q3 3 0 6m3-9q6 6 0 12'} />
            </svg>
          </span>
        </button>
      </>}
      {notice && state !== 'playing' && <span className="gc-live-notice" role="status">{notice}</span>}
    </div>
  )
}
