import { createHash } from 'node:crypto'
import path from 'node:path'
import type { SavedApp, SavedAppStorefrontSnapshot } from '../../shared/saved-apps'
import type { ProjectDatabase } from '../db/project-database'
import { copyAppImage, deleteAppImage, ensureAppImage, hasAppImage, isAppImageUrl, readAppImage, type AppImageFile } from './app-image-files'

const PREFIX = 'fishbone-media://saved-app/'
const MAX_DOWNLOADS = 4

/** 只把受信 CDN 地址映射成可移植的相对名。图标跨市场复用，截图保留原顺序。 */
function imageStem(appleId: string, slot: string, url: string): string | null {
  if (!/^[0-9]{5,20}$/.test(appleId) || !isAppImageUrl(url)) return null
  const hash = createHash('sha256').update(url).digest('hex').slice(0, 20)
  return `${appleId}/${slot}-${hash}`
}

function mapSnapshot(snapshot: SavedAppStorefrontSnapshot, map: (slot: string, source: string) => string): SavedAppStorefrontSnapshot {
  if (!snapshot.available || !/^[a-z]{2}$/.test(snapshot.country)) return snapshot
  const shots = (device: string, urls: string[]) => urls.map((url, index) =>
    map(`${snapshot.country}/${device}/${String(index + 1).padStart(2, '0')}`, url))
  return {
    ...snapshot,
    artworkUrl: map('icon', snapshot.artworkUrl),
    screenshotUrls: shots('iphone', snapshot.screenshotUrls),
    ipadScreenshotUrls: shots('ipad', snapshot.ipadScreenshotUrls),
  }
}

function assets(app: SavedApp, snapshots: SavedAppStorefrontSnapshot[]) {
  const files = new Map<string, string>()
  const add = (slot: string, src: string) => {
    const stem = imageStem(app.appleId, slot, src)
    if (stem) files.set(stem, src)
    return src
  }
  add('icon', app.iconUrl)
  for (const snapshot of snapshots) mapSnapshot(snapshot, add)
  return files
}

/** 不向渲染层暴露文件系统路径。只允许访问本进程为已收藏 App 签发的资源。 */
export class SavedAppImages {
  private readonly issued = new Map<string, string>()
  private readonly pending = new Map<string, Promise<AppImageFile>>()
  private readonly queued = new Set<string>()
  private readonly cleanups = new Set<Promise<void>>()
  private worker?: Promise<void>

  constructor(
    private readonly db: ProjectDatabase,
    private readonly root: () => string,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {}

  private url(appleId: string, slot: string, src: string): string {
    const stem = imageStem(appleId, slot, src)
    if (!stem) return src
    this.issued.set(stem, src)
    return PREFIX + stem
  }

  iconUrl(appleId: string, src: string): string {
    return this.url(appleId, 'icon', src)
  }

  localSnapshot(snapshot: SavedAppStorefrontSnapshot): SavedAppStorefrontSnapshot {
    return mapSnapshot(snapshot, (slot, src) => this.url(snapshot.appleId, slot, src))
  }

  private async ensure(root: string, stem: string, src: string): Promise<AppImageFile> {
    const key = path.join(root, stem)
    while (this.pending.size >= MAX_DOWNLOADS && !this.pending.has(key)) {
      await Promise.race(this.pending.values()).catch(() => {})
    }
    const existing = this.pending.get(key)
    if (existing) return existing
    const appleId = stem.split('/')[0]
    if (!this.db.getSavedAppByAppleId(appleId)) throw new Error('App no longer saved')
    const task = ensureAppImage(root, stem, src, this.fetchImpl).finally(() => this.pending.delete(key))
    this.pending.set(key, task)
    return task
  }

  async response(url: URL): Promise<Response> {
    const stem = url.pathname.slice(1)
    const src = this.issued.get(stem)
    if (!src || url.href !== PREFIX + stem) return new Response(null, { status: 404 })
    const root = this.root()
    try {
      const image = await readAppImage(root, stem) ?? await this.ensure(root, stem, src)
      return new Response(image.bytes as BodyInit, { headers: {
        'Content-Type': image.mime, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff',
      } })
    } catch {
      // 目录暂不可写时仍允许浏览原有 Apple 图片。
      return this.issued.has(stem) ? Response.redirect(src) : new Response(null, { status: 404 })
    }
  }

  /** 启动时只排入本地记录 ID。按 App 读取快照，不在首屏加载全部截图。 */
  backfill(): void {
    for (const app of this.db.listSavedApps()) this.sync(app.id)
  }

  sync(id: string): void {
    this.queued.add(id)
    if (this.worker) return
    this.worker = this.drain().catch(error => console.warn('[saved-apps] 图片同步失败:', error)).finally(() => {
      this.worker = undefined
      const next = this.queued.values().next().value
      if (next) this.sync(next)
    })
  }

  private async drain(): Promise<void> {
    for (const id of this.queued) {
      this.queued.delete(id)
      const app = this.db.getSavedApp(id)
      if (!app) continue
      const root = this.root()
      const files = [...assets(app, this.db.listSavedAppSnapshots(app.appleId))]
      let failed = 0
      const download = async () => {
        while (files.length && root === this.root() && this.db.getSavedApp(id)) {
          const [stem, src] = files.shift()!
          try {
            if (!await hasAppImage(root, stem)) await this.ensure(root, stem, src)
          } catch { failed++ }
        }
      }
      await Promise.all(Array.from({ length: Math.min(3, files.length) }, download))
      if (failed) console.warn('[saved-apps] 未保存的图片数:', failed, 'App ID:', app.appleId)
    }
  }

  /** 改设置前复制已下载文件。跳过缺图，目标冲突时保留原设置和用户文件。 */
  async copyTo(destination: string): Promise<void> {
    const current = this.root()
    if (path.resolve(current) === path.resolve(destination)) return
    for (const app of this.db.listSavedApps()) {
      const files = assets(app, this.db.listSavedAppSnapshots(app.appleId))
      for (const stem of files.keys()) {
        if (!await hasAppImage(current, stem)) continue
        if (!await copyAppImage(current, destination, stem)) throw new Error('项目收藏图片名称冲突，请选择其他目录')
      }
    }
  }

  remove(app: SavedApp, snapshots: SavedAppStorefrontSnapshot[]): void {
    this.queued.delete(app.id)
    const root = this.root()
    const files = assets(app, snapshots)
    for (const [stem, src] of this.issued) {
      if (!stem.startsWith(app.appleId + '/')) continue
      files.set(stem, src)
      this.issued.delete(stem)
    }
    const cleanup = async () => {
      for (const stem of files.keys()) {
        await this.pending.get(path.join(root, stem))?.catch(() => {})
        if (this.db.getSavedAppByAppleId(app.appleId)) return
        await deleteAppImage(root, stem)
      }
    }
    const task = cleanup().catch(error => console.warn('[saved-apps] 图片清理失败:', error))
    this.cleanups.add(task)
    void task.finally(() => this.cleanups.delete(task))
  }

  async idle(): Promise<void> {
    while (this.worker || this.pending.size || this.cleanups.size) {
      await Promise.allSettled([this.worker, ...this.pending.values(), ...this.cleanups])
    }
  }
}
