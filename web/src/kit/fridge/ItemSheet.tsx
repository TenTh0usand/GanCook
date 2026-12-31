import { useState, type CSSProperties } from 'react'
import { Food } from './Food'
import { Icon, Sheet, ZoneSelect, type IconName } from './ui'
import { expiryLabel, type Appearance, type FridgeItem, type Change } from './types'

function Timeline({ item, en }: { item: FridgeItem; en: boolean }) {
  const total = item.expiresAt
    ? Math.round((Date.parse(item.expiresAt) - Date.parse(item.boughtAt)) / 86400000)
    : null
  const left = item.daysRemaining ?? null
  const elapsed = total !== null && left !== null ? total - left : null
  const values = [elapsed, left, total]
  const max = Math.max(1, ...values.map((n) => Math.abs(n ?? 0)))
  return (
    <div className="fk-time">
      {values.map((value, i) => (
        <div key={i}>
          <div
            className="fk-cylinder"
            style={{ '--fill': Math.min(100, (Math.max(0, value ?? 0) / max) * 100) + '%' } as CSSProperties}
          >
            <i />
            <strong>{value ?? '—'}</strong>
          </div>
          <small>
            {(en ? ['Stored', 'Left', 'Shelf life'] : ['已存放', '剩余', '总保质期'])[i]}
            {en ? ' (d)' : ' / 天'}
          </small>
        </div>
      ))}
    </div>
  )
}

type Step = 'detail' | 'menu' | 'freeze' | 'extend' | 'move' | 'edit' | 'discard'
export function ItemSheet({
  a,
  item,
  initialDetail,
  close,
  submit,
  busy,
}: {
  a: Appearance
  item: FridgeItem
  initialDetail: boolean
  close: () => void
  submit: (change: Change) => void
  busy: boolean
}) {
  const en = a.locale === 'en'
  const [step, setStep] = useState<Step>(initialDetail ? 'detail' : 'menu')
  const [zone, setZone] = useState(item.zone)
  const [name, setName] = useState(item.name)
  const [quantity, setQuantity] = useState(item.quantity)
  const [expiresAt, setExpiry] = useState(item.expiresAt ?? '')
  const [note, setNote] = useState(item.note ?? '')
  const labels: Record<Step, string> = {
    detail: en ? 'Food details' : '食材详情',
    menu: en ? 'Manage item' : '管理食材',
    freeze: en ? 'Freeze · +30 days' : '移入冷冻 · 延长 30 天',
    extend: en ? 'Extend · +3 days' : '延期 3 天',
    move: en ? 'Change zone' : '移区',
    edit: en ? 'Edit' : '编辑',
    discard: en ? 'Discard' : '丢弃',
  }
  const options: [Exclude<Step, 'menu' | 'detail'>, IconName][] = [
    ['freeze', 'cold_storage'],
    ['extend', 'clock'],
    ['move', 'move'],
    ['edit', 'edit'],
    ['discard', 'trash'],
  ]
  function confirm() {
    switch (step) {
      case 'freeze':
        return submit({ type: step, addDays: 30 })
      case 'extend':
        return submit({ type: step, addDays: 3 })
      case 'discard':
        return submit({ type: step })
      case 'move':
        return submit({ type: step, zone })
      case 'edit':
        return submit({
          type: step,
          name: name.trim(),
          quantity: quantity.trim(),
          note,
          expiresAt: expiresAt || null,
        })
    }
  }
  return (
    <Sheet a={a} title={labels[step]} close={close} busy={busy}>
      <div className="fk-subject" data-detail={step === 'detail'}>
        <Food item={item} large assetMode={a.assetMode} />
        <div>
          <strong>{item.name}</strong>
          <small>
            {item.quantity} · {expiryLabel(item, en)}
          </small>
        </div>
      </div>
      {step === 'detail' ? (
        <>
          <Timeline item={item} en={en} />
          <p>
            {en ? 'Purchased' : '购入'} {item.boughtAt}　{en ? 'Expires' : '到期'} {item.expiresAt ?? '—'}
          </p>
          {item.note && <p>{item.note}</p>}
          <button type="button" className="fk-primary" onClick={() => setStep('menu')}>
            <span>{labels.menu}</span>
          </button>
        </>
      ) : step === 'menu' ? (
        <div className="fk-options">
          {options.map(([key, icon]) => (
            <button
              type="button"
              key={key}
              className={key === 'discard' ? 'fk-danger' : ''}
              onClick={() => setStep(key)}
            >
              <span>
                <Icon name={icon} />
                {labels[key]}
              </span>
              <Icon name="next" size={15} />
            </button>
          ))}
        </div>
      ) : (
        <div className="fk-fields">
          {step === 'edit' && (
            <>
              <label>
                {en ? 'Name' : '食材名称'}
                <input value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <label>
                {en ? 'Quantity' : '数量'}
                <input value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </label>
              <label>
                {en ? 'Expiry date' : '到期日'}
                <input type="date" value={expiresAt} onChange={(e) => setExpiry(e.target.value)} />
              </label>
              <label>
                {en ? 'Note' : '备注'}
                <input value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
            </>
          )}
          {step === 'move' && <ZoneSelect en={en} zone={zone} change={setZone} />}
          {step === 'discard' && (
            <p>{en ? 'Discard this item? This cannot be undone.' : '确认丢弃这项食材？丢弃后无法撤销。'}</p>
          )}
          {(step === 'freeze' || step === 'extend') && (
            <p>
              {item.expiresAt
                ? (en ? 'Count from ' : '从原到期日算起 ') + item.expiresAt
                : en
                  ? 'Count from today'
                  : '从今天算起'}
              {en ? '. Confirm the new shelf life for this food.' : '，请确认该食材适合延长保质期。'}
            </p>
          )}
          <button
            type="button"
            className={'fk-primary ' + (step === 'discard' ? 'fk-red' : '')}
            disabled={
              busy ||
              (step === 'edit' && (!name.trim() || !quantity.trim())) ||
              (step === 'move' && zone === item.zone)
            }
            onClick={confirm}
          >
            <span>
              {step === 'discard' ? (en ? 'Confirm discard' : '确认丢弃') : en ? 'Confirm' : '确认'}
            </span>
          </button>
        </div>
      )}
    </Sheet>
  )
}
