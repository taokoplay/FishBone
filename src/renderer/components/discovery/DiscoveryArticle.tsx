import { useEffect, useState } from 'react'
import { IconBookmark, IconDownload, IconFolder, IconHeart, IconMessageCircle, IconShare } from '@tabler/icons-react'
import type { DiscoveryItem } from '../../../shared/discovery'
import { secureDiscoveryMediaUrl } from '../../../shared/discovery-media'
import { discoveryDetailT as t } from '../../messages/discoveryDetail'
import { toast } from '../common/Toast'
import { MediaLightbox } from '../inspirations/pendingMedia'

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

type VideoSource = { url: string; backups: string[] }

/** Pick a progressive MP4 stream first (EF4 on current XHS responses, h264 on older ones), then try backups. */
function videoSourceFromStreams(value: unknown): VideoSource | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const candidates: Array<{ urls: string[]; progressive: boolean; hasAudio: boolean; rank: number; height: number }> = []
  const codecRank = (group: string) => {
    const key = group.toLowerCase()
    if (key === 'h264' || key === 'ef4') return 0
    if (key === 'h265' || key === 'ef5') return 1
    if (key === 'h266' || key === 'ef6') return 2
    if (key === 'av1' || key === 'ef7') return 3
    return 4
  }
  for (const [group, streams] of Object.entries(value as Record<string, unknown>)) {
    if (!Array.isArray(streams)) continue
    for (const stream of streams) {
      if (!stream || typeof stream !== 'object') continue
      const entry = stream as Row
      const master = secureDiscoveryMediaUrl(entry.master_url ?? entry.masterUrl)
      const rawBackups = entry.backup_urls ?? entry.backupUrls
      const backups = Array.isArray(rawBackups) ? rawBackups.map(secureDiscoveryMediaUrl).filter(Boolean) : []
      const urls = [...new Set([master, ...backups].filter(Boolean))]
      if (!urls.length) continue
      const format = text(entry.format).toLowerCase()
      const pathname = urls[0].split('?')[0].toLowerCase()
      candidates.push({
        urls,
        progressive: format === 'mp4' || pathname.endsWith('.mp4'),
        hasAudio: !!text(entry.audio_codec) || Number(entry.audio_channels) > 0 || Number(entry.audio_bitrate) > 0,
        rank: codecRank(group),
        height: Number(entry.height) || 0,
      })
    }
  }
  if (!candidates.length) return null
  candidates.sort((a, b) => Number(b.progressive) - Number(a.progressive) || Number(b.hasAudio) - Number(a.hasAudio) || a.rank - b.rank || b.height - a.height)
  return { url: candidates[0].urls[0], backups: candidates[0].urls.slice(1) }
}
export function DiscoveryArticle({ item, row }: { item: DiscoveryItem; row: Row }) {
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState('')
  const [videoIndex, setVideoIndex] = useState(0)
  const [downloaded, setDownloaded] = useState<{ files: string[]; folder?: string } | null>(null)
  const content = text(row.content)
  const date = text(row.date)
  const location = text(row.location)
  const topics = tagNames(row.tags)
  const images = (Array.isArray(row.images) ? row.images : []).map(imageMedia).filter((entry): entry is ImageMedia => !!entry)
  const streamed = videoSourceFromStreams(row.videoStreams)
  const direct = secureDiscoveryMediaUrl(row.video)
  const videoCandidates = [...new Set([...(streamed ? [streamed.url, ...streamed.backups] : []), ...(direct ? [direct] : [])])]
  const hasVideo = videoCandidates.length > 0
  const video = videoCandidates[videoIndex] ?? ''
  const videoFailed = hasVideo && !video
  const downloadVideo = video || videoCandidates[0] || ''
  const poster = secureDiscoveryMediaUrl(row.poster) || item.iconUrl || ''
  const duration = formatDuration(row.duration)
  const stats = [
    { key: 'likes', label: t('likes'), value: text(row.likes), icon: <IconHeart size={15} /> },
    { key: 'collects', label: t('collects'), value: text(row.collects), icon: <IconBookmark size={15} /> },
    { key: 'comments', label: t('commentsLabel'), value: text(row.comments), icon: <IconMessageCircle size={15} /> },
    { key: 'shares', label: t('shares'), value: text(row.shares), icon: <IconShare size={15} /> },
  ].filter(stat => stat.value)
  const showImages = !hasVideo || images.length > 1
  const mediaUrls = [...(downloadVideo ? [downloadVideo] : []), ...(showImages ? images.map(image => image.url) : [])]

  useEffect(() => { setVideoIndex(0) }, [row])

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

  const hasMedia = hasVideo || images.length > 0
  return <div className="dd-article">
    {hasMedia && <section className="dd-article-media" aria-label={t('media')}>
      <div className="dd-article-media-head">
        <span>{hasVideo && !showImages ? t('video', { number: 1 }) : t('image', { number: images.length })}</span>
        {mediaUrls.length > 0 && <button type="button" className="dd-article-download dd-article-download-all" disabled={busy} onClick={() => void download(mediaUrls)}>
          <IconDownload size={15} />{busy ? t('downloading') : mediaUrls.length > 1 ? t('downloadAll', { count: mediaUrls.length }) : t('download')}
        </button>}
      </div>
      {video && <div className="dd-video-wrap">
        <video className="dd-video" controls playsInline preload="metadata" poster={poster || undefined} src={video} onError={() => setVideoIndex(index => index + 1)} />
        {duration && <span className="dd-video-duration">{duration}</span>}
      </div>}
      {video && <p className="dd-meta dd-video-hint">{t('videoFallback')}</p>}
      {videoFailed && <p className="dd-alert">{t('videoFailed')}</p>}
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
    <MediaLightbox media={preview ? { src: preview, kind: 'image', name: item.title } : null} onClose={() => setPreview('')} stopPropagation />
  </div>
}