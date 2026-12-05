/** Types shared by the FishBone capture inbox, its floating window, and MCP producers. */

export const CAPTURE_KINDS = ['requirement', 'bug', 'inspiration', 'document'] as const
export type CaptureKind = (typeof CAPTURE_KINDS)[number]

export const CAPTURE_CLOSE_STATUSES = ['auto', 'done', 'verified', 'dropped'] as const
export type CaptureCloseStatus = (typeof CAPTURE_CLOSE_STATUSES)[number]

export interface CaptureDraft {
  kind: CaptureKind
  title: string
  summary: string
  project?: string
  docGroup?: string
  priority?: string
  severity?: string
  repro?: string
  environment?: string
  acceptance?: string
}

export interface CloseDraft {
  taskId?: string
  taskQuery?: string
  project?: string
  status?: CaptureCloseStatus
  title?: string
  summary?: string
}

interface CaptureItemBase {
  id: string
  createdAt: number
  /** Agent/client that submitted the proposal, shown in the confirmation card. */
  source?: string
  sessionKey?: string
}

export interface CaptureProposal extends CaptureItemBase, CaptureDraft {
  action: 'capture'
}

export interface CloseProposal extends CaptureItemBase, CloseDraft {
  action: 'close'
}

export type CaptureItem = CaptureProposal | CloseProposal

export interface CaptureApproveResult {
  ok: boolean
  taskId?: string
  kind?: CaptureKind
  title?: string
  status?: string
  message?: string
}

export interface CaptureAutoConfirm {
  enabled: boolean
  seconds: number
}

export interface CaptureState {
  pending: CaptureItem[]
  collapsed: boolean
  /** Resolved FishBone appearance; the capture window follows the app, not the OS. */
  theme: 'light' | 'dark'
  /** Auto-confirm behavior configured in Settings → General. */
  autoConfirm: CaptureAutoConfirm
  lastResult?: CaptureApproveResult
}

/** API exposed by the capture window preload. */
export interface CapturePreloadApi {
  get(): Promise<CaptureState>
  onState(callback: (state: CaptureState) => void): () => void
  approve(id: string, patch?: Record<string, unknown>): Promise<CaptureApproveResult>
  dismiss(id: string): Promise<boolean>
  setCollapsed(collapsed: boolean): void
  resize(height: number): void
  openMain(): void
}
