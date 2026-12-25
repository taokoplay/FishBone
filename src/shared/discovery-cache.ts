/** Local cache contracts shared by the discovery renderer, preload and main process. */
import type { DiscoveryResult } from './discovery'

/** A visible article media slot. Image slots are `image-<index>`; the playable video is `video-0`. */
export interface DiscoveryMediaDescriptor {
  slot: string
  kind: 'image' | 'video'
  url: string
}

export interface DiscoveryCacheMediaInput {
  uid: string
  title?: string
  media: DiscoveryMediaDescriptor[]
}

export interface DiscoveryCachedMediaFile {
  slot: string
  kind: 'image' | 'video'
  url: string
  localUrl: string
  bytes: number
  mime: string
  cachedAt: string
}

export interface DiscoveryCacheMediaResult {
  files: DiscoveryCachedMediaFile[]
  failed: string[]
}

/** Main-process progress while a cache request is running. Percent is 100 only after every slot finishes. */
export interface DiscoveryCacheProgress {
  uid: string
  totalFiles: number
  completedFiles: number
  receivedBytes: number
  totalBytes: number | null
  percent: number
}

/** Persisted under db_discovery(section = 'media'). Paths stay relative to the cache root. */
export interface DiscoveryMediaCacheSlot {
  kind: 'image' | 'video'
  url: string
  urlKey: string
  file: string
  mime: string
  bytes: number
  cachedAt: string
}

export interface DiscoveryMediaCacheRecord {
  uid: string
  title: string
  dir: string
  updatedAt: string
  slots: Record<string, DiscoveryMediaCacheSlot>
}

export interface DiscoverySavedDetailTab {
  result: DiscoveryResult
  fetchedAt: string
}

/** Persisted under db_discovery(section = 'detail') so favorites reopen without the network. */
export interface DiscoverySavedDetail {
  uid: string
  tabs: Record<string, DiscoverySavedDetailTab>
  updatedAt: string
}
