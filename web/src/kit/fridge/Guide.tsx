import type { Appearance } from './types'
import { Icon, scope, Sheet } from './ui'

const steps = [
  [
    'file',
    '安卓网页 / PWA',
    'Android web / PWA',
    '从「文件」选择未压缩的实况原图，系统会自动识别。避免从相册选取压缩版本。',
    'Choose the uncompressed original Motion Photo from Files for automatic detection. Avoid compressed gallery copies.',
  ],
  [
    'phone',
    'iPhone 网页 / PWA',
    'iPhone web / PWA',
    '选择「iPhone 配对实况」，同时选取 JPG / PNG 和对应 MOV / MP4。HEIC 请先转换为 JPG 或 PNG。',
    'Use “iPhone paired Live Photo” and choose a JPG / PNG plus its matching MOV / MP4. Convert HEIC to JPG or PNG first.',
  ],
  [
    'send',
    'Telegram · 饭局实况',
    'Telegram · Meal moments',
    '给「菜谱管理」用文件方式发送未压缩的实况原图，实况会自动挂进饭局。',
    'Send the original, uncompressed Motion Photo as a file to “菜谱管理”. It attaches to your meal automatically.',
  ],
  [
    'camera',
    'Telegram · 买菜合照',
    'Telegram · Grocery photos',
    '给「菜谱管理」发一张买菜合照，系统会自动识别、切分出独立食材图，整齐放进冰箱。',
    'Send a group photo of groceries to “菜谱管理”. Items are automatically identified, cropped separately and placed on shelves.',
  ],
] as const

export function FridgeGuideCard(props: Appearance & { onOpen: () => void }) {
  const en = props.locale === 'en'
  return (
    <div className="fk" {...scope(props)}>
      <button type="button" className="fk-guide-card" onClick={props.onOpen}>
        <Icon name="book" size={24} />
        <span>
          {en ? 'Live photos & groceries' : '实况照片与食材入柜'}
          <small>{en ? 'Upload guide' : '上传指南'}</small>
        </span>
        <Icon name="next" size={16} />
      </button>
    </div>
  )
}

export function FridgeGuideDrawer(props: Appearance & { open: boolean; onClose: () => void }) {
  if (!props.open) return null
  const en = props.locale === 'en'
  return (
    <Sheet a={props} title={en ? 'Upload guide' : '上传指南'} close={props.onClose}>
      <div className="fk-guide">
        {steps.map(([icon, zh, title, body, english]) => (
          <section key={icon}>
            <Icon name={icon} size={22} />
            <div>
              <strong>{en ? title : zh}</strong>
              <p>{en ? english : body}</p>
            </div>
          </section>
        ))}
      </div>
      <small>
        {en
          ? 'Requires GanCook upload, recognition and bot services.'
          : '以上功能依赖 GanCook 的上传、识别与机器人服务。'}
      </small>
    </Sheet>
  )
}
