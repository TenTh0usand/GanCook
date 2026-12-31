import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type {
  Appearance,
  FridgeAssetMode,
  Change,
  FridgeItem,
  FridgeThemeMode,
  FridgeViewMode,
  Mutate,
  Mutation,
} from './types'
import { expiryLabel, zones, zoneKeys } from './types'
import { requestId, useFridgeSession, type FridgeSession } from './session'
import { Food } from './Food'
import { Icon, Sheet, scope } from './ui'
import { ItemSheet } from './ItemSheet'

export interface FridgePageProps extends Appearance {
  items: readonly FridgeItem[]
  session: FridgeSession
  onMutate: Mutate
  mode: FridgeThemeMode
  onModeChange: (mode: FridgeThemeMode) => void
  view: FridgeViewMode
  onViewChange: (view: FridgeViewMode) => void
  onGuide?: () => void
  onAssetModeChange?: (mode: FridgeAssetMode) => void
}
type Flight = { item: FridgeItem; from: DOMRect; reverse: boolean }

function Fly({
  flight,
  root,
  a,
  done,
}: {
  flight: Flight
  root: RefObject<HTMLDivElement | null>
  a: Appearance
  done: () => void
}) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!
    const target = flight.reverse
      ? findTile(root.current, flight.item.id)?.querySelector('.fk-sticker')
      : root.current?.querySelector('.fk-ring')
    if (!target || a.reducedMotion) {
      done()
      return
    }
    const from = flight.from
    const to = target.getBoundingClientRect()
    const dx = to.x + to.width / 2 - from.x - from.width / 2
    const dy = to.y + to.height / 2 - from.y - from.height / 2
    const animation = el.animate(
      [
        { transform: 'scale(.85)' },
        { transform: 'translate(' + dx * 0.5 + 'px,' + (dy * 0.5 - 64) + 'px) scale(1.05)', offset: 0.44 },
        {
          transform: 'translate(' + dx + 'px,' + dy + 'px) scale(' + (flight.reverse ? 1 : 0.35) + ')',
          opacity: 0.25,
        },
      ],
      { duration: 480, easing: 'cubic-bezier(.32,.04,.23,1)' },
    )
    animation.onfinish = done
    return () => animation.cancel()
  }, [flight, root, a.reducedMotion, done])
  return createPortal(
    <span
      {...scope(a)}
      ref={ref}
      className="fk fk-flight"
      style={{
        left: flight.from.x + flight.from.width / 2 - 30,
        top: flight.from.y + flight.from.height / 2 - 30,
      }}
    >
      <Food item={flight.item} assetMode={a.assetMode} />
    </span>,
    document.body,
  )
}

function findTile(el: HTMLElement | null, id: string) {
  return Array.from(el?.querySelectorAll<HTMLElement>('[data-fk-id]') ?? []).find(
    (tile) => tile.dataset.fkId === id,
  )
}

function useShelfMotion(root: RefObject<HTMLDivElement | null>, reduce: boolean, layout: string) {
  const previous = useRef(new Map<string, { x: number; y: number }>())
  const oldLayout = useRef(layout)
  const running = useRef<Animation[]>([])
  useLayoutEffect(() => {
    const positions = new Map<string, { x: number; y: number }>()
    if (reduce || oldLayout.current !== layout) running.current.forEach((animation) => animation.cancel())
    running.current = running.current.filter((animation) => animation.playState === 'running')
    root.current?.querySelectorAll<HTMLElement>('[data-fk-id]').forEach((tile) => {
      const id = tile.dataset.fkId!
      const x = tile.offsetLeft
      const y = tile.offsetTop
      const last = previous.current.get(id)
      positions.set(id, { x, y })
      if (!reduce && last && oldLayout.current === layout && (last.x !== x || last.y !== y)) {
        const dx = last.x - x
        const dy = last.y - y
        running.current.push(
          tile.animate(
            [
              dy ? { opacity: 0.2 } : { transform: 'translateX(' + dx + 'px)' },
              { opacity: 1, transform: 'none' },
            ],
            { duration: 350, easing: 'cubic-bezier(.22,.82,.24,1)' },
          ),
        )
      }
    })
    previous.current = positions
    oldLayout.current = layout
  })
}

export function FridgePage(props: FridgePageProps) {
  const { items, session, mode, onModeChange, view, onViewChange, onMutate, reducedMotion, onGuide } = props
  const { pending, rejected, busy, undo } = useFridgeSession(session)
  const en = props.locale === 'en'
  const cold = mode === 'cold_storage'
  const list = view === 'list'
  const [search, setSearch] = useState('')
  const [soon, setSoon] = useState(false)
  const [focus, select] = useState('')
  const [sheet, show] = useState<{ item: FridgeItem; detail: boolean }>()
  const [flight, fly] = useState<Flight>()
  const [toast, announce] = useState('')
  const [limit, setLimit] = useState(40)
  const root = useRef<HTMLDivElement>(null)
  const dock = useRef<HTMLDivElement>(null)
  const lockedUntil = useRef(0)
  const stock = items.filter((i) => i.status === 'in_stock')
  if (pending?.change.type === 'undo' && !stock.some((i) => i.id === pending.item.id))
    stock.splice(undo?.position ?? 0, 0, pending.item)
  const removing = pending?.change.type === 'consume' || pending?.change.type === 'discard'
  const results = stock.filter(
    (i) =>
      !(removing && i.id === pending?.item.id) &&
      (!soon || i.expiryState === 'soon' || i.expiryState === 'expired') &&
      i.name.toLowerCase().includes(search.trim().toLowerCase()),
  )
  const grouped = zoneKeys.map((zone) => ({ zone, entries: results.filter((item) => item.zone === zone) }))
  const visible = grouped.flatMap((g) => g.entries.slice(0, limit))
  const current = visible.find((i) => i.id === focus) ?? visible[0]
  const expired = stock.filter((i) => i.expiryState === 'expired' || i.expiryState === 'soon').length
  const active = sheet && items.find((i) => i.id === sheet.item.id && i.status === 'in_stock')
  useShelfMotion(root, reducedMotion, [mode, view, search, soon].join('|'))
  const clearFlight = useRef(() => fly(undefined)).current
  const live = useRef(0)
  useLayoutEffect(
    () => () => {
      live.current++
    },
    [session],
  )
  useLayoutEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => announce(''), 2200)
    return () => clearTimeout(timer)
  }, [toast])
  useLayoutEffect(() => {
    if (reducedMotion || rejected) fly(undefined)
    if (sheet && !active) show(undefined)
  }, [reducedMotion, rejected, active, sheet])

  async function act(item: FridgeItem, change: Change, retry?: Mutation) {
    if (
      session.snapshot().busy ||
      (change.type === 'consume' && !retry && performance.now() < lockedUntil.current)
    )
      return
    const generation = ++live.current
    const consume = change.type === 'consume'
    const reverse = change.type === 'undo'
    const moving = reverse || consume
    const tile = findTile(root.current, item.id)
    const start = reverse ? root.current?.querySelector('.fk-undo') : tile?.querySelector('.fk-sticker')
    const position = consume ? stock.findIndex((i) => i.id === item.id) : 0
    if (moving) {
      lockedUntil.current = consume ? performance.now() + 530 : 0
      if (start && !reducedMotion) fly({ item, from: start.getBoundingClientRect(), reverse })
    }
    show(undefined)
    announce('')
    if (reverse) select(item.id)
    if (consume || change.type === 'discard') {
      const neighbors = visible.filter((i) => i.zone === item.zone)
      const index = neighbors.findIndex((i) => i.id === item.id)
      select(neighbors[index + 1]?.id ?? neighbors[index - 1]?.id ?? '')
    }
    const ok = await session.commit(retry ?? { item, change, requestId: requestId() }, onMutate, position)
    if (live.current !== generation) return
    if (!ok) {
      lockedUntil.current = 0
      if (!reverse) select(item.id)
      fly(undefined)
      return
    }
    announce(
      consume
        ? en
          ? 'Used +1'
          : '已消耗 +1'
        : reverse
          ? en
            ? 'Restored'
            : '已撤销'
          : change.type === 'discard'
            ? en
              ? 'Discarded'
              : '已丢弃'
            : en
              ? 'Saved'
              : '已更新',
    )
    if (!document.activeElement || document.activeElement === document.body)
      dock.current?.focus({ preventScroll: true })
  }

  function tile(item: FridgeItem) {
    const selected = current?.id === item.id
    const expiry = expiryLabel(item, en)
    return (
      <button
        type="button"
        key={item.id}
        className="fk-item"
        data-fk-id={item.id}
        aria-pressed={selected}
        aria-label={[item.name, item.quantity, expiry].join(' · ')}
        title={item.name + ' · ' + expiry}
        onClick={() => {
          if (selected) show({ item, detail: true })
          else select(item.id)
        }}
      >
        <span
          className="fk-sticker"
          style={{ visibility: flight?.reverse && flight.item.id === item.id ? 'hidden' : undefined }}
        >
          <Food item={item} assetMode={props.assetMode} />
        </span>
        <span className="fk-dot" data-expiry={item.expiryState} />
        {list && (
          <>
            <span className="fk-rowname">
              {item.name}
              <small>{item.quantity}</small>
            </span>
            <span className="fk-rowdate">{expiry}</span>
          </>
        )}
      </button>
    )
  }
  const undoItem =
    undo && !items.some((i) => i.id === undo.item.id && i.status === 'in_stock') ? undo : undefined
  const canRetry =
    rejected &&
    (rejected.change.type === 'undo'
      ? undoItem?.receipt === rejected.change.receipt
      : items.some(
          (i) =>
            i.id === rejected.item.id && i.status === 'in_stock' && i.updatedAt === rejected.item.updatedAt,
        ))
  return (
    <div className="fk fk-page" {...scope(props)} data-mode={mode} ref={root}>
      <div className="fk-controls">
        <div className="fk-switch">
          {(['fridge', 'cold_storage'] as const).map((m) => (
            <button type="button" key={m} aria-pressed={mode === m} onClick={() => onModeChange(m)}>
              <span>
                <Icon name={m} size={17} />
                {m === 'fridge' ? (en ? 'Fridge' : '冰箱') : en ? 'Cold store' : '冷库'}
              </span>
            </button>
          ))}
        </div>
        {props.onAssetModeChange && (
          <button
            type="button"
            className="fk-assets"
            aria-label={en ? 'Photos / HD stickers' : '实拍 / 高清贴图'}
            aria-pressed={props.assetMode === 'sticker_only'}
            onClick={() =>
              props.onAssetModeChange?.(props.assetMode === 'sticker_only' ? 'photo_first' : 'sticker_only')
            }
          >
            <span>
              {props.assetMode === 'sticker_only'
                ? en
                  ? 'HD stickers'
                  : '高清贴图'
                : en
                  ? 'Photos'
                  : '实拍'}
              <Icon name="move" size={15} />
            </span>
          </button>
        )}
        <label className="fk-search">
          <Icon name="search" size={17} />
          <input
            type="search"
            aria-label={en ? 'Find food' : '搜索食材'}
            placeholder={en ? 'Search' : '搜索食材'}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setLimit(40)
            }}
          />
        </label>
        <button
          type="button"
          className="fk-filter"
          aria-pressed={soon}
          aria-label={en ? 'Expiring or expired' : '临期和过期'}
          onClick={() => setSoon(!soon)}
        >
          <span>
            <Icon name="clock" size={17} />
            {en ? 'Due' : '临期'} {expired}
          </span>
        </button>
        <button
          type="button"
          aria-label={list ? (en ? 'Cabinet' : '柜体') : en ? 'List' : '清单'}
          onClick={() => onViewChange(list ? 'cabinet' : 'list')}
        >
          <Icon name={list ? 'fridge' : 'list'} />
        </button>
        {onGuide && (
          <button type="button" onClick={onGuide} aria-label={en ? 'Photo guide' : '拍照指南'}>
            <Icon name="camera" />
          </button>
        )}
      </div>
      {visible.length === 0 ? (
        <div className="fk-empty">
          <Icon name="fridge" size={56} />
          <h3>
            {stock.length
              ? en
                ? 'No matches'
                : '没有匹配的食材'
              : en
                ? 'Your fridge is empty'
                : '冰箱空空的'}
          </h3>
          {stock.length ? (
            <button
              type="button"
              className="fk-primary"
              onClick={() => {
                setSearch('')
                setSoon(false)
              }}
            >
              {en ? 'Show all' : '查看全部'}
            </button>
          ) : (
            <p>{en ? 'Add purchases from the prep list.' : '从备菜清单把买好的食材放进来吧。'}</p>
          )}
        </div>
      ) : (
        <div className={list ? 'fk-list' : 'fk-case'}>
          {!list && (
            <div className="fk-ceiling">
              <i />
              <strong>
                {cold
                  ? '−18.0°C · COLD STORAGE #01'
                  : en
                    ? '4°C Chilled  ·  −18°C Freezer'
                    : '4°C 冷藏　·　−18°C 冷冻'}
              </strong>
              <i />
            </div>
          )}
          <div className="fk-zones">
            {grouped.map(({ zone, entries }) =>
              !entries.length && (list || soon || search) ? null : (
                <section key={zone} className="fk-zone" data-zone={zone}>
                  {!list && <div className="fk-mist" aria-hidden />}
                  <h3>
                    {zones[zone][+en]} <span>{entries.length}</span>
                  </h3>
                  <div className="fk-rack">
                    {entries.slice(0, limit).map(tile)}
                    {!entries.length && <small>{en ? 'Empty' : '暂无食材'}</small>}
                  </div>
                  {entries.length > limit && (
                    <button type="button" className="fk-load" onClick={() => setLimit(limit + 40)}>
                      <span>
                        {en ? 'Show more' : '查看更多'} · {entries.length - limit}
                      </span>
                    </button>
                  )}
                </section>
              ),
            )}
          </div>
        </div>
      )}
      {flight && <Fly flight={flight} root={root} a={props} done={clearFlight} />}
      <div ref={dock} className="fk-dock" tabIndex={-1}>
        {rejected && (
          <div role="alert" className="fk-error">
            <span>
              {canRetry ? (en ? 'Could not save' : '操作失败，已恢复') : en ? 'Item changed' : '库存已有变化'}
            </span>
            {canRetry && (
              <button
                type="button"
                disabled={busy}
                onClick={() => act(rejected.item, rejected.change, rejected)}
              >
                {en ? 'Retry' : '重试'}
              </button>
            )}
            <button type="button" aria-label={en ? 'Dismiss' : '忽略'} onClick={session.dismissError}>
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
        <div role="status" className="fk-toast">
          {toast}
        </div>
        <div className="fk-bar">
          <button
            type="button"
            className="fk-ring"
            disabled={!current || busy}
            aria-label={en ? 'Consume one' : '消耗一项'}
            onClick={() => current && act(current, { type: 'consume' })}
          >
            <span>
              {toast.endsWith('+1') || pending?.change.type === 'consume' ? (
                <b>+1</b>
              ) : (
                <Icon name="check" size={24} />
              )}
            </span>
          </button>
          <button
            type="button"
            className="fk-focus"
            disabled={!current}
            onClick={() => current && show({ item: current, detail: true })}
          >
            {current && <Food item={current} assetMode={props.assetMode} />}
            {current ? (
              <span>
                <strong>{current.name}</strong>
                <small>
                  {expiryLabel(current, en)} · {current.quantity}
                </small>
              </span>
            ) : (
              <span>{en ? 'No selection' : '暂无选中食材'}</span>
            )}
            {current && <Icon name="up" size={15} />}
          </button>
          <button
            type="button"
            className="fk-undo"
            aria-label={en ? 'Undo' : '撤销'}
            disabled={!undoItem || busy}
            onClick={() => undoItem && act(undoItem.item, { type: 'undo', receipt: undoItem.receipt })}
          >
            <Icon name="undo" />
          </button>
          <button
            type="button"
            disabled={!current || busy}
            aria-label={en ? 'More' : '更多'}
            onClick={() => current && show({ item: current, detail: false })}
          >
            <Icon name="more" />
          </button>
        </div>
      </div>
      {sheet &&
        active &&
        (active.updatedAt === sheet.item.updatedAt ? (
          <ItemSheet
            a={props}
            initialDetail={sheet.detail}
            item={active}
            busy={busy}
            close={() => show(undefined)}
            submit={(change) => act(active, change)}
          />
        ) : (
          <Sheet a={props} title={en ? 'Item changed' : '食材已更新'} close={() => show(undefined)}>
            <p>{en ? 'Reopen to see the latest version.' : '请重新打开查看最新信息。'}</p>
          </Sheet>
        ))}
    </div>
  )
}
