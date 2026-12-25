import { useEffect, useState } from 'react'
import {
  IconBookmark, IconDownload, IconFolder, IconHeart, IconMessageCircle, IconPhoto, IconShare, IconX,
} from '@tabler/icons-react'
import type { DiscoveryItem } from '../../../shared/discovery'
import { secureDiscoveryMediaUrl } from '../../../shared/discovery-media'
import { discoveryDetailT as t } from '../../messages/discoveryDetail'
import { toast } from '../common/Toast'

type Row = Record<string, unknown>
type ImageMedia = { url: string; ratio: string | number }

function text(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return ''
}

function tagNames(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(entry => {
      if (typeof entry === 'string') return entry.trim()
      if (entry && typeof entry === 'object') return text((entry as Row).name ?? (entry as Row).title)
      return ''
    }).filter(Boolean)
  }
  if (typeof value === 'string') return value.split(/[、,，\n]/).map(part => part.trim()).filter(Boolean)
  return []
}

function imageMedia(value: unknown): ImageMedia | null {
  if (typeof value === 'string') {
    const url = secureDiscoveryMediaUrl(value)
    return url ? { url, ratio: '4 / 3' } : null
  }
  if (!value || typeof value !== 'object') return null
  const image = value as Row
  const info = Array.isArray(image.info_list) ? image.info_list as Row[] : []
  const scene = info.find(entry => text(entry.image_scene) === 'WB_DFT')?.url ?? info[0]?.url
  const url = secureDiscoveryMediaUrl(image.url_default ?? image.url_pre ?? image.url ?? scene)
  if (!url) return null
  const width = Number(image.width), height = Number(image.height)
  const ratio = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? Math.min(1.8, Math.max(0.62, width / height)) : '4 / 3'
  return { url, ratio }
}

function formatDuration(value: unknown): string {
  const seconds = Number(value)
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const whole = Math.round(seconds)
  const minutes = Math.floor(whole / 60)
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`
}

export function DiscoveryArticle({ item, row }: { item: DiscoveryItem; row: Row }) {
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState('')
  const [downloaded, setDownloaded] = useState<{ files: string[]; folder?: string } | null>(null)
  const content = text(row.content)
  const date = text(row.date)
  const location = text(row.location)
  const topics = tagNames(row.tags)
  const images = (Array.isArray(row.images) ? row.images : []).map(imageMedia).filter((entry): entry is ImageMedia => !!entry)
  const video = secureDiscoveryMediaUrl(row.video)
  const poster = secureDiscoveryMediaUrl(row.poster) || item.iconUrl || ''
  const duration = formatDuration(row.duration)
  const stats = [
    { key: 'likes', label: t('likes'), value: text(row.likes), icon: <IconHeart size={15} /> },
    { key: 'collects', label: t('collects'), value: text(row.collects), icon: <IconBookmark size={15} /> },
    { key: 'comments', label: t('commentsLabel'), value: text(row.comments), icon: <IconMessageCircle size={15} /> },
    { key: 'shares', label: t('shares'), value: text(row.shares), icon: <IconShare size={15} /> },
  ].filter(stat => stat.value)
  const showImages = !video || images.length > 1
  const mediaUrls = [...(video ? [video] : []), ...(showImages ? images.map(image => image.url) : [])]

  useEffect(() => {
    if (!preview) return
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      setPreview('')
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [preview])

  async function download(urls: string[]) {
    if (!urls.length || busy) return
    setBusy(true)
    try {
      const result = await window.desktopApi.discovery.downloadMedia({ urls, name: item.title })
      if (result.canceled) return
      setDownloaded({ files: result.files, folder: result.folder })
      toast(t('downloaded', { count: result.files.length, folder: result.folder ?? '' }))
      if (result.errors?.length) toast(t('downloadFailed'))
    } catch { toast(t('downloadFailed')) }
    finally { setBusy(false) }
  }

  async function openFolder() {
    if (downloaded?.folder) await window.desktopApi.fs.openPath(downloaded.folder)
  }

  const hasMedia = !!video || images.length > 0
  return <div className="dd-article">
    {hasMedia && <section className="dd-article-media" aria-label={t('media')}>
      <div className="dd-article-media-head">
        <span>{video && !showImages ? t('video', { number: 1 }) : t('image', { number: images.length })}</span>
        {mediaUrls.length > 0 && <button type="button" className="dd-article-download dd-article-download-all" disabled={busy} onClick={() => void download(mediaUrls)}>
          <IconDownload size={15} />{busy ? t('downloading') : mediaUrls.length > 1 ? t('downloadAll', { count: mediaUrls.length }) : t('download')}
        </button>}
      </div>
      {video && <div className="dd-video-wrap">
        <video className="dd-video" controls preload="metadata" poster={poster || undefined} src={video} />
        {duration && <span className="dd-video-duration">{duration}</span>}
      </div>}
      {video && <p className="dd-meta dd-video-hint">{t('videoFallback')}</p>}
      {showImages && images.length > 0 && <div className="dd-image-grid" data-count={images.length}>
        {images.map((image, index) => <div className="dd-image-tile" key={`${image.url}-${index}`} style={{ aspectRatio: image.ratio }}>
          <button type="button" className="dd-image-open" aria-label={t('viewImage')} onClick={() => setPreview(image.url)}>
            <img src={image.url} alt="" loading="lazy" referrerPolicy="no-referrer" />
          </button>
          <button type="button" className="dd-image-download" title={t('downloadImage')} aria-label={t('downloadImage')} disabled={busy} onClick={() => void download([image.url])}>
            <IconDownload size={16} />
          </button>
        </div>)}
      </div>}
      {video && mediaUrls.length > 1 && <div className="dd-article-extra"><button type="button" className="dd-article-download" disabled={busy} onClick={() => void download([video])}><IconDownload size={15} />{t('downloadVideo')}</button></div>}
      {downloaded && <div className="dd-download-result" role="status">
        <IconFolder size={15} />
        <span title={downloaded.folder}>{t('downloaded', { count: downloaded.files.length, folder: downloaded.folder ?? '' })}</span>
        {downloaded.folder && <button type="button" className="dd-article-download" onClick={() => void openFolder()}>{t('openFolder')}</button>}
      </div>}
    </section>}
    {(date || location) && <div className="dd-article-meta">
      {date && <span>{date}</span>}
      {location && <span>{location}</span>}
    </div>}
    {content && <p className="dd-prose dd-article-text">{content}</p>}
    {topics.length > 0 && <div className="dd-topics" aria-label={t('topics')}>
      {topics.map(topic => <span className="dd-topic" key={topic}>#{topic}</span>)}
    </div>}
    {stats.length > 0 && <div className="dd-stats">
      {stats.map(stat => <span className="dd-stat" key={stat.key} title={stat.label}>{stat.icon}<strong>{stat.value}</strong><small>{stat.label}</small></span>)}
    </div>}
    {!hasMedia && !content && topics.length === 0 && <p className="dd-meta">{t('articleEmpty')}</p>}
    {preview && <div className="dd-lightbox" data-popover="true" role="dialog" aria-modal="true" aria-label={t('viewImage')} onClick={() => setPreview('')}>
      <button type="button" className="dd-lightbox-close" aria-label={t('close')} onClick={() => setPreview('')}><IconX size={22} /></button>
      <img src={preview} alt="" onClick={event => event.stopPropagation()} />
      <div className="dd-lightbox-actions" onClick={event => event.stopPropagation()}>
        <button type="button" className="dd-article-download" disabled={busy} onClick={() => void download([preview])}><IconDownload size={15} />{t('downloadImage')}</button>
      </div>
    </div>}
  </div>
}