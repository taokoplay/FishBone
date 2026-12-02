import type { ActivitySnapshot } from '../../../shared/activity'

/** Activity identities never supply a path to read. The editor rechecks its own open path. */
export function projectMutationIds(snapshot: ActivitySnapshot, projectId: string): string[] {
  return snapshot.recent.filter(item => item.source === 'mcp' && item.domain === 'knowledge'
    && item.projectId === projectId && item.action !== 'read'
    && (item.phase === 'succeeded' || item.phase === 'partial'))
    .map(item => `${item.id}/${item.phase}/${item.updatedAt}`)
}

export async function inspectDraft<T extends { content: string }>(read: () => Promise<T>, baseline: string) {
  try {
    const stored = await read()
    return stored.content === baseline ? { kind: 'same' as const, stored } : { kind: 'changed' as const, stored }
  } catch {
    return { kind: 'unavailable' as const }
  }
}
