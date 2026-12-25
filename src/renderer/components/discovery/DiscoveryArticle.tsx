import { useEffect, useRef, useState } from 'react'
import { IconBookmark, IconCheck, IconDownload, IconFolder, IconHeart, IconMessageCircle, IconShare } from '@tabler/icons-react'
import type { DiscoveryItem } from '../../../shared/discovery'
import type { DiscoveryCacheProgress, DiscoveryCachedMediaFile, DiscoveryMediaDescriptor } from '../../../shared/discovery-cache'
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
function mediaBySlot(files: DiscoveryCachedMediaFile[]): Record<string, string> {
  return Object.fromEntries(files.map(file => [file.slot, file.localUrl]))
}


type CacheState = 'checking' | 'ready' | 'caching' | 'cached' | 'failed'

export function DiscoveryArticle({ item, row }: { item: DiscoveryItem; row: Row }) {
  const [preview, setPreview] = useState('')
  const [videoIndex, setVideoIndex] = useState(0)
  const [localMedia, setLocalMedia] = useState<Record<string, string>>({})
  const [cacheReady, setCacheReady] = useState(false)
  const [cacheState, setCacheState] = useState<CacheState>('checking')
  const [progress, setProgress] = useState<DiscoveryCacheProgress | null>(null)
  const [useLocalVideo, setUseLocalVideo] = useState(false)
  const videoEngaged = useRef(false)
  const cacheRequest = useRef(0)
  const mounted = useRef(true)
  const content = text(row.content)
  const date = text(row.date)
  const location = text(row.location)
  const topics = tagNames(row.tags)
  const images = (Array.isArray(row.images) ? row.images : []).map(imageMedia).filter((entry): entry is ImageMedia => !!entry)
  const streamed = videoSourceFromStreams(row.videoStreams)
  const direct = secureDiscoveryMediaUrl(row.video)
  const videoCandidates = [...new Set([...(streamed ? [streamed.url, ...streamed.backups] : []), ...(direct ? [direct] : [])])]
  const hasVideo = videoCandidates.length > 0
  const poster = secureDiscoveryMediaUrl(row.poster) || item.iconUrl || ''
  const duration = formatDuration(row.duration)
  const stats = [
    { key: 'likes', label: t('likes'), value: text(row.likes), icon: <IconHeart size={15} /> },
    { key: 'collects', label: t('collects'), value: text(row.collects), icon: <IconBookmark size={15} /> },
    { key: 'comments', label: t('commentsLabel'), value: text(row.comments), icon: <IconMessageCircle size={15} /> },
    { key: 'shares', label: t('shares'), value: text(row.shares), icon: <IconShare size={15} /> },
  ].filter(stat => stat.value)
  const showImages = !hasVideo || images.length > 1
  // Slots are stable by position so a refreshed signed URL still finds its cached file.
  const descriptors: DiscoveryMediaDescriptor[] = [
    ...(videoCandidates[0] ? [{ slot: 'video-0', kind: 'video' as const, url: videoCandidates[0] }] : []),
    ...(showImages ? images.map((image, index) => ({ slot: `image-${index}`, kind: 'image' as const, url: image.url })) : []),
  ]
  const mediaKey = JSON.stringify(descriptors)
  const localVideo = localMedia['video-0'] ?? ''
  const useLocal = useLocalVideo && videoIndex === 0 && !!localVideo
  const video = useLocal ? localVideo : (videoCandidates[videoIndex] ?? '')
  const videoFailed = hasVideo && !video
  const imageSrc = (index: number) => localMedia[`image-${index}`] ?? images[index]?.url ?? ''
  const percent = cacheState === 'cached' ? 100 : Math.max(0, Math.min(100, progress?.percent ?? 0))
  const cacheHint = cacheState === 'checking' ? t('cacheChecking')
    : cacheState === 'caching' ? t('cacheCaching')
    : cacheState === 'cached' ? t('cacheCached')
    : cacheState === 'failed' ? t('cacheFailed') : t('cacheReadyHint')
  const cacheButton = cacheState === 'cached' ? t('cacheDone')
    : cacheState === 'caching' ? t('cacheRunning') : t('cacheNow')
  const cacheDisabled = cacheState === 'checking' || cacheState === 'caching' || cacheState === 'cached'
  const hasMedia = hasVideo || images.length > 0

  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  useEffect(() => { setVideoIndex(0) }, [row])

  // Opening a detail only checks the local cache. A missing cache is downloaded explicitly from the bottom button.
  useEffect(() => {
    let cancelled = false
    cacheRequest.current += 1
    videoEngaged.current = false
    setVideoIndex(0)
    setUseLocalVideo(false)
    setLocalMedia({})
    setProgress(null)
    setCacheReady(false)
    if (!descriptors.length) { setCacheReady(true); setCacheState('cached'); return }
    setCacheState('checking')
    const input = { uid: item.uid, title: item.title, media: descriptors }
    void (async () => {
      let existing: DiscoveryCachedMediaFile[] = []
      try { existing = await window.desktopApi.discovery.lookupMediaCache(input) } catch { existing = [] }
      if (cancelled) return
      const hit = mediaBySlot(existing)
      if (hit['video-0']) setUseLocalVideo(true)
      if (existing.length) setLocalMedia(hit)
      setCacheReady(true)
      setCacheState(existing.length === descriptors.length ? 'cached' : 'ready')
    })()
    return () => { cancelled = true }
  }, [item.uid, mediaKey])

  useEffect(() => window.desktopApi.discovery.onCacheProgress(update => {
    if (update.uid === item.uid) setProgress(update)
  }), [item.uid])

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

  async function startCache() {
    if (!descriptors.length || cacheDisabled) return
    const token = ++cacheRequest.current
    const already = descriptors.reduce((count, descriptor) => count + (localMedia[descriptor.slot] ? 1 : 0), 0)
    setProgress({
      uid: item.uid, totalFiles: descriptors.length, completedFiles: already, receivedBytes: 0, totalBytes: null,
      percent: already ? Math.floor((already / descriptors.length) * 100) : 0,
    })
    setCacheState('caching')
    try {
      const result = await window.desktopApi.discovery.cacheMedia({ uid: item.uid, title: item.title, media: descriptors })
      if (!mounted.current || cacheRequest.current !== token) return
      const next = mediaBySlot(result.files)
      if (Object.keys(next).length) setLocalMedia(next)
      if (next['video-0'] && !videoEngaged.current) setUseLocalVideo(true)
      setCacheState(result.failed.length || result.files.length !== descriptors.length ? 'failed' : 'cached')
    } catch {
      if (mounted.current && cacheRequest.current === token) setCacheState('failed')
    }
  }

  async function openCacheFolder() {
    try { await window.desktopApi.discovery.openMediaCache(item.uid) }
    catch { toast(t('openCacheFolderFailed')) }
  }

  function onVideoError() {
    if (useLocal && videoIndex === 0) { setUseLocalVideo(false); return }
    setVideoIndex(index => index + 1)
  }

  return <div className="dd-article">
    {hasMedia && <section className="dd-article-media" aria-label={t('media')}>
      <div className="dd-article-media-head">
        <span>{hasVideo && !showImages ? t('video', { number: 1 }) : t('image', { number: images.length })}</span>
      </div>
      {cacheReady && video && <div className="dd-video-wrap">
        <video className="dd-video" controls playsInline preload="metadata" poster={poster || undefined} src={video} onPlay={() => { videoEngaged.current = true }} onSeeking={() => { videoEngaged.current = true }} onError={onVideoError} />
        {duration && <span className="dd-video-duration">{duration}</span>}
      </div>}
      {cacheReady && video && <p className="dd-meta dd-video-hint">{t('videoFallback')}</p>}
      {cacheReady && videoFailed && <p className="dd-alert">{t('videoFailed')}</p>}
      {cacheReady && showImages && images.length > 0 && <div className="dd-image-grid" data-count={images.length}>
        {images.map((image, index) => <div className="dd-image-tile" key={`${image.url}-${index}`} style={{ aspectRatio: image.ratio }}>
          <button type="button" className="dd-image-open" aria-label={t('viewImage')} onClick={() => setPreview(imageSrc(index))}>
            <img src={imageSrc(index)} alt="" loading="lazy" referrerPolicy="no-referrer" />
          </button>
        </div>)}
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
    {hasMedia && <div className="dd-cache-bar" data-cache-state={cacheState}>
      <div className="dd-cache-info">
        <div className="dd-cache-message-row">
          <span className="dd-cache-message" role="status">{cacheHint}</span>
          {cacheState === 'caching' && <span className="dd-cache-percent">{percent}%</span>}
        </div>
        {cacheState === 'caching' && <div className="dd-cache-progress" role="progressbar" aria-label={t('cacheProgressLabel')} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <i style={{ width: `${percent}%` }} />
        </div>}
      </div>
      <div className="dd-cache-actions">
        {cacheState === 'cached' && <button type="button" className="dd-cache-open" onClick={() => void openCacheFolder()}><IconFolder size={14} />{t('openCacheFolder')}</button>}
        <button type="button" className="dd-cache-button" data-cache-state={cacheState} aria-busy={cacheState === 'caching'} disabled={cacheDisabled} onClick={() => void startCache()}>
          {cacheState === 'cached' ? <IconCheck size={15} /> : cacheState === 'ready' || cacheState === 'failed' ? <IconDownload size={15} /> : null}
          {cacheButton}
        </button>
      </div>
    </div>}
    {!hasMedia && !content && topics.length === 0 && <p className="dd-meta">{t('articleEmpty')}</p>}
    <MediaLightbox media={preview ? { src: preview, kind: 'image', name: item.title } : null} onClose={() => setPreview('')} stopPropagation />
  </div>
}
