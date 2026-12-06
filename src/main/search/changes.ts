import type { ProjectDatabase } from '../db/project-database'

// Each GUI/headless profile has its own database and corresponding derived index.
export type VaultIndexChange = { projectId: string; paths?: string[] }
type Listener = (change: VaultIndexChange) => void
const listeners = new WeakMap<ProjectDatabase, Set<Listener>>()

export function onVaultIndexChange(database: ProjectDatabase, listener: Listener): () => void {
  const observers = listeners.get(database) ?? new Set<Listener>()
  listeners.set(database, observers)
  observers.add(listener)
  return () => { observers.delete(listener) }
}

export function vaultIndexChanged(database: ProjectDatabase, projectId: string, ...paths: string[]): void {
  for (const listener of listeners.get(database) ?? []) listener({ projectId, paths: paths.length ? paths : undefined })
}
