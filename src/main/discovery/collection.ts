import { constants as fsConstants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { DiscoveryState } from '../../shared/discovery'
import type { AppSettings } from '../app-settings'

export const DISCOVERY_FAVORITES_FILE = 'favorites.json'

async function exists(target: string): Promise<boolean> {
  try { await fs.access(target); return true } catch { return false }
}

async function copyContents(source: string, destination: string): Promise<void> {
  let entries
  try { entries = await fs.readdir(source, { withFileTypes: true }) } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  await fs.mkdir(destination, { recursive: true })
  for (const entry of entries) {
    const from = path.join(source, entry.name)
    const to = path.join(destination, entry.name)
    if (entry.isDirectory()) { await copyContents(from, to); continue }
    if (!entry.isFile()) continue
    try { await fs.copyFile(from, to, fsConstants.COPYFILE_EXCL) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/** Copy a discovery collection tree into another directory without overwriting existing files. */
export async function copyDiscoveryCollection(source: string, destination: string): Promise<void> {
  const from = path.resolve(source)
  const to = path.resolve(destination)
  if (from === to) return
  if (to.startsWith(`${from}${path.sep}`) || from.startsWith(`${to}${path.sep}`)) throw new Error('发现收藏目录不能相互嵌套')
  await fs.mkdir(to, { recursive: true })
  await copyContents(from, to)
}

/** One-time adoption of the old App-image directory plus the old userData media cache. */
export async function migrateDiscoveryCollection(settings: AppSettings, userDataDir: string): Promise<void> {
  const target = path.resolve(settings.discoveryCollectionPath())
  if (!settings.discoveryCollectionMigrated()) {
    const legacyApp = path.resolve(settings.legacyProjectCollectionPath())
    const legacyDefault = path.resolve(settings.defaultProjectCollectionPath())
    if (legacyApp !== target && await exists(legacyApp)) {
      const targetExists = await exists(target)
      if (!targetExists && legacyApp === legacyDefault) {
        await fs.mkdir(path.dirname(target), { recursive: true })
        try { await fs.rename(legacyApp, target) } catch { await copyDiscoveryCollection(legacyApp, target) }
      } else {
        await copyDiscoveryCollection(legacyApp, target)
      }
    }
    const legacyCache = path.resolve(userDataDir, 'discovery-media')
    if (legacyCache !== target && await exists(legacyCache)) await copyDiscoveryCollection(legacyCache, target)
    settings.clearLegacyProjectCollectionPath()
    settings.markDiscoveryCollectionMigrated()
  }
  await fs.mkdir(target, { recursive: true })
}

/** A human-readable mirror of the database favorites; the database stays the source of truth. */
export async function writeDiscoveryFavorites(root: string, state: DiscoveryState): Promise<void> {
  await fs.mkdir(root, { recursive: true })
  const file = path.join(root, DISCOVERY_FAVORITES_FILE)
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`
  const payload = { version: 1, exportedAt: new Date().toISOString(), groups: state.groups, items: state.items }
  try {
    await fs.writeFile(temp, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 })
    await fs.rename(temp, file)
  } catch (error) {
    await fs.unlink(temp).catch(() => undefined)
    throw error
  }
}
