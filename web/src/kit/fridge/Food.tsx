import { createContext, useContext, useId, useState, type CSSProperties } from 'react'
import { resolveSticker, stickerColors } from './stickers'
import type { FridgeAssetMode } from './types'
import type { FridgeItem } from './types'

export type ImageShape = 'cutout' | 'rectangle'
export const FridgeImageContext = createContext<((path: string) => ImageShape | undefined) | undefined>(
  undefined,
)

function imageShape(image: HTMLImageElement): ImageShape {
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 32
    const ctx = canvas.getContext('2d')
    if (!ctx) return 'cutout'
    ctx.drawImage(image, 0, 0, 32, 32)
    const pixels = ctx.getImageData(0, 0, 32, 32).data
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i] < 232) return 'cutout'
    }
    return 'rectangle'
  } catch {
    return /\.jpe?g(?:$|[?#])/i.test(image.src) ? 'rectangle' : 'cutout'
  }
}

function Photo({ path, onError }: { path: string; onError: () => void }) {
  const id = useId()
  const classify = useContext(FridgeImageContext)
  const [info, set] = useState<{ kind: ImageShape; ratio: number }>()
  const shape = info?.kind
  const style = {
    '--ratio': info?.ratio,
    filter: shape === 'cutout' ? 'url(#' + id + ')' : undefined,
  } as CSSProperties
  return (
    <span className="fk-photo" data-shape={shape}>
      <img
        src={path}
        alt=""
        draggable={false}
        style={style}
        onError={onError}
        onLoad={(event) => {
          const el = event.currentTarget
          set({ kind: classify?.(path) ?? imageShape(el), ratio: el.naturalWidth / el.naturalHeight })
        }}
      />
      {shape === 'cutout' && (
        <svg width="0" height="0" className="fk-defs" aria-hidden>
          <defs>
            <filter id={id} x="-45%" y="-45%" width="190%" height="190%" colorInterpolationFilters="sRGB">
              <feMorphology in="SourceAlpha" operator="dilate" radius="2" />
              <feGaussianBlur stdDeviation=".65" />
              <feComponentTransfer result="silhouette">
                <feFuncA type="linear" slope="2.2" intercept="-.5" />
              </feComponentTransfer>
              <feFlood floodColor="white" />
              <feComposite in2="silhouette" operator="in" result="edge" />
              <feMerge>
                <feMergeNode in="edge" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>
        </svg>
      )}
    </span>
  )
}

type Ingredient = Pick<FridgeItem, 'category' | 'name' | 'imagePath' | 'thumbPath' | 'stickerKey'>
function Drawing({ item }: { item: Ingredient }) {
  const kind = resolveSticker(item)
  const id = useId()
  const [light, dark] = stickerColors(kind)
  const leaf = <path fill="#4e9a40" d="M48 24Q50 1 77 6Q70 28 48 24Z" />
  const lid = <rect x="29" y="6" width="42" height="12" rx="4" fill="#bf503d" />
  let art
  switch (kind) {
    case 'broccoli':
      art = (
        <>
          <path
            fill="#7fad4e"
            d="M34 95 37 70 10 43 17 38 40 56 44 31H60L59 59 80 41 91 44 62 70 67 94Q51 100 34 95Z"
          />
          <path stroke="#c8ee91" d="M43 91 48 68 37 53M55 78l2-15 12-6" fill="none" />
          {[
            [24, 35],
            [75, 34],
            [47, 22],
            [20, 48],
            [80, 49],
            [50, 43],
          ].map(([x, y], i) => (
            <g key={i} transform={'translate(' + x + ' ' + y + ')'}>
              <circle r="18" />
              <circle cx="9" cy="-5" r="12" />
              <circle cx="-8" cy="5" r="11" />
              <path
                stroke="#c6e897"
                strokeWidth="3"
                opacity=".65"
                d="M-10-7h1m5-4h1m6 3h2m-9 6h1m2 8h1M9 3h1"
              />
            </g>
          ))}
        </>
      )
      break
    case 'lettuce':
      art = (
        <>
          <path d="M12 67Q-5 45 15 42Q2 14 29 22Q37 -1 56 15Q78 2 80 29Q100 24 91 53Q100 77 73 86Q57 102 24 87Z" />
          <path d="M22 40Q24 19 44 26Q55 17 73 38L65 70H36Z" stroke="#c5e981" />
          <path d="M36 92Q4 80 7 53Q22 39 35 56Q51 50 52 77Q56 44 86 42Q102 61 79 83Q64 101 36 92Z" />
          <path d="M21 57Q39 65 47 90Q51 74 78 56M37 44 46 53 59 35" fill="none" stroke="#eefdb5" />
        </>
      )
      break
    case 'potato':
      art = (
        <>
          <path d="M7 66Q2 42 27 29Q54 10 80 27Q101 43 90 72Q74 97 46 96Q10 95 7 66Z" />
          <path d="M17 55Q25 37 43 35" stroke="#ffebb2" strokeWidth="6" fill="none" />
          <path d="M22 74h1m10-14 3 2m11 17 2-1m16-34h3m6 16 1 2M51 33h1" stroke="#9c582b" />
          <path d="M31 54h1m14-9 2 1m10 18h1M68 75h2m-32 7h2" stroke="#ffdda3" strokeWidth="2" />
        </>
      )
      break
    case 'eggplant':
      art = (
        <>
          <path d="M47 20Q78 17 80 45Q93 93 53 96Q9 96 15 64Q18 51 35 45Q47 39 47 20Z" />
          <path d="M43 24Q60 17 56 5L65 4 68 18Q86 16 88 37L72 31 66 42 56 30 38 34Z" fill="#549539" />
          <path d="M27 68Q27 58 47 52" fill="none" stroke="#dec3ff" strokeWidth="7" />
          <path d="M78 57Q79 74 66 83" fill="none" stroke="#ae70c1" opacity=".6" />
        </>
      )
      break
    case 'green_pepper':
      art = (
        <>
          <path d="M27 24Q37 14 55 26Q78 16 84 41Q98 68 64 87Q47 98 15 95Q42 80 37 68Q10 55 18 38Z" />
          <path d="M44 30Q59 53 46 73Q59 63 56 43T68 32Q87 52 64 73" fill="none" stroke="#a6e772" />
          <path d="M40 30Q41 14 29 10L34 4Q53 4 57 27L70 35 49 31 33 40Z" fill="#49882e" />
          <path d="M27 40Q24 50 33 53" stroke="#fff9" fill="none" strokeWidth="6" />
        </>
      )
      break
    case 'yellow_pepper':
      art = (
        <>
          <path fill="#5f9532" d="M44 32Q38 5 66 5L66 12Q50 16 56 31Z" />
          <path d="M49 29Q24 12 11 37Q4 62 22 88Q34 98 46 90Q59 100 78 90Q99 64 88 38Q81 19 62 25Z" />
          <path d="M46 94Q32 85 33 47Q36 26 51 28Q75 29 66 81Q63 96 46 94Z" />
          <path d="M41 50Q41 38 50 38M18 52l2-9M73 32l5 3" stroke="#fff9" strokeWidth="6" fill="none" />
        </>
      )
      break
    case 'red_pepper':
      art = (
        <>
          <path d="M54 20Q86 17 86 43Q92 91 8 96Q48 74 42 46Q41 27 54 20Z" />
          <path
            fill="#45822f"
            d="M44 35Q43 23 61 19Q61 9 76 4L81 9Q69 13 70 23Q86 25 87 39L72 33 65 40 60 30Z"
          />
          <path d="M53 42Q52 68 37 79" fill="none" stroke="#ffb497" strokeWidth="6" />
        </>
      )
      break
    case 'scallion':
      art = (
        <>
          {[0, 1, 2].map((i) => (
            <g key={i} transform={'translate(' + (i * 19 - 19) + ' 0)'}>
              <path d={'M45 72 39 ' + (11 + i * 6) + ' 48 7 53 31 59 11 67 12 57 60 54 72Z'} />
              <path d="M43 56H57L58 85Q55 93 49 92Q39 93 41 79Z" fill="#f6f4d8" />
              <path d="M48 90 46 96m6-6 2 5" stroke="#b39b60" strokeWidth="2" />
              <path d="M45 17 50 62" stroke="#c5e791" strokeWidth="2" />
            </g>
          ))}
          <path d="M23 59H78V67H23Z" fill="#d4984b" />
        </>
      )
      break
    case 'ginger':
      art = (
        <>
          <path d="M15 81Q1 77 8 57L21 46 14 31Q13 13 36 20L48 45 56 41 53 21Q56 7 72 11Q87 18 74 50Q99 38 94 65Q85 80 66 76Q71 95 49 96Q38 93 34 76Z" />
          <path d="M18 49 29 45M39 41l6 12M56 38l18 3M76 54l5 18M40 78l20-4" stroke="#ab6936" fill="none" />
          <path d="M23 27h6M16 62l8-5m38-34 5-4M48 83h5" stroke="#fff0b5" strokeWidth="6" />
        </>
      )
      break
    case 'garlic':
      art = (
        <>
          <path d="M41 29 37 7 51 5Q50 31 72 39Q99 49 92 77Q85 99 52 94Q11 100 6 72Q4 44 29 39Z" />
          <path d="M43 22Q-5 82 38 95Q12 69 46 28Q85 65 61 95Q105 74 49 26Z" fill="#f6e4ce" />
          <path d="M42 37Q18 72 37 90M55 43Q74 70 58 89M26 42Q9 60 17 78" stroke="#c49187" fill="none" />
          <path d="M44 52Q36 68 41 74" fill="none" stroke="#fff" strokeWidth="6" />
        </>
      )
      break
    case 'milk':
      art = (
        <>
          <path d="M32 17H68V32Q80 39 80 49V87Q80 96 69 96H31Q20 96 20 87V49Q20 40 32 32Z" />
          <path d="M22 49Q48 41 78 50V80Q52 72 22 80Z" fill="#418bce" />
          <path d="M50 50Q31 72 50 72Q69 72 50 50Z" fill="#f0fbff" />
          <rect x="28" y="5" width="44" height="14" rx="4" fill="#216db4" />
          <path d="M35 9v6m6-6v6m6-6v6M29 43v42" stroke="#fff9" strokeWidth="4" />
        </>
      )
      break
    case 'pork':
      art = (
        <>
          <path d="M5 44 28 20 94 33 89 83 64 96 6 82Z" />
          <path d="M5 44 69 57 94 33 28 20Z" fill="#f9a28e" />
          <path d="M6 51 68 65 92 44 91 55 68 79 6 63ZM8 71 65 84 90 66 89 78 65 93 8 80Z" fill="#fff0d1" />
          <path d="M68 57 64 96 89 83 94 33Z" fill="#91393535" />
          <path d="M21 40 44 32l24 12" fill="none" stroke="#ffdfd4" />
        </>
      )
      break
    case 'chicken':
      art = (
        <>
          <path d="M35 42 23 18C19 -1 4 7 11 18Q3 32 20 31L26 48Z" fill="#e8ceb2" />
          <path d="M19 44Q21 29 36 27Q43 39 65 35C103 37 101 91 66 96Q27 99 26 63Z" />
          <path d="M34 49Q62 67 87 50" stroke="#a44125" fill="none" />
          <path d="M46 71Q60 74 70 67m-17 16 12-2" fill="none" stroke="#ffe4b0" strokeWidth="5" />
        </>
      )
      break
    case 'shrimp':
      art = (
        <>
          <path d="M31 12Q81 1 93 50Q105 97 47 96Q7 93 8 56Q9 34 34 29Q58 25 61 49L46 60Q32 43 28 60Q30 80 54 74Q77 63 65 45Z" />
          <path d="M35 17 9 6Q13 29 36 25L8 36Q25 43 45 27Z" fill="#ec552c" />
          <path
            d="M52 37 69 20M67 47 87 38M72 59 93 56M65 69 85 81M48 76 54 94M36 72 23 85"
            stroke="#ffe2bd"
            fill="none"
          />
          <circle cx="33" cy="39" r="4" fill="#572b2b" />
          <path d="M52 14Q74 19 80 33" fill="none" stroke="#ffebd3" />
        </>
      )
      break
    case 'tofu':
      art = (
        <>
          <path d="M6 39 38 19 93 32 94 77 59 96 6 83Z" />
          <path d="M6 39 38 19 93 32 60 55Z" fill="#fff9da" />
          <path d="M6 39 60 55 59 96 6 83Z" fill="#ffedbf" />
          <path
            d="M19 56h1m9 13h1m6-12h1m10 25h1m25-22h1m8 11h1M42 34h2m14 7h1"
            stroke="#d5ad67"
            strokeWidth="3"
          />
          <path d="M35 29l18-2 8 11M51 36l14-8" fill="none" stroke="#6e9b3e" />
        </>
      )
      break
    case 'avocado':
      art = (
        <>
          <path
            d="M52 5Q68 6 74 27Q99 65 79 87Q59 105 28 90Q5 70 26 35Q34 6 52 5Z"
            stroke="#255a2b"
            strokeWidth="5"
          />
          <path d="M48 17Q66 12 69 39Q88 77 57 87Q19 88 29 55Z" fill="#f6f0a1" />
          <circle cx="51" cy="64" r="21" fill="#84421b" />
          <circle cx="48" cy="61" r="17" fill="#ad5c24" />
          <path d="M39 58Q40 52 49 50" stroke="#eaa972" fill="none" strokeWidth="5" />
        </>
      )
      break
    case 'cucumber':
      art = (
        <>
          <rect x="26" y="6" rx="21" width="42" height="90" />
          <path d="M37 17Q30 57 38 79M51 20Q57 44 51 65" stroke="#b7e477" fill="none" />
          <path d="M45 29h1m14 15h1M39 57h1m7-10h1m13-23h1" stroke="#255e34" />
          <circle cx="66" cy="74" r="21" fill="#dbefa2" stroke="#388638" strokeWidth="6" />
          <path d="M66 61v7m-11 12 6-4m16 4-6-4" stroke="#fffbe3" strokeWidth="5" />
        </>
      )
      break
    case 'corn':
      art = (
        <>
          <rect x="25" y="6" width="50" height="88" rx="25" />
          {Array.from({ length: 7 }, (_, row) => (
            <g key={row}>
              {[32, 44, 56, 68].map((x) => (
                <rect
                  key={x}
                  x={x - 5}
                  y={12 + row * 10}
                  width="10"
                  height="9"
                  rx="3"
                  fill={x === 32 ? '#ffed8d' : '#ffcb34'}
                />
              ))}
            </g>
          ))}
          <path d="M41 96Q15 80 8 34Q41 47 50 84Q57 45 91 28Q83 80 59 96Z" fill="#559735" />
          <path d="M24 61 40 86M76 55 55 90" stroke="#bae260" fill="none" />
        </>
      )
      break
    case 'daikon':
      art = (
        <>
          <path fill="#659b38" d="M42 36Q12 6 32 8L45 24Q36 1 53 4L56 22Q81 -3 76 13L55 38Z" />
          <path
            d="M24 43Q24 25 48 26Q81 25 76 52Q71 75 54 87L50 97Q23 83 24 43Z"
            stroke="#a8bf97"
            strokeWidth="2"
          />
          <path d="M26 42Q43 46 76 40Q66 26 51 26Q27 26 26 42Z" fill="#bee29a" />
          <path d="M33 56h11m16 7h9M42 76h9" stroke="#baba9c" strokeWidth="2" />
        </>
      )
      break
    case 'honey':
      art = (
        <>
          <path d="M22 25H78L88 41V83Q88 96 75 96H25Q12 96 12 83V41Z" />
          <rect x="17" y="12" width="66" height="16" rx="4" fill="#a67935" />
          <path d="M23 17H77M17 42H84" stroke="#ffedb0" />
          <path d="M49 42 69 54V76L49 87 30 76V54Z" fill="#fff0b7" />
          <path d="M50 51Q29 76 50 76Q71 76 50 51Z" />
          <path d="M21 49V79" stroke="#fff8" strokeWidth="6" />
        </>
      )
      break
    case 'grapes':
      art = (
        <>
          <path d="M41 38Q44 12 62 6" stroke="#75491d" strokeWidth="5" fill="none" />
          {leaf}
          {[
            [24, 39],
            [69, 38],
            [25, 62],
            [72, 64],
            [49, 82],
            [50, 37],
            [53, 61],
          ].map(([x, y], i) => (
            <g key={i}>
              <circle cx={x} cy={y} r="15" />
              <ellipse cx={x - 5} cy={y - 5} rx="4" ry="3" fill="#ffedf7a0" />
            </g>
          ))}
        </>
      )
      break
    case 'cheese':
      art = (
        <>
          <path d="M7 54 62 18 93 36V78L9 95Z" />
          <path d="M7 54 62 18 93 36Z" fill="#ffdf70" />
          <path d="M9 60 91 42V79L10 95Z" fill="#ffc137" />
          <g fill="#c67916" stroke="#ffdd68" strokeWidth="2">
            <ellipse cx="52" cy="36" rx="9" ry="4" />
            <circle cx="27" cy="77" r="8" />
            <circle cx="68" cy="61" r="10" />
            <circle cx="48" cy="69" r="4" />
            <circle cx="79" cy="73" r="3" />
          </g>
        </>
      )
      break
    case 'dumplings':
      art = (
        <>
          {[
            [50, 44],
            [28, 72],
            [72, 72],
          ].map(([x, y], i) => (
            <g key={i} transform={'translate(' + x + ' ' + y + ')'}>
              <path d="M0-30Q20-17 24 2Q27 23 0 24Q-31 23-23 1Q-20-17 0-30Z" />
              <path
                d="M-16 9Q-16-6 0-24Q-4-5-1 10M4-23Q19-6 14 7"
                stroke="#b58448"
                strokeWidth="2.5"
                fill="none"
              />
              <path d="M-7-23 0-28 7-25" stroke="#fff9dd" />
            </g>
          ))}
        </>
      )
      break
    case 'salmon':
      art = (
        <>
          <path d="M6 52 19 23Q51 5 83 28L95 51 91 90 8 95Z" fill="#567381" />
          <path d="M6 52Q28 22 68 29Q91 35 95 51L91 90 8 95Z" />
          <path d="M18 45Q39 17 82 34M21 30Q43 12 74 25" stroke="#a7b6b7" fill="none" />
          <path
            d="M11 78Q33 60 38 39Q61 57 80 88M29 89Q39 71 42 59L59 89M63 38Q75 44 90 67"
            stroke="#ffdec3"
            fill="none"
          />
        </>
      )
      break
    case 'tea':
      art = (
        <>
          <path d="M67 47Q100 36 92 60Q92 75 66 79" stroke="#60866f" strokeWidth="7" fill="none" />
          <path d="M7 36Q9 97 44 96Q79 97 79 36Z" />
          <ellipse cx="43" cy="37" rx="36" ry="12" fill="#eaf0b5" />
          <ellipse cx="43" cy="38" rx="30" ry="8" fill="#94ae41" />
          <path d="M41 36Q25 16 55 7Q62 22 41 36Z" fill="#367846" />
          <path d="M19 54Q20 71 32 80" stroke="#fff8" strokeWidth="6" fill="none" />
        </>
      )
      break
    case 'orange':
      art = (
        <>
          <circle cx="49" cy="55" r="41" />
          {leaf}
          <path d="M17 52Q20 35 32 32" stroke="#fff7" strokeWidth="6" fill="none" />
          <path d="M56 78h1m8-6h1m-20 9h1m26-24h1m-3 23h1m-21-9h1" stroke="#eda922" />
        </>
      )
      break
    case 'carrot':
      art = (
        <>
          <path fill="#54a84b" d="M47 36Q6 -3 39 13Q50 -13 58 15Q92 -6 54 36Z" />
          <path d="M28 40Q26 20 53 24T73 49Q57 98 47 97Q39 95 28 40Z" />
          <path d="M36 32l-1 5m4 13 5 11" stroke="#fff7" />
          <path d="M30 44h15m24 10H55m-18 15h10" stroke="#c6561f" />
        </>
      )
      break
    case 'tomato':
      art = (
        <>
          <rect x="6" y="22" width="88" height="74" rx="35" />
          <path d="M18 54Q21 43 26 44" fill="none" stroke="#fff9" strokeWidth="6" />
          <path d="M80 51Q85 72 67 85" fill="none" stroke="#ac130f" opacity=".4" />
          <path fill="#398143" d="M50 24 35 8l5 16-24-2 21 9-9 15 23-13 19 12-9-16 23-9-24 1 2-13Z" />
        </>
      )
      break
    case 'bok_choy':
      art = (
        <>
          <path d="M35 91Q-12 34 18 25Q32 19 38 38Q30 -2 56 4Q79 9 63 41Q80 12 94 32Q99 56 63 94Z" />
          <path d="M13 42 26 63M44 22l6 28m32-8L64 72" stroke="#9bde75" fill="none" />
          <path
            fill="#edfad1"
            d="M30 93Q36 74 20 44Q42 69 44 74L52 27 55 72Q67 56 81 46Q61 77 68 93Q50 100 30 93Z"
          />
        </>
      )
      break
    case 'apple':
      art = (
        <>
          <path d="M50 30Q8 11 7 49Q8 95 37 96L51 93Q78 108 90 64Q102 16 50 30Z" />
          <path d="M17 56Q16 42 26 39" fill="none" stroke="#fff9" strokeWidth="6" />
          <path stroke="#734321" strokeWidth="5" d="M51 35Q49 14 38 10" />
          {leaf}
        </>
      )
      break
    case 'strawberry':
      art = (
        <>
          <path d="M11 44Q10 11 50 19Q94 13 89 47Q68 97 49 96Q28 88 11 44Z" />
          <path fill="#499c44" d="M45 21 21 6l12 16-18 8 24 1 12 12 7-12 26-3-22-8L73 7 52 17Z" />
          {[29, 46, 65, 37, 57, 48].map((x, i) => (
            <ellipse key={i} cx={x} cy={i < 3 ? 49 : i < 5 ? 64 : 79} rx="2" ry="4" fill="#ffdc86" />
          ))}
        </>
      )
      break
    case 'lemon':
      art = (
        <>
          <path d="M4 73Q5 24 55 21Q86 16 94 42Q86 91 44 94Q12 92 4 73Z" />
          {leaf}
          <path d="M20 58Q26 39 44 36" stroke="#fff9" fill="none" strokeWidth="6" />
          <path d="M30 76h1m8 6h1m8-9h1" stroke="#cc8614" />
        </>
      )
      break
    case 'mushroom':
      art = (
        <>
          <path fill="#ffead1" d="M36 44Q42 70 28 85Q45 105 72 88L60 46Z" />
          <path d="M4 55Q7 6 50 8T96 54Q78 69 4 55Z" />
          <path fill="#ffe0bc" d="M33 32l10-13 7 14-7 10ZM70 38l5 8-9 3Z" />
        </>
      )
      break
    case 'beef':
      art = (
        <>
          <path stroke="#fde4c9" strokeWidth="7" d="M6 58Q13 18 65 19Q99 23 92 64Q84 99 31 92Q1 87 6 58Z" />
          <path
            stroke="#ffe3d5"
            fill="none"
            d="M16 43Q33 50 35 90M53 20Q83 39 58 90M60 64l-18-8M70 50l19-8"
          />
          <circle fill="#fff2cc" cx="38" cy="40" r="11" />
        </>
      )
      break
    case 'fish':
      art = (
        <>
          <path d="M64 53 97 29 90 62 96 89 65 74Q21 106 3 66Q12 25 64 53Z" />
          <circle cx="24" cy="59" r="6" fill="#182e3c" />
          <path d="M33 47Q51 63 34 86M51 55l6 6-6 6m12-6 5 6-5 6" stroke="#e3faff" fill="none" />
        </>
      )
      break
    case 'egg':
      art = (
        <>
          <path d="M4 63C8 2 52 -14 62 59C73 106 2 106 4 63Z" />
          <path d="M39 68C43 11 88 9 96 65Q92 96 67 96Q42 96 39 68Z" />
          <circle cx="68" cy="69" r="17" fill="#ffb52c" />
        </>
      )
      break
    case 'juice':
      art = (
        <>
          <path d="M40 12H60V24Q72 32 74 43V88Q74 96 63 96H37Q26 96 26 88V43Q28 32 40 24Z" />
          <rect x="36" y="5" width="28" height="12" rx="4" fill="#e96c1d" />
          <path d="M34 40V83" stroke="#fffb" strokeWidth="5" />
          <circle cx="53" cy="62" r="16" fill="#f56921" stroke="#fff5bb" />
          <path d="M53 47v30M39 56l28 12M39 69l28-14" stroke="#fff5bb" strokeWidth="2" />
        </>
      )
      break
    case 'soy':
      art = (
        <>
          <path d="M34 16H66V30Q79 36 79 46V88Q79 97 67 97H33Q21 97 21 88V46Q21 36 34 30Z" />
          {lid}
          <path d="M31 47V83" stroke="#fff6" strokeWidth="6" />
          <path d="M21 49H79V79H21Z" fill="#fff2ce" />
          <circle cx="50" cy="64" r="11" fill={dark} />
        </>
      )
      break
    case 'leftovers':
      art = (
        <>
          <path fill="#ffd18f" d="M9 58Q15 21 50 24Q87 25 92 58Z" />
          <path stroke="#559346" d="M30 41l10 4m17-12 9 3" />
          <path d="M3 52H97Q88 94 50 96Q12 92 3 52Z" />
          <path d="M9 64H91" stroke="#396895" />
        </>
      )
      break
    case 'rice':
      art = (
        <>
          <path d="M20 10H80L91 94H9Z" />
          <path d="M16 80 24 22 27 42M79 29l5 48-12 6" fill="#9a521640" />
          <path d="M24 15H76M18 85H81" stroke="#996739" />
          <path d="M50 74V34m0 17Q28 54 34 39Zm0 9Q68 62 67 44Z" stroke="#fff4cf" />
        </>
      )
  }
  return (
    <svg viewBox="0 0 100 100" aria-hidden data-sticker={kind}>
      <defs>
        <radialGradient id={id} cx=".32" cy=".25" r=".83">
          <stop stopColor={light} />
          <stop offset=".64" stopColor={dark} stopOpacity=".87" />
          <stop offset="1" stopColor={dark} />
        </radialGradient>
      </defs>
      <g fill={'url(#' + id + ')'} strokeLinejoin="round" strokeLinecap="round" strokeWidth="3.5">
        {art}
      </g>
    </svg>
  )
}

export function Food({
  item,
  large = false,
  assetMode = 'photo_first',
}: {
  item: Ingredient
  large?: boolean
  assetMode?: FridgeAssetMode
}) {
  const [failed, fail] = useState<string[]>([])
  const paths = large ? [item.imagePath, item.thumbPath] : [item.thumbPath, item.imagePath]
  const src = assetMode === 'photo_first' && paths.find((p) => p && !failed.includes(p))
  return (
    <span className="fk-food" aria-hidden>
      {src ? (
        <Photo key={src} path={src} onError={() => fail((prev) => [...prev, src])} />
      ) : (
        <Drawing item={item} />
      )}
    </span>
  )
}
