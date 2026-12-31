import { useRef, useState } from 'react'
import { requestId, useFridgeSession, type FridgeSession } from './session'
import { Food } from './Food'
import { Icon, Sheet, scope, ZoneSelect } from './ui'
import type { Appearance, Intake, Purchase } from './types'

export interface PurchaseIntakeProps extends Appearance {
  purchases: readonly Purchase[]
  session: FridgeSession
  onIntake: Intake
  onHome?: () => void
}

export function PurchaseIntake(props: PurchaseIntakeProps) {
  const { session, onIntake, onHome, purchases } = props
  const { busy, stocked } = useFridgeSession(session)
  const en = props.locale === 'en'
  const [ids, choose] = useState<string[]>([])
  const [drafts, setDrafts] = useState<Purchase[]>([])
  const [retry, failed] = useState(false)
  const [count, added] = useState(0)
  const batch = useRef('')
  const available = purchases.filter((p) => !p.stocked && !stocked.has(p.purchaseId))
  const selected = available.filter((p) => ids.includes(p.purchaseId))
  function open(rows: Purchase[]) {
    batch.current = requestId()
    setDrafts(rows)
    failed(false)
    added(0)
  }
  function update(id: string, patch: Partial<Purchase>) {
    setDrafts((rows) => rows.map((p) => (p.purchaseId === id ? { ...p, ...patch } : p)))
  }
  async function save() {
    const request = batch.current
    const errors = await session.intake(request, drafts, onIntake)
    if (!errors || request !== batch.current) return
    const remaining = new Set(errors.map((p) => p.purchaseId))
    choose((old) => old.filter((id) => !drafts.some((p) => p.purchaseId === id) || remaining.has(id)))
    added((n) => n + drafts.length - errors.length)
    failed(errors.length > 0)
    setDrafts(errors)
  }
  const label = en ? 'Add to fridge' : '加入冰箱'
  return (
    <section className="fk fk-intake" {...scope(props)}>
      <div className="fk-intake-top">
        <button
          type="button"
          disabled={!available.length || busy}
          onClick={() =>
            choose(selected.length === available.length ? [] : available.map((p) => p.purchaseId))
          }
        >
          <span>
            {selected.length === available.length && available.length
              ? en
                ? 'Clear'
                : '取消全选'
              : en
                ? 'Select all'
                : '全选'}
          </span>
        </button>
        <button
          type="button"
          className="fk-primary"
          disabled={busy || !selected.length}
          onClick={() => open(selected)}
        >
          <span>
            {label} · {selected.length}
          </span>
        </button>
      </div>
      {purchases.map((p) => {
        const done = p.stocked || stocked.has(p.purchaseId)
        const picked = !done && ids.includes(p.purchaseId)
        return (
          <div key={p.purchaseId} className="fk-buy">
            <button
              type="button"
              disabled={done || busy}
              aria-pressed={picked}
              onClick={() =>
                choose(picked ? ids.filter((id) => id !== p.purchaseId) : [...ids, p.purchaseId])
              }
            >
              <span className="fk-pick">{(picked || done) && <Icon name="check" size={15} />}</span>
              <Food item={p} assetMode={props.assetMode} />
              <span>
                {p.name}
                <small>{p.quantity}</small>
              </span>
            </button>
            <button type="button" disabled={done || busy} onClick={() => open([p])}>
              <span>{done ? (en ? 'Stocked' : '已入库') : label}</span>
            </button>
          </div>
        )
      })}
      {!!count && (
        <div role="status" className="fk-result">
          {en ? count + ' stocked' : '已入库 ' + count + ' 项'}
          {onHome && (
            <button type="button" onClick={onHome}>
              <span>
                {en ? 'Back home' : '回首页'} <Icon name="next" size={15} />
              </span>
            </button>
          )}
        </div>
      )}
      {!!drafts.length && (
        <Sheet
          a={props}
          title={label + ' · ' + drafts.length}
          busy={busy}
          close={() => {
            batch.current = ''
            setDrafts([])
          }}
        >
          {retry && <p role="alert">{en ? 'Only failed items remain.' : '仅剩未成功的食材，请重试。'}</p>}
          <fieldset disabled={busy}>
            {drafts.map((p) => (
              <div key={p.purchaseId} className="fk-draft">
                <strong>
                  {p.name} · {p.quantity}
                </strong>
                <ZoneSelect zone={p.zone} en={en} change={(zone) => update(p.purchaseId, { zone })} />
                <label>
                  {en ? 'Use by' : '到期日'}
                  <input
                    type="date"
                    value={p.expiresAt ?? ''}
                    onChange={(e) => update(p.purchaseId, { expiresAt: e.target.value || undefined })}
                  />
                </label>
              </div>
            ))}
          </fieldset>
          <button type="button" className="fk-primary" disabled={busy} onClick={save}>
            <span>
              {busy
                ? en
                  ? 'Adding…'
                  : '入库中…'
                : retry
                  ? en
                    ? 'Retry failed'
                    : '重试失败项'
                  : en
                    ? 'Confirm'
                    : '确认入库'}
            </span>
          </button>
        </Sheet>
      )}
    </section>
  )
}
