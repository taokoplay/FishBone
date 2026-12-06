import type { ActivityDescriptor } from '../activity-feed'
import type { ActivityAction, ActivityDomain, ActivitySubject } from '../../shared/activity'

const domains: Readonly<Record<string, ActivityDomain>> = {
  knowledge: 'knowledge', versions: 'version', tasks: 'task', inspirations: 'inspiration', basic: 'project',
}

/** All strings returned by this classifier come from a closed taxonomy. */
export function classifyTool(name: string, group: string, write: boolean): ActivityDescriptor {
  const domain = domains[group] ?? 'other'
  let subject: ActivitySubject = domain === 'knowledge' ? 'document' : domain
  if (name === 'knowledge_index_status') subject = 'vault'
  if (name === 'create_folder') subject = 'folder'
  if (name.includes('build')) subject = 'build'
  if (name.includes('attachment')) subject = 'other'
  let action: ActivityAction = 'read'
  if (write) {
    if (name.startsWith('create_') || name.startsWith('add_')) action = 'create'
    else if (name.startsWith('delete_') || name.startsWith('remove_')) action = 'delete'
    else if (name.startsWith('append_')) action = 'append'
    else if (name.startsWith('move_') || name.startsWith('transfer_')) action = 'move'
    else action = 'update'
  }
  return { domain, subject, action }
}
