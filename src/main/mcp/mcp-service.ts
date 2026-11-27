import type { AgentChangePreview } from '../../shared/models'

export class McpService {
  private readonly pending = new Map<string, AgentChangePreview>()

  preview(change: AgentChangePreview): AgentChangePreview {
    const preview = { ...change, status: 'pending' as const }
    this.pending.set(preview.id, preview)
    return preview
  }

  approve(changeId: string): void {
    const change = this.pending.get(changeId)
    if (!change) throw new Error('找不到待确认的 Agent 变更')
    change.status = 'approved'
  }
}
