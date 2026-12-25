import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import type { DiscoveryRepository } from './repository'
import { secureDiscoveryMediaUrl } from '../../shared/discovery-media'
import type {
  DiscoveryCacheMediaInput, DiscoveryCacheMediaResult, DiscoveryCacheProgress, DiscoveryCachedMediaFile,
  DiscoveryMediaCacheRecord, DiscoveryMediaCacheSlot, DiscoveryMediaDescriptor,
} from '../../shared/discovery-cache'

const URL_PREFIX = 'fishbone-media://discovery-media/'
const SLOT = /^(image|video)-\d{1,2}$/
const MAX_FILES = 24
const MAX_IMAGE_BYTES = 32 * 1024 * 1024
const MAX_VIDEO_BYTES = 512 * 1024 * 1024
const MAX_REDIRECTS = 3
const DEFAULT_MAX_TOTAL_BYTES = 1024 * 1024 * 1024
const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
}
const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
  mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
}
const MEDIA_EXT = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'mp4', 'mov', 'webm'] as const

interface CleanInput { uid: string; title: string; media: DiscoveryMediaDescriptor[] }
type CacheProgressListener = (progress: DiscoveryCacheProgress) => void
interface PendingCache { key: string; promise: Promise<DiscoveryCacheMediaResult>; listeners: Set<CacheProgressListener>; last?: DiscoveryCacheProgress }
interface DownloadProgress { length(bytes: number): void; chunk(bytes: number): void; done(): void }

function cleanUid(value: unknown): string {
  if (typeof value !== 'string') throw new Error('缓存标识无效')
  const uid = value.trim()
  if (!uid || uid.length > 512 || /[\\/\u0000-\u001f]/.test(uid)) throw new Error('缓存标识无效')
  return uid
}

function cleanTitle(value: unknown): string {
  if (typeof value !== 'string') return ''
  return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 60).trim()
}

function cleanInput(input: unknown): CleanInput {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('缓存参数无效')
  const raw = input as Partial<DiscoveryCacheMediaInput>
  const uid = cleanUid(raw.uid)
  if (!Array.isArray(raw.media) || raw.media.length > MAX_FILES) throw new Error('缓存媒体数量无效')
  const media = new Map<string, DiscoveryMediaDescriptor>()
  for (const entry of raw.media) {
    if (!entry || typeof entry !== 'object') throw new Error('缓存媒体无效')
    const slot = (entry as DiscoveryMediaDescriptor).slot
    const kind = (entry as DiscoveryMediaDescriptor).kind
    if (typeof slot !== 'string' || !SLOT.test(slot) || (kind !== 'image' && kind !== 'video') || !slot.startsWith(kind + '-')) {
      throw new Error('缓存媒体槽位无效')
    }
    const url = secureDiscoveryMediaUrl((entry as DiscoveryMediaDescriptor).url)
    if (!url) throw new Error('媒体地址不在允许的域名内')
    media.set(slot, { slot, kind, url })
  }
  // Video first: it is the slowest item and the one people most expect to find locally.
  const list = [...media.values()].sort((a, b) => Number(b.kind === 'video') - Number(a.kind === 'video') || a.slot.localeCompare(b.slot))
  return { uid, title: cleanTitle(raw.title), media: list }
}

/** Two URLs for the same cached file differ only by expiring signatures (query/hash). */
function urlKey(url: string): string {
  try { return new URL(url).pathname } catch { return url }
}

function urlExtension(url: string): string {
  try {
    const match = /\.([A-Za-z0-9]{2,5})$/.exec(new URL(url).pathname)
    const ext = match?.[1]?.toLowerCase()
    return ext && (MEDIA_EXT as readonly string[]).includes(ext) ? (ext === 'jpeg' ? 'jpg' : ext) : ''
  } catch { return '' }
}

function parseRange(header: string | null, size: number): { start: number; end: number } | 'invalid' | null {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (!match[1] && !match[2])) return 'invalid'
  if (!match[1]) {
    const suffix = Number(match[2])
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'invalid'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }
  const start = Number(match[1])
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || start > end) return 'invalid'
  return { start, end }
}

export class DiscoveryMediaCache {
  private readonly pending = new Map<string, PendingCache>()
  private readonly root: () => string
  private readonly maxTotalBytes: number
  private readonly fetchImpl: typeof fetch

  constructor(
    root: string | (() => string),
    private readonly repo: DiscoveryRepository,
    fetchImpl: typeof fetch = globalThis.fetch,
    options: { maxTotalBytes?: number } = {},
  ) {
    this.root = typeof root === 'function' ? root : () => root
    this.fetchImpl = fetchImpl
    this.maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES
  }

  /** Current collection cache directory; follows the configurable discovery collection path. */
  rootPath(): string {
    return path.resolve(this.root())
  }

  /** Directory opened from the detail UI. Missing records fall back to the cache root. */
  folderPath(uid?: string): string {
    if (uid) {
      try {
        const record = this.repo.getMedia(cleanUid(uid))
        const folder = record && this.insideRoot(record.dir)
        if (folder) return folder
      } catch { /* fall back to the root for malformed input */ }
    }
    return this.rootPath()
  }

  private insideRoot(...parts: string[]): string | null {
    const root = this.rootPath()
    const target = path.resolve(root, ...parts)
    return target === root || target.startsWith(root + path.sep) ? target : null
  }

  private localUrl(uid: string, slot: string, cachedAt: string): string {
    const encoded = Buffer.from(uid, 'utf8').toString('base64url')
    return `${URL_PREFIX}${encoded}/${encodeURIComponent(slot)}?v=${Date.parse(cachedAt) || 0}`
  }

  private publicFile(uid: string, slot: string, entry: DiscoveryMediaCacheSlot): DiscoveryCachedMediaFile {
    return {
      slot, kind: entry.kind, url: entry.url, localUrl: this.localUrl(uid, slot, entry.cachedAt),
      bytes: entry.bytes, mime: entry.mime, cachedAt: entry.cachedAt,
    }
  }

  private async exists(folder: string, file: string): Promise<number> {
    const candidate = this.insideRoot(folder, file)
    if (!candidate) return 0
    const stat = await fs.stat(candidate).catch(() => null)
    return stat?.isFile() ? stat.size : 0
  }

  /** No network: only return slots which still match the visible media and exist on disk. */
  async lookup(input: DiscoveryCacheMediaInput): Promise<DiscoveryCachedMediaFile[]> {
    const clean = cleanInput(input)
    if (!clean.media.length) return []
    const record = this.repo.getMedia(clean.uid)
    if (!record) return []
    const files: DiscoveryCachedMediaFile[] = []
    for (const item of clean.media) {
      const entry = record.slots[item.slot]
      if (!entry || entry.kind !== item.kind || entry.urlKey !== urlKey(item.url)) continue
      if (!await this.exists(record.dir, entry.file)) continue
      files.push(this.publicFile(clean.uid, item.slot, { ...entry, url: item.url }))
    }
    // Opening a cached detail refreshes its LRU position so frequently reopened articles outlive one-off views.
    if (files.length) this.repo.putMedia({ ...record, updatedAt: new Date().toISOString() })
    return files
  }

  /** Cache misses are downloaded in the main process; the renderer keeps remote URLs until this resolves. */
  async cache(input: DiscoveryCacheMediaInput, onProgress?: CacheProgressListener): Promise<DiscoveryCacheMediaResult> {
    const clean = cleanInput(input)
    if (!clean.media.length) return { files: [], failed: [] }
    const key = JSON.stringify(clean.media)
    let running = this.pending.get(clean.uid)
    if (running && running.key !== key) {
      await running.promise.catch(() => undefined)
      running = undefined
    }
    if (running) {
      if (onProgress) {
        running.listeners.add(onProgress)
        if (running.last) { try { onProgress(running.last) } catch { /* subscriber error */ } }
      }
      return running.promise
    }
    const listeners = new Set<CacheProgressListener>()
    if (onProgress) listeners.add(onProgress)
    const entry: PendingCache = { key, listeners, promise: Promise.resolve({ files: [], failed: [] }) }
    entry.promise = this.runCache(clean, entry).finally(() => {
      if (this.pending.get(clean.uid) === entry) this.pending.delete(clean.uid)
    })
    this.pending.set(clean.uid, entry)
    return entry.promise
  }

  private async runCache(clean: CleanInput, task: PendingCache): Promise<DiscoveryCacheMediaResult> {
    const uid = clean.uid
    const previous = this.repo.getMedia(uid)
    const folder = previous?.dir ?? `${clean.title || 'discovery'}-${createHash('sha256').update(uid).digest('hex').slice(0, 8)}`
    const root = this.rootPath()
    const directory = this.insideRoot(folder)
    if (!directory || directory === root) throw new Error('缓存目录无效')
    const now = new Date().toISOString()
    const slots: Record<string, DiscoveryMediaCacheSlot> = {}
    const pending: DiscoveryMediaDescriptor[] = []
    const failed: string[] = []
    const parts = new Map<string, { received: number; total: number | null; done: boolean }>()
    let lastReported = 0

    const report = (force = false) => {
      const entries = clean.media.map(item => parts.get(item.slot)!)
      let completedFiles = 0, receivedBytes = 0, totalBytes = 0, allKnown = true, fraction = 0
      for (const part of entries) {
        receivedBytes += part.received
        if (part.total == null) allKnown = false
        else totalBytes += part.total
        if (part.done) { completedFiles += 1; fraction += 1 }
        else if (part.total && part.total > 0) fraction += Math.min(1, part.received / part.total)
      }
      const percent = completedFiles === entries.length ? 100 : Math.min(99, Math.floor((fraction / entries.length) * 100))
      const nowMs = Date.now()
      if (!force && nowMs - lastReported < 80) return
      lastReported = nowMs
      const update: DiscoveryCacheProgress = {
        uid, totalFiles: entries.length, completedFiles, receivedBytes,
        totalBytes: allKnown ? totalBytes : null, percent,
      }
      task.last = update
      for (const listener of task.listeners) {
        try { listener(update) } catch { /* a renderer subscriber must never interrupt a cache write */ }
      }
    }

    for (const item of clean.media) {
      const old = previous?.slots[item.slot]
      if (old && old.kind === item.kind && old.urlKey === urlKey(item.url)) {
        if (await this.exists(folder, old.file)) {
          slots[item.slot] = { ...old, url: item.url }
          parts.set(item.slot, { received: old.bytes, total: old.bytes, done: true })
          continue
        }
      }
      parts.set(item.slot, { received: 0, total: null, done: false })
      pending.push(item)
    }
    report(true)

    const worker = async () => {
      while (pending.length) {
        const item = pending.shift()!
        try {
          const saved = await this.downloadSlot(item, uid, folder, {
            length: bytes => { const part = parts.get(item.slot)!; part.total = bytes; report() },
            chunk: bytes => { const part = parts.get(item.slot)!; part.received += bytes; report() },
            done: () => { const part = parts.get(item.slot)!; part.done = true; report(true) },
          })
          slots[item.slot] = saved
        } catch {
          failed.push(item.slot)
          report(true)
        }
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, () => worker()))
    report(true)

    const ordered = Object.fromEntries(clean.media.filter(item => slots[item.slot]).map(item => [item.slot, slots[item.slot]!]))
    const record: DiscoveryMediaCacheRecord = { uid, title: clean.title || previous?.title || 'discovery', dir: folder, updatedAt: now, slots: ordered }
    if (Object.keys(ordered).length) this.repo.putMedia(record)
    else this.repo.deleteMedia(uid)

    // Drop files that are no longer part of this article (or were replaced by a new extension).
    const used = new Set(Object.values(ordered).map(entry => path.resolve(directory, entry.file)))
    for (const [slot, old] of Object.entries(previous?.slots ?? {})) {
      const file = this.insideRoot(folder, old.file)
      if (!file || used.has(file)) continue
      const stillListed = ordered[slot] && path.resolve(directory, ordered[slot]!.file) === file
      if (!stillListed) await fs.unlink(file).catch(() => undefined)
    }
    await this.prune().catch(() => undefined)
    return { files: Object.entries(ordered).map(([slot, entry]) => this.publicFile(uid, slot, entry)), failed }
  }

  private async downloadSlot(item: DiscoveryMediaDescriptor, uid: string, folder: string, progress?: DownloadProgress): Promise<DiscoveryMediaCacheSlot> {
    const url = new URL(item.url)
    const limit = item.kind === 'video' ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES
    const response = await this.openRemote(url, item.kind, limit)
    const declared = Number(response.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > 0) progress?.length(declared)
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    const ext = MIME_EXT[type] || urlExtension(item.url) || (item.kind === 'video' ? 'mp4' : 'webp')
    const file = `${item.slot}.${ext}`
    const target = this.insideRoot(folder, file)
    if (!target) throw new Error('缓存文件路径无效')
    await fs.mkdir(path.dirname(target), { recursive: true })
    const temp = `${target}.${process.pid}.${randomUUID()}.part`
    const handle = await fs.open(temp, 'w', 0o600)
    let bytes = 0
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        bytes += chunk.byteLength
        if (bytes > limit) throw new Error('媒体文件过大')
        await handle.write(chunk)
        progress?.chunk(chunk.byteLength)
      }
    } catch (error) {
      await handle.close().catch(() => undefined)
      await fs.unlink(temp).catch(() => undefined)
      throw error
    }
    await handle.close()
    if (!bytes) { await fs.unlink(temp).catch(() => undefined); throw new Error('媒体文件为空') }
    await fs.rename(temp, target)
    progress?.done()
    return {
      kind: item.kind, url: item.url, urlKey: urlKey(item.url), file, bytes,
      mime: type.startsWith('image/') || type.startsWith('video/') ? type : (EXT_MIME[ext] ?? (item.kind === 'video' ? 'video/mp4' : 'image/webp')),
      cachedAt: new Date().toISOString(),
    }
  }

  private async openRemote(initial: URL, kind: 'image' | 'video', limit: number): Promise<Response> {
    let current = initial
    const headers = { Referer: 'https://www.xiaohongshu.com/', 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36' }
    for (let step = 0; step <= MAX_REDIRECTS; step++) {
      const response = await this.fetchImpl(current.href, {
        signal: AbortSignal.timeout(180_000), redirect: 'manual', headers,
      })
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get('location')
        if (!location || step === MAX_REDIRECTS) throw new Error('媒体地址重定向无效')
        const next = secureDiscoveryMediaUrl(new URL(location, current).href)
        if (!next) throw new Error('媒体地址不在允许的域名内')
        current = new URL(next)
        continue
      }
      if (!response.ok || !response.body) throw new Error(`媒体请求失败（HTTP ${response.status}）`)
      const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
      if (type && !type.startsWith('image/') && !type.startsWith('video/') && type !== 'application/octet-stream') throw new Error('媒体类型无效')
      if ((kind === 'image' && type.startsWith('video/')) || (kind === 'video' && type.startsWith('image/'))) throw new Error('媒体类型不匹配')
      if (Number(response.headers.get('content-length')) > limit) throw new Error('媒体文件过大')
      return response
    }
    throw new Error('媒体地址重定向过多')
  }

  /** Old cached files beyond the budget are dropped; favorites are never evicted by hand-opened details. */
  async prune(): Promise<void> {
    const records = this.repo.listMedia()
    let total = records.reduce((sum, record) => sum + Object.values(record.slots).reduce((n, slot) => n + slot.bytes, 0), 0)
    if (total <= this.maxTotalBytes) return
    const oldest = records.filter(record => !this.repo.findItem(record.uid)).sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
    for (const record of oldest) {
      if (total <= this.maxTotalBytes) break
      const bytes = Object.values(record.slots).reduce((n, slot) => n + slot.bytes, 0)
      await this.removeRecord(record)
      total -= bytes
    }
  }

  /** Favorites and cached files share a UID: un-favoriting drops both the record and its item folder. */
  async forget(uid: string): Promise<void> {
    let clean = ''
    try { clean = cleanUid(uid) } catch { return }
    const record = this.repo.getMedia(clean)
    if (record) await this.removeRecord(record)
    else this.repo.deleteMedia(clean)
  }

  private async removeRecord(record: DiscoveryMediaCacheRecord): Promise<void> {
    const directory = this.insideRoot(record.dir)
    if (directory && directory !== this.rootPath()) await fs.rm(directory, { recursive: true, force: true }).catch(() => undefined)
    this.repo.deleteMedia(record.uid)
  }

  /** Startup reconciliation: children removed by hand do not leave phantom cache entries behind. */
  async reconcile(): Promise<void> {
    for (const record of this.repo.listMedia()) {
      const kept: Record<string, DiscoveryMediaCacheSlot> = {}
      let changed = false
      for (const [slot, entry] of Object.entries(record.slots)) {
        if (await this.exists(record.dir, entry.file)) kept[slot] = entry
        else changed = true
      }
      if (!Object.keys(kept).length) await this.removeRecord(record)
      else if (changed) this.repo.putMedia({ ...record, slots: kept })
    }
    await this.prune()
  }

  /** Serve a cache-owned file (with byte ranges for seeking) behind an opaque local URL. */
  async response(request: Request): Promise<Response> {
    const miss = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })
    try {
      const url = new URL(request.url)
      if (url.protocol !== 'fishbone-media:' || url.hostname !== 'discovery-media') return miss(404)
      const [encodedUid, slotPart] = url.pathname.split('/').filter(Boolean)
      if (!encodedUid || !slotPart) return miss(400)
      let uid = ''
      try { uid = Buffer.from(encodedUid, 'base64url').toString('utf8') } catch { return miss(400) }
      const slot = decodeURIComponent(slotPart)
      if (!SLOT.test(slot)) return miss(400)
      const record = this.repo.getMedia(uid)
      const entry = record?.slots[slot]
      if (!record || !entry) return miss(404)
      const file = this.insideRoot(record.dir, entry.file)
      if (!file) return miss(404)
      const stat = await fs.stat(file).catch(() => null)
      if (!stat?.isFile()) return miss(404)
      const mime = entry.mime || EXT_MIME[path.extname(entry.file).slice(1).toLowerCase()] || 'application/octet-stream'
      const parsed = parseRange(request.headers.get('range'), stat.size)
      if (parsed === 'invalid') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${stat.size}`, 'Accept-Ranges': 'bytes' } })
      const start = parsed?.start ?? 0
      const end = parsed?.end ?? stat.size - 1
      const headers: Record<string, string> = {
        'Content-Type': mime, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
      }
      if (parsed) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`
      const status = parsed ? 206 : 200
      if (request.method === 'HEAD') return new Response(null, { status, headers })
      const stream = createReadStream(file, parsed ? { start, end } : undefined)
      return new Response(Readable.toWeb(stream) as unknown as ReadableStream, { status, headers })
    } catch { return miss(404) }
  }
}
