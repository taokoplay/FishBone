import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  CAPTURE_CLOSE_STATUSES, CAPTURE_KINDS,
  type CaptureApproveResult, type CaptureCloseStatus, type CaptureDraft, type CaptureItem,
  type CaptureKind, type CaptureProposal, type CloseDraft, type CloseProposal,
} from '../../shared/capture'

const MAX_PENDING = 12
const FILE_VERSION = 1

interface CaptureFile {
  version: number
  items: CaptureItem[]
}

export interface CaptureSubmitMeta {
  source?: string
  sessionKey?: string
}

export interface CaptureSubmitResult {
  item: CaptureItem
  duplicate: boolean
}

export type CaptureApprover = (item: CaptureItem) => Promise<CaptureApproveResult>

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

function optionalText(value: unknown, max: number): string | undefined {
  const cleaned = text(value, max)
  return cleaned || undefined
}

function normalizeKind(value: unknown): CaptureKind | undefined {
  return CAPTURE_KINDS.includes(value as CaptureKind) ? value as CaptureKind : undefined
}

function normalizeStatus(value: unknown): CaptureCloseStatus {
  return CAPTURE_CLOSE_STATUSES.includes(value as CaptureCloseStatus) ? value as CaptureCloseStatus : 'auto'
}

/**
 * Pending capture proposals. The inbox owns ordering, dedupe and persistence; the
 * actual FishBone write is injected so this module stays independent of the DB.
 */
export class CaptureInbox {
  private readonly file: string
  private items: CaptureItem[] = []
  private lastResult: CaptureApproveResult | undefined
  private readonly listeners = new Set<() => void>()

  constructor(userDataDir: string, private readonly approveItem: CaptureApprover) {
    this.file = path.join(userDataDir, 'capture-inbox.json')
    this.load()
  }

  private load(): void {
    try {
      const parsed: unknown = JSON.parse(fs.readFileSync(this.file, 'utf8'))
      const rows = parsed && typeof parsed === 'object' ? (parsed as CaptureFile).items : undefined
      if (!Array.isArray(rows)) return
      this.items = rows.filter((row): row is CaptureItem => {
        if (!row || typeof row !== 'object') return false
        const candidate = row as Partial<CaptureItem>
        if (typeof candidate.id !== 'string' || typeof candidate.createdAt !== 'number') return false
        if (candidate.action === 'capture') {
          return normalizeKind(candidate.kind) !== undefined
            && typeof candidate.title === 'string' && typeof candidate.summary === 'string'
        }
        return candidate.action === 'close' && typeof candidate.id === 'string' && typeof candidate.createdAt === 'number'
      })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn('[capture] 读取待确认队列失败:', (error as Error).message)
      }
    }
  }

  private persist(): void {
    const data: CaptureFile = { version: FILE_VERSION, items: this.items }
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      const temp = `${this.file}.tmp`
      fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', 'utf8')
      fs.renameSync(temp, this.file)
    } catch (error) {
      console.warn('[capture] 保存待确认队列失败:', (error as Error).message)
    }
  }

  private emit(): void {
    for (const listener of this.listeners) {
      try { listener() } catch (error) { console.warn('[capture] listener failed:', (error as Error).message) }
    }
  }

  private trim(): void {
    if (this.items.length <= MAX_PENDING) return
    this.items = this.items.slice(this.items.length - MAX_PENDING)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  snapshot(): CaptureItem[] {
    return this.items.map((item) => ({ ...item }))
  }

  count(): number {
    return this.items.length
  }

  result(): CaptureApproveResult | undefined {
    return this.lastResult
  }

  clearResult(): void {
    this.lastResult = undefined
    this.emit()
  }

  private findCaptureDuplicate(draft: CaptureDraft): CaptureProposal | undefined {
    return this.items.find((item): item is CaptureProposal => item.action === 'capture'
      && item.kind === draft.kind
      && item.title === draft.title
      && item.summary === draft.summary)
  }

  private findCloseDuplicate(draft: CloseDraft): CloseProposal | undefined {
    return this.items.find((item): item is CloseProposal => item.action === 'close'
      && ((draft.taskId !== undefined && item.taskId === draft.taskId)
        || (draft.taskQuery !== undefined && item.taskQuery === draft.taskQuery)))
  }

  submitCapture(input: Record<string, unknown>, meta: CaptureSubmitMeta = {}): CaptureSubmitResult {
    const kind = normalizeKind(input.kind)
    if (!kind) throw new Error('kind 只能是 requirement / bug / inspiration / document')
    const title = text(input.title, 120)
    if (!title) throw new Error('请提供 title')
    const summary = text(input.summary, 4000)
    if (!summary) throw new Error('请提供 summary')
    const draft: CaptureDraft = {
      kind,
      title,
      summary,
      project: optionalText(input.project, 120),
      docGroup: optionalText(input.docGroup, 80),
      priority: optionalText(input.priority, 8)?.toUpperCase(),
      severity: optionalText(input.severity, 16)?.toLowerCase(),
      repro: optionalText(input.repro, 4000),
      environment: optionalText(input.environment, 2000),
      acceptance: optionalText(input.acceptance, 4000),
    }
    const duplicate = this.findCaptureDuplicate(draft)
    if (duplicate) return { item: duplicate, duplicate: true }
    const item: CaptureProposal = {
      ...draft,
      action: 'capture',
      id: randomUUID(),
      createdAt: Date.now(),
      source: meta.source || optionalText(input.source, 80),
      sessionKey: optionalText(input.sessionKey, 200) || meta.sessionKey,
    }
    this.items.push(item)
    this.trim()
    this.persist()
    this.emit()
    return { item, duplicate: false }
  }

  submitClose(input: Record<string, unknown>, meta: CaptureSubmitMeta = {}): CaptureSubmitResult {
    const taskId = optionalText(input.taskId, 80)
    const taskQuery = optionalText(input.taskQuery, 120)
    if (!taskId && !taskQuery) throw new Error('请提供 taskId 或 taskQuery')
    const draft: CloseDraft = {
      taskId,
      taskQuery,
      project: optionalText(input.project, 120),
      status: normalizeStatus(input.status),
      title: optionalText(input.title, 120),
      summary: optionalText(input.summary, 2000),
    }
    const duplicate = this.findCloseDuplicate(draft)
    if (duplicate) return { item: duplicate, duplicate: true }
    const item: CloseProposal = {
      ...draft,
      action: 'close',
      id: randomUUID(),
      createdAt: Date.now(),
      source: meta.source || optionalText(input.source, 80),
      sessionKey: optionalText(input.sessionKey, 200) || meta.sessionKey,
    }
    this.items.push(item)
    this.trim()
    this.persist()
    this.emit()
    return { item, duplicate: false }
  }

  update(id: string, patch: Record<string, unknown>): CaptureItem | undefined {
    const item = this.items.find((row) => row.id === id)
    if (!item) return undefined
    if (item.action === 'capture') {
      if (patch.kind !== undefined) {
        const kind = normalizeKind(patch.kind)
        if (kind) item.kind = kind
      }
      if (patch.title !== undefined) item.title = text(patch.title, 120) || item.title
      if (patch.summary !== undefined) item.summary = text(patch.summary, 4000) || item.summary
      if (patch.project !== undefined) item.project = optionalText(patch.project, 120)
      if (patch.docGroup !== undefined) item.docGroup = optionalText(patch.docGroup, 80)
    } else {
      if (patch.status !== undefined) item.status = normalizeStatus(patch.status)
    }
    this.persist()
    this.emit()
    return { ...item }
  }

  async approve(id: string): Promise<CaptureApproveResult> {
    const item = this.items.find((row) => row.id === id)
    if (!item) return { ok: false, message: '这条提议已经不存在' }
    let result: CaptureApproveResult
    try {
      result = await this.approveItem(item)
    } catch (error) {
      result = { ok: false, message: (error as Error).message }
    }
    if (!result.ok) return result
    this.items = this.items.filter((row) => row.id !== id)
    this.lastResult = result
    this.persist()
    this.emit()
    return result
  }

  dismiss(id: string): boolean {
    const before = this.items.length
    this.items = this.items.filter((row) => row.id !== id)
    if (this.items.length === before) return false
    if (this.items.length === 0) this.lastResult = undefined
    this.persist()
    this.emit()
    return true
  }
}
