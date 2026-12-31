import { useState } from 'react'
import { useKitLocale } from '../shared'
import './meal-live.css'

const paths = {
  crown: 'M3 6l5 5 4-7 4 7 5-5-2 11H5L3 6Zm3 14h12',
  heart: 'M12 21C9 18 2 14 2 8.5 2 3 8 1 12 6c4-5 10-3 10 2.5C22 14 15 18 12 21Z',
  close: 'M6 6l12 12M6 18 18 6',
  prev: 'm15 5-7 7 7 7',
  next: 'm9 5 7 7-7 7',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-9 4v7m4-7v7',
  camera: 'M3 6h4l2-3h6l2 3h4v14H3ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  album: 'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M16 8h.1',
  movie: 'M3 5h12v14H3zM15 10l6-4v12l-6-4',
  add: 'M12 4v16M4 12h16',
  retry: 'M3 5v6h6M3 11a9 9 0 1 1 2 7',
}

export function Mark({ name, size = 18, filled = false }: {
  name: keyof typeof paths
  size?: number
  filled?: boolean
}) {
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"
    stroke="currentColor" strokeWidth="1.9" fill={filled ? 'currentColor' : 'none'}
    strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>
}

export function LiveMark() {
  return <span className="gml-live" aria-hidden="true">
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65">
      <circle cx="12" cy="12" r="10" strokeDasharray="1.6 2.33" />
      <circle cx="12" cy="12" r="6.5" />
      <circle cx="12" cy="12" r="2.6" fill="currentColor" />
    </svg>
    <span>LIVE</span>
  </span>
}

export function Still({ src, alt = '' }: { src?: string; alt?: string }) {
  const [broken, setBroken] = useState<string>()
  const en = useKitLocale() === 'en'
  return src && broken !== src
    ? <img src={src} alt={alt} loading="lazy" draggable={false} onError={() => setBroken(src)} />
    : <span className="gml-empty" role="img" aria-label={en ? 'Image unavailable' : '图片不可用'}>
        <Mark name="album" />
      </span>
}
