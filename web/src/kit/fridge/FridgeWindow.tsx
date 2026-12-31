import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { useFridgeSession, type FridgeSession } from './session'
import type { Appearance, FridgeItem, FridgeSummary } from './types'
import { Food } from './Food'
import { Icon, scope } from './ui'

export interface FridgeWindowProps extends Appearance {
  session: FridgeSession
  summary: FridgeSummary
  recent: readonly FridgeItem[]
  onOpen: () => void
  active?: boolean
}

function isAboveBottomDock(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect()
  if (rect.height <= 0 || rect.width <= 0) return false
  const dock = document.querySelector<HTMLElement>("nav[aria-label='Primary navigation']")
  const dockRect = dock?.getBoundingClientRect()
  const bottomNavTop =
    dockRect && dockRect.height > 0 && dockRect.width > 0 ? dockRect.top : window.innerHeight
  // Include 20px below card for the protruding `.fk-arrived` action pill.
  return rect.top >= 0 && rect.bottom + 20 <= bottomNavTop - 8
}

/** Only an active Home claims arrivals once visible above the bottom dock. */
export function FridgeWindow(props: FridgeWindowProps) {
  const { session, summary, recent, onOpen, reducedMotion, active = true } = props
  const { arrivals } = useFridgeSession(session)
  const en = props.locale === 'en'
  const [run, setRun] = useState<readonly FridgeItem[]>([])
  const [done, setDone] = useState(0)
  const [notice, notify] = useState(0)
  const flight = run.length > 0
  const rootRef = useRef<HTMLDivElement>(null)
  const start = useRef(0)
  useLayoutEffect(() => {
    if (!active) {
      setRun([])
      notify(0)
      return
    }
    if (!arrivals.length || run.length) return

    // Reduced motion: claim immediately, show final authoritative counts & link without scrolling or flying.
    if (reducedMotion) {
      const items = session.takeArrivals()
      if (!items.length) return
      setRun([])
      setDone(items.length)
      notify(items.length)
      return
    }

    const claimAndPlay = () => {
      const items = session.takeArrivals()
      if (!items.length) return
      start.current = performance.now()
      setRun(items)
      setDone(0)
      notify(items.length)
    }

    const el = rootRef.current
    if (!el || isAboveBottomDock(el)) {
      claimAndPlay()
      return
    }

    // Bring into view cleanly before claiming so the drop animation is never hidden behind the bottom dock.
    el.scrollIntoView({ block: 'start', behavior: 'auto' })
    const raf = requestAnimationFrame(() => {
      if (rootRef.current && isAboveBottomDock(rootRef.current)) {
        claimAndPlay()
      } else {
        claimAndPlay()
      }
    })
    return () => cancelAnimationFrame(raf)
  }, [session, active, arrivals, run, reducedMotion])
  useLayoutEffect(() => {
    if (!run.length || !active) return
    const end = 1100 + 210 * (Math.min(4, run.length) - 1)
    let frame = 0
    function update() {
      const elapsed = performance.now() - start.current
      if (reducedMotion || elapsed >= end) {
        setRun([])
        return
      }
      setDone(Math.floor((Math.max(0, elapsed - 450) / (end - 450)) * run.length))
      frame = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(frame)
  }, [run, reducedMotion, active])
  useLayoutEffect(() => {
    if (!notice || flight) return
    const timer = setTimeout(() => notify(0), 3500)
    return () => clearTimeout(timer)
  }, [notice, flight])

  const previews = run.slice(-4).reverse()
  const show = [
    ...previews,
    ...recent.filter((i) => i.status === 'in_stock' && !previews.some((p) => p.id === i.id)),
  ].slice(0, 4)
  const count = flight ? Math.max(0, summary.totalInStock - run.length + done) : summary.totalInStock
  const label = en ? 'Family fridge' : '家庭冰箱'
  const totals =
    (en ? 'In stock ' : '在库 ') +
    summary.totalInStock +
    ' · ' +
    (en ? 'Due soon ' : '临期 ') +
    summary.expiringSoonCount
  return (
    <div ref={rootRef} className="fk fk-home" {...scope(props)}>
      <button
        type="button"
        className="fk-window"
        data-playing={flight}
        onClick={onOpen}
        aria-label={label + ' · ' + totals}
      >
        <span className="fk-window-title">
          <Icon name="fridge" />
          {label}
          <Icon name="next" size={17} />
        </span>
        <span className="fk-totals">
          <b key={count} data-increment={flight}>
            {count}
          </b>
          {en ? 'in stock' : '在库'}
          <b>{summary.expiringSoonCount}</b>
          {en ? 'due soon' : '临期'}
        </span>
        <span className="fk-mini">
          <span className="fk-mist" />
          <span className="fk-mini-rack">
            {show.map((item, index) => (
              <span
                className="fk-mini-item"
                key={item.id}
                data-drop={index < previews.length}
                style={{ '--wait': index * 210 + 240 + 'ms' } as CSSProperties}
              >
                <Food item={item} assetMode={props.assetMode} />
                <span className="fk-dot" data-expiry={item.expiryState} />
              </span>
            ))}
          </span>
          {flight && <span className="fk-door" />}
        </span>
        {!!notice && (
          <span className="fk-arrived">
            {en ? notice + ' added · View fridge' : '新入库 ' + notice + ' 项 · 查看冰箱'}{' '}
            <Icon name="next" size={14} />
          </span>
        )}
      </button>
      <span role="status" className="fk-sr">
        {notice ? (en ? notice + ' added. ' : '新入库 ' + notice + ' 项。') + totals : ''}
      </span>
    </div>
  )
}
