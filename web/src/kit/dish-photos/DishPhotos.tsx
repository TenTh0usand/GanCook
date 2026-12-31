import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { m } from 'motion/react'
import { LivePhotoCard, LivePhotoViewer, type LivePhoto } from '../live'
import { useKitLocale, useKitMotion } from '../shared'
import './dish-photos.css'

export interface DishPhotoCoverProps {
  photos: readonly LivePhoto[]
  coverId: string | null
}

type Result = void | Promise<void>

export interface DishPhotoGalleryProps extends DishPhotoCoverProps {
  activeId: string | null
  onActiveChange: (id: string) => void
  muted: boolean
  onMutedChange: (muted: boolean) => void
  canEdit?: boolean
  onAddFiles?: (files: readonly File[]) => Result
  onSetCover?: (id: string) => Result
  onDelete?: (id: string, nextCoverId: string | null) => Result
  loading?: boolean
  error?: string
  onRetry?: () => void
}

const paths = {
  add: 'M12 4v16M4 12h16',
  cover: 'M5 21V4q3-2 7 0t7 0v10q-3 2-7 0t-7 0',
  remove: 'M4 6h16M9 6V3h6v3M6 6l1 14h10l1-14M10 10v6m4-6v6',
  previous: 'm15 5-7 7 7 7',
  next: 'm9 5 7 7-7 7',
  empty: 'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M16 8h.1',
}

// Strictly aligned with server `image` crate decoders (JPEG/PNG/WebP/GIF/BMP) + safe SVG
const dishPhotoTypes =
  '.jpg,.jpeg,.png,.webp,.gif,.bmp,.svg,image/jpeg,image/png,image/webp,image/gif,image/bmp,image/svg+xml'

function fileExt(file: File) {
  return file.name.includes('.') ? file.name.split('.').pop()?.toLowerCase() ?? '' : ''
}

function isUnsupportedContainerImage(file: File) {
  const type = file.type.toLowerCase()
  const ext = fileExt(file)
  return /^(heic|heif|avif)$/.test(ext) ||
    type === 'image/heic' || type === 'image/heif' || type === 'image/avif'
}

async function tryTranscodeStillToJpeg(file: File): Promise<File | null> {
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return null
  try {
    const bitmap = await createImageBitmap(file)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      ctx.drawImage(bitmap, 0, 0)
      const blob = await new Promise<Blob | null>(resolve =>
        canvas.toBlob(result => resolve(result), 'image/jpeg', 0.92),
      )
      if (!blob || !blob.size) return null
      const base = file.name.replace(/\.[^.]+$/, '') || 'photo'
      return new File([blob], `${base}.jpg`, {
        type: 'image/jpeg',
        lastModified: file.lastModified || Date.now(),
      })
    } finally {
      bitmap.close()
    }
  } catch {
    return null
  }
}

function validDishFile(file: File) {
  if (!file.size) return false
  if (isUnsupportedContainerImage(file)) return false
  const type = file.type.toLowerCase()
  const ext = fileExt(file)
  const unknown = !type || type === 'application/octet-stream'
  if (!unknown && !type.startsWith('image/')) return false
  return /^(jpe?g|png|webp|gif|bmp|svg)$/.test(ext) ||
    /^image\/(jpeg|png|webp|gif|bmp|svg\+xml)$/.test(type)
}

function Glyph({ name }: { name: keyof typeof paths }) {
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" aria-hidden="true">
    <path d={paths[name]} />
  </svg>
}

function Thumbnail({ photo, decorative = false }: { photo?: LivePhoto; decorative?: boolean }) {
  const [failed, setFailed] = useState(false)
  const en = useKitLocale() === 'en'
  if (!photo?.cover || failed || photo.status === 'denied') {
    return <span className="gc-dp-placeholder" role="img" aria-hidden={decorative}
      aria-label={en ? 'No image' : '暂无图片'}><Glyph name="empty" /></span>
  }
  return <img src={photo.cover} alt={decorative ? '' : photo.alt} onError={() => setFailed(true)} />
}

function primary({ photos, coverId }: DishPhotoCoverProps) {
  return photos.find(photo => photo.id === coverId) ?? photos[0]
}

export function DishPhotoCover(props: DishPhotoCoverProps) {
  const cover = primary(props)
  return <span className="gc-dp-cover"><Thumbnail key={cover?.cover} photo={cover} /></span>
}

function ConfirmDelete({ children, cancel, confirm }: {
  children: ReactNode
  cancel: () => void
  confirm: () => void
}) {
  const en = useKitLocale() === 'en'
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])

  function finish(accepted: boolean) {
    // Closing synchronously retires this particular confirmation before dispatch.
    if (!dialog.current?.open) return
    dialog.current.close()
    if (accepted) confirm()
    else cancel()
  }

  return <dialog ref={dialog} className="gc-dp-confirm" aria-labelledby={title} aria-describedby={title + '-text'}
    onCancel={event => { event.preventDefault(); finish(false) }}>
    <h3 id={title}>{en ? 'Delete this photo?' : '删除这张照片？'}</h3>
    <p id={title + '-text'}>{children}</p>
    <div className="gc-dp-actions">
      <button type="button" onClick={() => finish(false)}><span>{en ? 'Cancel' : '取消'}</span></button>
      <button type="button" className="gc-dp-danger" onClick={() => finish(true)}>
        <span>{en ? 'Confirm deletion' : '确认删除'}</span>
      </button>
    </div>
  </dialog>
}

export function DishPhotoGallery(props: DishPhotoGalleryProps) {
  const { photos, activeId, onActiveChange, muted, onMutedChange, canEdit, loading,
    error, onRetry, onAddFiles, onSetCover, onDelete } = props
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const picker = useRef<HTMLInputElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const restoreFocus = useRef(false)
  const locked = useRef(false)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [invalid, setInvalid] = useState<'heic' | 'file'>()
  const [confirming, setConfirming] = useState(false)
  const [viewer, setViewer] = useState<string | null>(null)
  const cover = primary(props)
  const current = photos.find(photo => photo.id === activeId) ?? cover
  const index = photos.indexOf(current)
  const isCover = current?.id === cover?.id
  const replacement = isCover ? photos.find(photo => photo.id !== current?.id) : cover
  const editable = canEdit && !loading && !error
  const playable = current && current.status !== 'denied'
  const coverLabel = en ? 'Cover' : '主图'

  // Never carry a confirmation across a change of target, permission or successor.
  useLayoutEffect(() => {
    setConfirming(false)
  }, [current?.id, current?.cover, current?.status, cover?.id, replacement?.id, editable, !!onDelete])

  // Clear stale action error whenever the controlled gallery photo list or cover updates.
  useLayoutEffect(() => {
    setFailed(false)
    setInvalid(undefined)
  }, [photos.length, cover?.id])

  useLayoutEffect(() => {
    if (loading || error || !photos.some(photo => photo.id === viewer)) setViewer(null)
  }, [loading, error, photos, viewer])

  useLayoutEffect(() => {
    if (viewer === null && restoreFocus.current) {
      restoreFocus.current = false
      strip.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
    }
  }, [viewer])

  async function submit(action: () => Result) {
    if (locked.current || !editable) return
    locked.current = true
    setConfirming(false)
    setPending(true)
    setFailed(false)
    try {
      await action()
    } catch {
      setFailed(true)
    } finally {
      locked.current = false
      setPending(false)
    }
  }

  function choose(next: number) {
    onActiveChange(photos[(next + photos.length) % photos.length].id)
    setFailed(false)
    setInvalid(undefined)
  }

  async function handlePickerFiles(files: File[]) {
    if (!files.length || locked.current || !editable || !onAddFiles) return
    setFailed(false)
    setInvalid(undefined)
    const ready: File[] = []
    for (const file of files) {
      if (!file.size) {
        setInvalid('file')
        return
      }
      if (isUnsupportedContainerImage(file)) {
        const transcoded = await tryTranscodeStillToJpeg(file)
        if (!transcoded) {
          setInvalid('heic')
          return
        }
        ready.push(transcoded)
        continue
      }
      if (!validDishFile(file)) {
        setInvalid('file')
        return
      }
      ready.push(file)
    }
    if (ready.length) {
      void submit(() => onAddFiles(ready))
    }
  }

  if (loading) return <p role="status">{en ? 'Loading photos…' : '正在读取照片…'}</p>
  if (error) return <div className="gc-dp-actions" role="alert">
    {error}
    {onRetry && <button type="button" onClick={onRetry}><span>{en ? 'Retry' : '重试'}</span></button>}
  </div>

  return <section className="gc-dp-gallery" aria-label={en ? 'Dish gallery' : '菜品相册'}
    aria-busy={pending} data-reduce={reduce}>
    <div className="gc-dp-grid">
      {current ? (
        <m.div key={current.id} className="gc-dp-hero"
          initial={reduce ? false : { opacity: 0.45 }} animate={{ opacity: 1 }}
          transition={{ duration: reduce ? 0 : 0.18 }}>
          <LivePhotoCard photo={current} muted={muted} onMutedChange={onMutedChange}
            onOpen={() => setViewer(current.id)} />
          {isCover && <span className="gc-dp-flag"><Glyph name="cover" />{coverLabel}</span>}
        </m.div>
      ) : <div className="gc-dp-empty"><Glyph name="empty" />{en ? 'No photos yet' : '还没有照片'}</div>}
      <div className="gc-dp-side">
        {current && <>
          <div className="gc-dp-pager">
            <button type="button" aria-label={en ? 'Previous photo' : '上一张照片'} disabled={photos.length < 2}
              onClick={() => choose(index - 1)}><span><Glyph name="previous" /></span></button>
            <span aria-live="polite" aria-atomic="true">{index + 1} / {photos.length}</span>
            <button type="button" aria-label={en ? 'Next photo' : '下一张照片'} disabled={photos.length < 2}
              onClick={() => choose(index + 1)}><span><Glyph name="next" /></span></button>
          </div>
          <div ref={strip} role="group" className="gc-dp-strip" aria-label={en ? 'Thumbnails' : '缩略图'}>
            {photos.map((photo, i) => (
              <button type="button" key={photo.id} aria-pressed={photo.id === current.id}
                aria-label={(en ? 'Photo ' + (i + 1) : '第 ' + (i + 1) + ' 张') +
                  (photo.id === cover.id ? ' · ' + coverLabel : '')}
                onClick={() => choose(i)}
                onKeyDown={event => {
                  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return
                  event.preventDefault()
                  const next = event.key === 'Home' ? 0 : event.key === 'End' ? photos.length - 1 :
                    (i + (event.key === 'ArrowRight' ? 1 : -1) + photos.length) % photos.length
                  choose(next)
                  strip.current?.querySelectorAll('button')[next].focus()
                }}>
                <span>
                  <Thumbnail key={photo.cover} photo={photo} decorative />
                  {photo.id === cover.id && <small>{coverLabel}</small>}
                </span>
              </button>
            ))}
          </div>
          {playable && <p className="gc-dp-caption">{current.caption || current.alt}</p>}
        </>}
        {editable && <div className="gc-dp-actions">
          {onAddFiles && <>
            <input ref={picker} type="file" hidden multiple disabled={pending}
              accept={dishPhotoTypes} onChange={event => {
                const files = Array.from(event.currentTarget.files ?? [])
                event.currentTarget.value = ''
                if (files.length) void handlePickerFiles(files)
              }} />
            <button type="button" className="gc-dp-add" disabled={pending} onClick={() => picker.current?.click()}>
              <span><Glyph name="add" />{en ? 'Add photos' : '添加照片'}</span>
            </button>
          </>}
          {onSetCover && playable && <button type="button" disabled={pending || isCover}
            onClick={() => void submit(() => onSetCover(current.id))}>
            <span><Glyph name="cover" />{en ? 'Set as cover' : '设为主图'}</span>
          </button>}
          {onDelete && playable && <button type="button" className="gc-dp-danger" disabled={pending}
            onClick={() => setConfirming(true)}>
            <span><Glyph name="remove" />{en ? 'Delete' : '删除'}</span>
          </button>}
        </div>}
        {pending && <p role="status">{en ? 'Saving…' : '保存中…'}</p>}
        {invalid && <p role="alert" data-invalid-kind={invalid}>
          {invalid === 'heic'
            ? (en
                ? 'HEIC/HEIF/AVIF originals are not supported directly. Please convert to JPG or PNG first.'
                : '暂不支持直接上传 HEIC/HEIF/AVIF 原图，请先转为 JPG/PNG 后再上传。')
            : (en
                ? 'Choose non-empty JPG, PNG, WebP, GIF, BMP or SVG images.'
                : '请选择非空的 JPG、PNG、WebP、GIF、BMP 或 SVG 图片。')}
        </p>}
        {failed && <p role="alert">{en ? 'Could not save. Please try again.' : '保存失败，请重试。'}</p>}
      </div>
    </div>
    {confirming && editable && playable && onDelete &&
      <ConfirmDelete cancel={() => setConfirming(false)}
        confirm={() => void submit(() => onDelete(current.id, replacement?.id ?? null))}>
        {en ? 'Photo ' + (index + 1) : '第 ' + (index + 1) + ' 张'} · {current.alt}
        {!replacement ? (en ? ' — The album will be empty.' : '。删除后相册将为空。') :
          isCover && (en ? ' — New cover: photo ' + (photos.indexOf(replacement) + 1) :
            '。删除后第 ' + (photos.indexOf(replacement) + 1) + ' 张将成为主图。')}
      </ConfirmDelete>}
    <LivePhotoViewer photos={photos} activeId={viewer} muted={muted} onMutedChange={onMutedChange}
      onChange={id => {
        setViewer(id)
        if (id !== null) onActiveChange(id)
        else restoreFocus.current = true
      }} />
  </section>
}
