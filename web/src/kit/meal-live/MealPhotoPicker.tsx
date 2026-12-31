import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useKitLocale, useKitMotion } from '../shared'
import { Mark } from './Marks'

export type PhotoSelection =
  | { kind: 'photo'; files: File[] }
  | { kind: 'android'; original: File }
  | { kind: 'iphone'; still: File; movie: File }

export interface MealPhotoPickerProps {
  disabled?: boolean
  multiple?: boolean
  onSelect: (selection: PhotoSelection) => Promise<void>
  onGuide?: () => void
}

interface TriggerProps {
  label: string
  accept: string
  disabled: boolean
  camera?: boolean
  multiple?: boolean
  onFiles: (files: File[]) => void
  children: ReactNode
}

// Matches the host FileTrigger's direct native hit target and FileList snapshot.
function Trigger({ label, accept, disabled, multiple, camera, onFiles, children }: TriggerProps) {
  return <label className="gml-file" aria-disabled={disabled}>
    {children}
    <input type="file" accept={accept} disabled={disabled} multiple={multiple}
      capture={camera ? 'environment' : undefined} aria-label={label}
      onChange={event => {
        const files = Array.from(event.currentTarget.files || [])
        event.currentTarget.value = ''
        if (files.length) onFiles(files)
      }} />
  </label>
}

// Strictly aligned with server `image` crate decoders (JPEG/PNG/WebP/GIF/BMP) + MP4/MOV
const stillTypes = '.jpg,.jpeg,.png,.webp,.gif,.bmp,image/jpeg,image/png,image/webp,image/gif,image/bmp'
const videoTypes = '.mov,.mp4,video/quicktime,video/mp4'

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

function valid(file: File, kind: 'photo' | 'still' | 'movie') {
  if (!file.size) return false
  const type = file.type.toLowerCase()
  const ext = fileExt(file)
  const unknown = !type || type === 'application/octet-stream'
  if (kind === 'movie') {
    return ['mov', 'mp4'].includes(ext) && (unknown || ['video/mp4', 'video/quicktime', 'video/mov'].includes(type))
  }
  if (isUnsupportedContainerImage(file)) return false
  if (!unknown && !type.startsWith('image/')) return false
  return /^(jpe?g|png|webp|gif|bmp)$/.test(ext) ||
    /^image\/(jpeg|png|webp|gif|bmp)$/.test(type)
}

export function MealPhotoPicker({ disabled = false, multiple = true, onSelect, onGuide }: MealPhotoPickerProps) {
  const en = useKitLocale() === 'en'
  const reduce = useKitMotion()
  const panel = useId()
  const album = useRef<HTMLButtonElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const locked = useRef(false)
  const [mode, setMode] = useState<'closed' | 'choice' | 'pair'>('closed')
  const [still, setStill] = useState<File>()
  const [movie, setMovie] = useState<File>()
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState<PhotoSelection>()
  const [invalid, setInvalid] = useState<'photo' | 'still' | 'movie' | 'heic'>()
  const busy = disabled || pending
  const cameraLabel = en ? 'Camera' : '拍照'
  const albumLabel = en ? 'Add from album' : '从相册添加'
  const regularLabel = en ? 'Photos / Motion Photos' : '照片 / 实况原图'
  const regularHint = en
    ? 'Auto-detects Android Motion Photo originals'
    : '支持静态照片与安卓实况原图自动识别'
  const pairLabel = en ? 'iPhone live pair' : 'iPhone 实况配对'
  const pairHint = en
    ? 'Pair JPG/PNG still with MOV/MP4'
    : '静图 + MOV/MP4 配对上传'
  const cancelLabel = en ? 'Cancel' : '取消'
  const retryLabel = en ? 'Retry' : '重试'

  function clear() {
    setStill(undefined)
    setMovie(undefined)
    setFailed(undefined)
    setInvalid(undefined)
    setMode('closed')
  }

  function cancel() {
    if (locked.current) return
    clear()
    album.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    if (disabled && !pending) clear()
  }, [disabled, pending])

  useLayoutEffect(() => {
    if (mode === 'closed') return
    root.current?.querySelector<HTMLInputElement>('.gml-options input')?.focus({ preventScroll: true })
  }, [mode])

  async function submit(pick: PhotoSelection) {
    if (busy || locked.current) return
    locked.current = true
    setPending(true)
    setInvalid(undefined)
    setFailed(undefined)
    const restore = root.current?.contains(document.activeElement)
    try {
      await onSelect(pick)
      clear()
    } catch {
      setFailed(pick)
    } finally {
      locked.current = false
      setPending(false)
      if (restore && document.activeElement === document.body) {
        requestAnimationFrame(() => {
          if (document.activeElement === document.body) album.current?.focus({ preventScroll: true })
        })
      }
    }
  }

  async function select(files: File[], kind: 'photo' | 'android') {
    if (busy || locked.current) return
    clear()
    if (kind === 'android') {
      const file = files[0]
      if (!file || !file.size) {
        setInvalid('still')
        album.current?.focus({ preventScroll: true })
        return
      }
      if (isUnsupportedContainerImage(file)) {
        setInvalid('heic')
        album.current?.focus({ preventScroll: true })
        return
      }
      if (!valid(file, 'still')) {
        setInvalid('still')
        album.current?.focus({ preventScroll: true })
        return
      }
      void submit({ kind: 'android', original: file })
      return
    }

    const ready: File[] = []
    for (const file of files) {
      if (!file.size) {
        setInvalid('photo')
        album.current?.focus({ preventScroll: true })
        return
      }
      if (isUnsupportedContainerImage(file)) {
        const transcoded = await tryTranscodeStillToJpeg(file)
        if (!transcoded) {
          setInvalid('heic')
          album.current?.focus({ preventScroll: true })
          return
        }
        ready.push(transcoded)
        continue
      }
      if (!valid(file, 'photo')) {
        setInvalid('photo')
        album.current?.focus({ preventScroll: true })
        return
      }
      ready.push(file)
    }
    if (ready.length) void submit({ kind: 'photo', files: ready })
  }

  async function handlePairSlot(kind: 'movie' | 'still', next: File) {
    setFailed(undefined)
    if (kind === 'movie') {
      if (valid(next, 'movie')) {
        setMovie(next)
        setInvalid(undefined)
      } else {
        setMovie(undefined)
        setInvalid('movie')
      }
      return
    }
    if (!next.size) {
      setStill(undefined)
      setInvalid('still')
      return
    }
    if (isUnsupportedContainerImage(next)) {
      const transcoded = await tryTranscodeStillToJpeg(next)
      if (transcoded) {
        setStill(transcoded)
        setInvalid(undefined)
      } else {
        setStill(undefined)
        setInvalid('heic')
      }
      return
    }
    if (valid(next, 'still')) {
      setStill(next)
      setInvalid(undefined)
    } else {
      setStill(undefined)
      setInvalid('still')
    }
  }

  function slot(kind: 'movie' | 'still', file?: File) {
    const motion = kind === 'movie'
    const label = motion ? (en ? 'MOV or MP4' : 'MOV 或 MP4') : (en ? 'Still image' : '静图')
    const action = file ? (en ? 'Replace' : '更换') : (en ? 'Choose' : '选择')
    return <Trigger accept={motion ? videoTypes : stillTypes} label={action + ' · ' + label}
      disabled={busy} onFiles={([next]) => {
        if (next) void handlePairSlot(kind, next)
      }}>
      <Mark name={motion ? 'movie' : 'album'} />
      <span>{label}<small>{file?.name || (en ? 'Missing' : '未选择')}</small></span>
      <strong>{action}</strong>
    </Trigger>
  }

  return <div className="gml-picker" ref={root} data-reduce={reduce} aria-busy={pending}
    onKeyDown={event => {
      if (event.key === 'Escape' && (mode !== 'closed' || invalid || failed)) {
        event.preventDefault()
        event.stopPropagation()
        cancel()
      }
    }}>
    <div className="gml-tools">
      <Trigger label={cameraLabel} accept={stillTypes} camera disabled={busy || mode === 'pair'}
        onFiles={files => void select(files, 'photo')}>
        <Mark name="camera" />{cameraLabel}
      </Trigger>
      <button type="button" disabled={busy} ref={album} aria-expanded={mode !== 'closed'}
        aria-controls={mode !== 'closed' ? panel : undefined} onClick={() => {
          if (mode !== 'closed') return cancel()
          clear()
          setMode('choice')
        }}>
        <Mark name="album" />{albumLabel}
      </button>
      {onGuide && (
        <button
          type="button"
          data-meal-upload-guide="true"
          aria-label={en ? 'Upload guide' : '上传指南'}
          onClick={onGuide}
        >
          {en ? 'Guide' : '上传指南'}
        </button>
      )}
    </div>
    {mode !== 'closed' && <div className="gml-options" id={panel} role="group"
      aria-label={mode === 'pair' ? pairLabel : albumLabel} key={mode}>
      {mode === 'choice' ? <>
        <Trigger label={regularLabel} accept={stillTypes} multiple={multiple}
          disabled={busy} onFiles={files => void select(files, 'photo')}>
          <Mark name="album" />
          <span>{regularLabel}<small>{regularHint}</small></span>
        </Trigger>
        <button type="button" disabled={busy} onClick={() => setMode('pair')}>
          <Mark name="add" />
          <span>{pairLabel}<small>{pairHint}</small></span>
          <Mark name="next" size={15} />
        </button>
      </> : <>
        <strong>{pairLabel}</strong>
        <small>{en ? 'Choose a JPG/PNG still and MOV/MP4 clip from the same moment.' : '请选择同一次拍摄导出的 JPG/PNG 静图和 MOV/MP4 视频。'}</small>
        {slot('still', still)}
        {slot('movie', movie)}
      </>}
      <div className="gml-actions">
        <button type="button" disabled={busy} onClick={cancel}>{cancelLabel}</button>
        {mode === 'pair' && <button type="button" disabled={busy || !still || !movie} className="gml-solid"
          onClick={() => {
            if (still && movie) void submit({ kind: 'iphone', still, movie })
          }}>{failed ? retryLabel : (en ? 'Submit pair' : '提交配对')}</button>}
      </div>
    </div>}
    {pending && <p role="status">{en ? 'Submitting…' : '提交中…'}</p>}
    {invalid && <p className="gml-error" role="alert" data-invalid-kind={invalid}>
      {invalid === 'heic'
        ? (en
            ? 'HEIC/HEIF/AVIF originals are not supported directly. Please convert to JPG or PNG first.'
            : '暂不支持直接上传 HEIC/HEIF/AVIF 原图，请先转为 JPG/PNG 后再上传。')
        : invalid === 'movie'
          ? (en ? 'Choose a non-empty MOV or MP4.' : '请选择非空的 MOV 或 MP4 视频。')
          : invalid === 'still'
            ? (en ? 'Choose a non-empty JPG, PNG, WebP, GIF or BMP image.' : '请选择非空的 JPG、PNG、WebP、GIF 或 BMP 静图。')
            : (en ? 'Choose non-empty JPG, PNG, WebP, GIF or BMP images.' : '请选择非空的 JPG、PNG、WebP、GIF 或 BMP 图片。')}
    </p>}
    {failed && <div className="gml-actions" role="alert">
      <span className="gml-error">{en ? 'Submission failed' : '提交失败'}</span>
      {mode !== 'pair' && <>
        <button type="button" onClick={cancel}>{cancelLabel}</button>
        <button type="button" onClick={() => void submit(failed)}><Mark name="retry" />{retryLabel}</button>
      </>}
    </div>}
  </div>
}
