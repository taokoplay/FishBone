import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import type { Material, MaterialFolder } from '../../../shared/models'
import { assetError, assetsMessages as t } from '../../messages/assets'
import { toast } from '../common/Toast'

const MATERIALS_CHANGED_EVENT = 'fb:materials-changed'
export const emitMaterialsChanged = () => window.dispatchEvent(new Event(MATERIALS_CHANGED_EVENT))
const EMPTY_LIBRARY: { materials: Material[]; folders: MaterialFolder[] } = { materials: [], folders: [] }

/** 两栏共用一个快照。磁盘通知先同步再读；本地操作已入库，只需读。 */
export function useMaterialLibrary(enabled: boolean, setFolder: Dispatch<SetStateAction<string | null>>) {
  const [library, setLibrary] = useState(EMPTY_LIBRARY)
  useEffect(() => {
    const api = window.desktopApi?.materials
    if (!enabled || !api) {
      setLibrary(EMPTY_LIBRARY)
      return
    }
    let disposed = false
    let running = false
    let pending = false
    let needsSync = false

    // 读写重叠时只保留一次后续刷新，磁盘失效不能被普通刷新降级或覆盖。
    const refresh = async (sync: boolean) => {
      if (disposed) return
      needsSync ||= sync
      pending = true
      if (running) return
      running = true
      while (pending && !disposed) {
        pending = false
        const scan = needsSync
        needsSync = false
        try {
          if (scan) {
            try { await api.sync?.() } catch (error) {
              // 离线盘或读取受限时仍可展示上次成功索引的备注和标签。
              if (!disposed) toast(assetError(error, t('librarySyncFailed')))
            }
          }
          if (disposed || needsSync) continue
          pending = false // 同步期间的本地更新由接下来这次读取覆盖。
          const [materials, folders] = await Promise.all([api.list(), api.folders()])
          if (disposed || pending) continue
          setLibrary({ materials, folders })
          setFolder((id) => id && !folders.some((folder) => folder.id === id) ? null : id)
        } catch (error) {
          if (!disposed) toast(assetError(error, t('librarySyncFailed')))
        }
      }
      running = false
    }

    const localChange = () => void refresh(false)
    const diskChange = () => void refresh(true)
    window.addEventListener(MATERIALS_CHANGED_EVENT, localChange)
    const unsubscribe = api.onLibraryChanged?.(diskChange)
    diskChange()
    return () => {
      disposed = true
      unsubscribe?.()
      window.removeEventListener(MATERIALS_CHANGED_EVENT, localChange)
    }
  }, [enabled, setFolder])
  return library
}

interface CachedMedia {
  version: string
  url: string | null
}

/** 只取当前窗口、封面和预览的 URL。移动后 id 可能不变，原位覆盖时路径也可能不变。 */
export function useMaterialMedia(items: Map<string, Material>, neededIds: string[]) {
  const [cache, setCache] = useState(() => new Map<string, CachedMedia>())
  const { urls, missing } = useMemo(() => {
    const urls: Record<string, string | null> = {}
    const missing = new Map<string, string>()
    for (const id of neededIds) {
      const item = items.get(id)
      if (!item) continue
      const version = `${item.mtimeMs ?? 0}:${item.size}:${item.relPath}`
      const cached = cache.get(id)
      if (cached?.version === version) urls[id] = cached.url
      else missing.set(id, version)
    }
    return { urls, missing }
  }, [cache, items, neededIds])

  useEffect(() => {
    const api = window.desktopApi?.materials
    if (!api || !missing.size) return
    let disposed = false
    const load = async () => {
      const ids = [...missing.keys()]
      // 旧 preload 只支持单条查询；合并后再更新，避免每次返回都触发下一轮请求。
      const result = api.mediaUrls
        ? await api.mediaUrls(ids)
        : Object.fromEntries(await Promise.all(ids.map(async (id) => [id, (await api.mediaUrl(id)).url])))
      if (disposed) return
      const next = new Map<string, CachedMedia>()
      for (const id of neededIds) {
        const version = missing.get(id)
        if (version) {
          const url = result[id]
          const item = items.get(id)!
          // 同路径文件被替换时，浏览器也必须重新请求 fishbone-media 资源。
          next.set(id, { version, url: url ? `${url}${url.includes('?') ? '&' : '?'}v=${item.mtimeMs ?? 0}-${item.size}` : null })
        } else if (cache.has(id)) {
          next.set(id, cache.get(id)!)
        }
      }
      setCache(next)
    }
    void load().catch((error) => {
      if (!disposed) toast(assetError(error, t('mediaLoadFailed')))
    })
    return () => { disposed = true }
  }, [cache, items, missing, neededIds])
  return urls
}
