import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import type { Appearance, FridgeZone } from './types'
import { zoneKeys, zones } from './types'

const paths = {
  fridge: 'M5 10h14M8 6v1m0 6v3M7 21v1m10-1v1 M7 2h10q2 0 2 2v15q0 2-2 2H7q-2 0-2-2V4q0-2 2-2Z',
  cold_storage:
    'M12 2v20M3.34 7l17.32 10m0-10L3.34 17M9 4l3 3 3-3m-6 16 3-3 3 3M4 10.5 7.5 9.4 7 5.5M17 18.5l-.5-3.9 3.5-1.1M4 13.5l3.5 1.1-.5 3.9M17 5.5l-.5 3.9 3.5 1.1',
  search: 'M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0',
  clock: 'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  list: 'M9 5h12M9 12h12M9 19h12M3 5h1m-1 7h1m-1 7h1',
  more: 'M5 12a.7.7 0 1 0 0 .1M12 12a.7.7 0 1 0 0 .1M19 12a.7.7 0 1 0 0 .1',
  undo: 'M9 5 3 11l6 6M4 11h10q7 0 7 8',
  check: 'M4 12l5 5 11-11',
  close: 'M5 5l14 14M5 19 19 5',
  next: 'M9 5l7 7-7 7',
  up: 'M6 15l6-6 6 6',
  move: 'M4 6h16l-3-3M20 18H4l3 3M4 6l3 3m13 9-3-3',
  edit: 'M3 21l5-1L21 7l-4-4L4 16Z M14 6l4 4',
  trash: 'M3 6h18M9 3h6M6 6l1 15h10l1-15M10 10v7m4-7v7',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14',
  camera: 'M4 7h3l2-3h6l2 3h3q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V9q0-2 2-2M16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
  phone: 'M8 2h8q2 0 2 2v16q0 2-2 2H8q-2 0-2-2V4q0-2 2-2M11 19h2',
  file: 'M14 2H5v20h14V7ZM14 2v6h5M9 13h6m-6 4h5',
  send: 'M2 10 22 3l-4 18-7-6-4 3v-5ZM7 13l10-6-6 8',
  home: 'M3 10 12 3l9 7v10H3ZM10 20v-6h4v6',
  meals: 'M4 5h16v15H4ZM8 3v4m8-4v4M4 10h16m-9 5h2',
  prep: 'M3 10h18l-2 10H5ZM7 10l3-7m7 7-3-7M10 14v2m4-2v2',
  stats: 'M4 21v-8h3v8ZM11 21V4h3v17ZM18 21V9h3v12Z',
  me: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 0 1 16 0',
  moon: 'M20 15A9 9 0 0 1 9 3a9.3 9.3 0 1 0 11 12Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  settings: 'M3 6h4m4 0h10M3 18h10m4 0h4M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
}
export type IconName = keyof typeof paths
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
    >
      <path d={paths[name]} />
    </svg>
  )
}
export function scope(a: Appearance) {
  return {
    'data-fk-theme': a.theme,
    'data-fk-reduce': a.reducedMotion,
    lang: a.locale === 'en' ? 'en' : 'zh-CN',
  }
}
export function Sheet({
  a,
  title,
  children,
  close,
  busy = false,
}: {
  a: Appearance
  title: string
  children: ReactNode
  close: () => void
  busy?: boolean
}) {
  const id = useId()
  const ref = useRef<HTMLDialogElement>(null)
  const backdrop = useRef(false)
  const lastTap = useRef<{ x: number; y: number; at: number } | null>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const trigger = document.activeElement
    el.showModal()
    return () => {
      el.close()
      const tap = lastTap.current
      // A second physical tap can otherwise hit a control under a dismissed native dialog.
      if (tap && performance.now() - tap.at < 100) {
        const guard = (event: MouseEvent) => {
          if (event.target instanceof Element && event.target.closest('dialog')) return
          if (event.detail === 0 || Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 12) return
          event.preventDefault()
          event.stopImmediatePropagation()
        }
        const controller = new AbortController()
        const options = { capture: true, signal: controller.signal }
        document.addEventListener('mousedown', guard, options)
        document.addEventListener('click', guard, options)
        setTimeout(() => controller.abort(), 290)
      }
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      {...scope(a)}
      className="fk fk-sheet"
      aria-labelledby={id}
      aria-busy={busy}
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
      onPointerDown={(e) => {
        backdrop.current = e.target === e.currentTarget
      }}
      onClickCapture={(e) => {
        if (e.detail) lastTap.current = { x: e.clientX, y: e.clientY, at: performance.now() }
      }}
      onClick={(e) => {
        e.stopPropagation()
        if (backdrop.current && e.target === e.currentTarget && !busy) close()
        backdrop.current = false
      }}
    >
      <div className="fk-pane">
        <header>
          <h2 id={id}>{title}</h2>
          <button
            type="button"
            disabled={busy}
            aria-label={a.locale === 'en' ? 'Close' : '关闭'}
            onClick={close}
          >
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

export function ZoneSelect({
  zone,
  en,
  change,
}: {
  zone: FridgeZone
  en: boolean
  change: (value: FridgeZone) => void
}) {
  return (
    <select
      aria-label={en ? 'Zone' : '分区'}
      value={zone}
      onChange={(e) => change(e.target.value as FridgeZone)}
    >
      {zoneKeys.map((z) => (
        <option key={z} value={z}>
          {zones[z][+en]}
        </option>
      ))}
    </select>
  )
}
