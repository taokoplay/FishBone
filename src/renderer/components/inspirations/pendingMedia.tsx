import type { MouseEvent } from 'react'
import { createPortal } from 'react-dom'
import type { TaskAttachment } from '../../../shared/models'

/** 灵感素材（待上传）：拖入或选择后先预览，保存灵感时再落盘 */
export interface PendingMedia {
  name: string
  dataBase64: string
  /** 图片/视频的预览 data URL；其他文件没有预览 */
  preview?: string
  kind: TaskAttachment['kind']
}

/** 单个素材大小上限（与主进程 inspirations:pick-files 保持一致） */
export const MEDIA_MAX_BYTES = 20 * 1024 * 1024

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.heic', '.heif', '.avif', '.bmp'])
const VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v', '.webm', '.ogv', '.mkv'])

/** 按 MIME 判断素材类型；部分拖入文件 mime 为空，退回扩展名判断 */
export function mediaKindOf(mime: string, name: string): TaskAttachment['kind'] {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  const extension = name.slice(name.lastIndexOf('.')).toLowerCase()
  if (IMAGE_EXTENSIONS.has(extension)) return 'image'
  if (VIDEO_EXTENSIONS.has(extension)) return 'video'
  return 'file'
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/** 拖入/选择的文件读成待上传素材；超限文件不读取，记入 skipped 供提示 */
export async function readPendingMedia(files: FileList | File[]): Promise<{ items: PendingMedia[]; skipped: string[] }> {
  const items: PendingMedia[] = []
  const skipped: string[] = []
  for (const file of Array.from(files)) {
    if (file.size > MEDIA_MAX_BYTES) { skipped.push(file.name); continue }
    const dataUrl = await readAsDataUrl(file)
    const comma = dataUrl.indexOf(',')
    const kind = mediaKindOf(file.type, file.name)
    items.push({
      name: file.name,
      dataBase64: comma >= 0 ? dataUrl.slice(comma + 1) : '',
      preview: kind === 'file' ? undefined : dataUrl,
      kind,
    })
  }
  return { items, skipped }
}

/** 主进程 pickFiles 已读好 base64，这里补预览与类型 */
export function pendingMediaFromPicker(
  files: Array<{ name: string; dataBase64: string; mime: string }>,
): PendingMedia[] {
  return files.map((file) => {
    const kind = mediaKindOf(file.mime, file.name)
    return {
      name: file.name,
      dataBase64: file.dataBase64,
      preview: kind === 'file' ? undefined : `data:${file.mime || 'application/octet-stream'};base64,${file.dataBase64}`,
      kind,
    }
  })
}

/** 素材缩略图：图片 / 视频用缩略图，其他文件显示文件名 */
export function MediaThumb({
  src, kind, name, className = 'ins-attach-thumb', onClick, loading,
}: {
  src?: string
  kind: TaskAttachment['kind']
  name: string
  className?: string
  onClick?: (event: MouseEvent<HTMLElement>) => void
  loading?: 'lazy' | 'eager'
}) {
  if (kind === 'file' || !src) return <span className="ins-attach-file">{name}</span>
  if (kind === 'video') return <video className={className} src={src} muted preload="metadata" playsInline onClick={onClick} />
  return <img className={className} src={src} alt={name} loading={loading} onClick={onClick} />
}

/** 素材放大预览：图片看大图，视频可直接播放 */
export function MediaLightbox({
  media, onClose, stopPropagation = false,
}: {
  media: { src: string; kind: 'image' | 'video'; name: string } | null
  onClose: () => void
  /** 卡片内使用时：点击遮罩关闭不应同时触发卡片的“打开编辑” */
  stopPropagation?: boolean
}) {
  if (!media) return null
  /* 挂到 body：抽屉与卡片行都是 transform / will-change 容器（滑入动画、行内浮层隔离），
     会成为 fixed 的包含块，再叠加 overflow: hidden，预览只能铺满容器那一块而不是整屏。 */
  return createPortal(
    <div
      className="ins-lightbox"
      onClick={(event) => {
        if (stopPropagation) event.stopPropagation()
        onClose()
      }}
    >
      {media.kind === 'video'
        ? <video src={media.src} controls autoPlay playsInline onClick={(event) => event.stopPropagation()} />
        : <img src={media.src} alt={media.name} />}
    </div>,
    document.body,
  )
}
