/*
 * 翻译服务（主进程）：App Store 简介 / 更新日志 / 用户评价的按需翻译。
 *
 * 提供商链：Google gtx（未公开接口，首次探测 2.5s）→ MyMemory（免费，需分块 ≤450 字符）。
 * 分块在内存去重并串行限流；仅按需请求且完整翻译成功后，才按原文散列与目标语言落库。
 */

import { createHash } from 'node:crypto'
import type { ProjectDatabase } from '../db/project-database'

export type TranslateTarget = 'zh-CN' | 'en'

export interface TranslatedText {
  text: string
  translated: string
  /** true = 原文已是目标语言，未请求翻译 */
  skipped: boolean
}

export interface TranslateServiceOptions {
  database?: Pick<ProjectDatabase, 'getSavedAppTranslation' | 'putSavedAppTranslation'>
  /** 两次请求之间的最小间隔（毫秒），默认 300 */
  minIntervalMs?: number
  /** 60s 滑动窗口最大请求数，默认 60 */
  maxPerMinute?: number
  /** 单请求超时（毫秒），默认 10000 */
  timeoutMs?: number
  /** 测试用：替换全局 fetch */
  fetchImpl?: typeof fetch
  /** 测试用：替换 MyMemory 根地址 */
  myMemoryBase?: string
  /** 测试用：替换 Google gtx 根地址（配合固定失败可测回退） */
  googleBase?: string
  /** MyMemory 免费配额提升邮箱（注册用户 50000 字符/天） */
  myMemoryEmail?: string
}

const MYMEMORY_BASE = 'https://api.mymemory.translated.net'
const GOOGLE_BASE = 'https://translate.googleapis.com/translate_a/single'
const GOOGLE_MARK_MS = 10 * 60_000
const CHUNK_LIMIT = 450

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** 粗略语言检测：CJK 占比 > 0.25 视为中文，否则英文。 */
export function detectLang(text: string): 'zh' | 'en' {
  const cjk = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length
  const letters = (text.match(/[A-Za-z]/g) || []).length
  const total = cjk + letters
  if (total === 0) return 'en'
  return cjk / total > 0.25 ? 'zh' : 'en'
}

/** 按 / 限把长文切块：优先在句子边界断开，单块不超过 limit。 */
function chunkText(text: string, limit = CHUNK_LIMIT): string[] {
  if (text.length <= limit) return [text]
  const chunks: string[] = []
  let rest = text
  while (rest.length > limit) {
    const window = rest.slice(0, limit)
    let cut = -1
    for (const mark of ['。', '！', '？', '.', '!', '?', '\n']) {
      const at = window.lastIndexOf(mark)
      if (at > limit * 0.5) { cut = Math.max(cut, at + mark.length); break }
    }
    if (cut <= 0) cut = limit
    chunks.push(rest.slice(0, cut))
    rest = rest.slice(cut)
  }
  if (rest) chunks.push(rest)
  return chunks
}

export class TranslateService {
  private readonly database: TranslateServiceOptions['database']
  private readonly minIntervalMs: number
  private readonly maxPerMinute: number
  private readonly timeoutMs: number
  private readonly fetchImpl: typeof fetch
  private readonly myMemoryEmail: string
  private readonly myMemoryBase: string
  private readonly googleBase: string

  private queue: Promise<void> = Promise.resolve()
  private lastRequestAt = 0
  private readonly requestStarts: number[] = []
  /** key = sha1(target + \u0000 + chunk) → 译文 */
  private readonly cache = new Map<string, string>()
  private readonly pending = new Map<string, Promise<string>>()
  /** Google 网络不可用标记（10 分钟内跳过，直连 MyMemory） */
  private googleDownUntil = 0
  private googleReady = false

  constructor(options: TranslateServiceOptions = {}) {
    this.database = options.database
    this.minIntervalMs = Math.max(0, options.minIntervalMs ?? 300)
    this.maxPerMinute = Math.max(0, options.maxPerMinute ?? 60)
    this.timeoutMs = Math.max(1000, options.timeoutMs ?? 10_000)
    const globalFetch = globalThis.fetch
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalFetch(input, init))
    this.myMemoryEmail = options.myMemoryEmail ?? process.env.FISHBONE_MYMEMORY_EMAIL ?? ''
    this.myMemoryBase = (options.myMemoryBase ?? MYMEMORY_BASE).replace(/\/+$/, '')
    this.googleBase = (options.googleBase ?? GOOGLE_BASE).replace(/\/+$/, '')
  }

  /** 批量翻译；返回顺序与输入一致。已为目标语言的条目 skipped=true 且 translated=原文。 */
  async translate(texts: string[], target: TranslateTarget): Promise<TranslatedText[]> {
    const list = Array.isArray(texts) ? texts : []
    const out: TranslatedText[] = []
    for (const raw of list) {
      const text = String(raw ?? '')
      if (!text.trim() || detectLang(text) === (target === 'zh-CN' ? 'zh' : 'en')) {
        out.push({ text, translated: text, skipped: true })
        continue
      }
      out.push({ text, translated: await this.translateOne(text, target), skipped: false })
    }
    return out
  }

  private async translateOne(text: string, target: TranslateTarget): Promise<string> {
    const textHash = this.database && createHash('sha256').update(text).digest('hex')
    if (this.database && textHash) {
      const cached = this.database.getSavedAppTranslation(textHash, target)
      if (cached) return cached
    }
    const chunks = chunkText(text)
    const parts: string[] = []
    for (const chunk of chunks) {
      parts.push(await this.translateChunk(chunk, target))
    }
    const translated = parts.join('')
    if (this.database && textHash) this.database.putSavedAppTranslation(textHash, target, translated)
    return translated
  }

  private cacheKey(chunk: string, target: TranslateTarget): string {
    return createHash('sha1').update(target + '\u0000' + chunk).digest('hex')
  }

  private async translateChunk(chunk: string, target: TranslateTarget): Promise<string> {
    const key = this.cacheKey(chunk, target)
    const cached = this.cache.get(key)
    if (cached !== undefined) return cached
    const active = this.pending.get(key)
    if (active) return active
    const task = this.requestTranslation(chunk, target).finally(() => this.pending.delete(key))
    this.pending.set(key, task)
    const translated = await task
    this.cache.set(key, translated)
    if (this.cache.size > 2000) {
      const oldest = this.cache.keys().next().value
      if (oldest !== undefined) this.cache.delete(oldest)
    }
    return translated
  }

  private async requestTranslation(chunk: string, target: TranslateTarget): Promise<string> {
    if (Date.now() >= this.googleDownUntil) {
      try {
        const translated = await this.requestGoogle(chunk, target)
        this.googleReady = true
        return translated
      } catch {
        /* Google 失败（含网络不通）：10 分钟内不再尝试，直接走 MyMemory */
        this.googleReady = false
        this.googleDownUntil = Date.now() + GOOGLE_MARK_MS
      }
    }
    return this.requestMyMemory(chunk, target)
  }

  private async throttled<T>(task: () => Promise<T>): Promise<T> {
    const run = this.queue.then(async () => {
      for (;;) {
        const now = Date.now()
        while (this.requestStarts.length > 0 && now - this.requestStarts[0] >= 60_000) this.requestStarts.shift()
        let waitMs = 0
        if (this.minIntervalMs > 0 && this.lastRequestAt > 0) waitMs = Math.max(waitMs, this.lastRequestAt + this.minIntervalMs - now)
        if (this.maxPerMinute > 0 && this.requestStarts.length >= this.maxPerMinute) waitMs = Math.max(waitMs, this.requestStarts[0] + 60_000 - now)
        if (waitMs <= 0) break
        await sleep(waitMs)
      }
      this.lastRequestAt = Date.now()
      this.requestStarts.push(this.lastRequestAt)
      return task()
    })
    this.queue = run.then(() => undefined, () => undefined)
    return run
  }

  private async fetchJson(url: string, timeoutMs = this.timeoutMs): Promise<unknown> {
    return this.throttled(async () => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      try {
        const response = await this.fetchImpl(url, { signal: controller.signal })
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return await response.json()
      } finally {
        clearTimeout(timer)
      }
    })
  }

  /** Google gtx（未公开接口）：sl=auto。网络不通 / 被墙时快速失败。 */
  private async requestGoogle(text: string, target: TranslateTarget): Promise<string> {
    const url = `${this.googleBase}?client=gtx&sl=auto&tl=${encodeURIComponent(target)}&dt=t&q=${encodeURIComponent(text)}`
    const data = await this.fetchJson(url, this.googleReady ? this.timeoutMs : Math.min(this.timeoutMs, 2500))
    const rows = Array.isArray(data) && Array.isArray(data[0]) ? data[0] as unknown[] : []
    let out = ''
    for (const row of rows) {
      if (Array.isArray(row) && typeof row[0] === 'string') out += row[0]
    }
    if (!out.trim()) throw new Error('empty google result')
    return out
  }

  /** MyMemory：免费匿名 5000 字符/天（可配邮箱提额）；单请求 ≤500 字符，已分块。 */
  private async requestMyMemory(text: string, target: TranslateTarget): Promise<string> {
    const source = detectLang(text) === 'zh' ? 'zh-CN' : 'en'
    const params = new URLSearchParams({ q: text, langpair: `${source}|${target}` })
    if (this.myMemoryEmail) params.set('de', this.myMemoryEmail)
    const data = await this.fetchJson(`${this.myMemoryBase}/get?${params.toString()}`) as Record<string, unknown>
    const status = Number(data.responseStatus)
    const responseData = data.responseData as Record<string, unknown> | undefined
    const translated = typeof responseData?.translatedText === 'string' ? responseData.translatedText : ''
    if (data.quotaFinished === true || /YOU USED ALL AVAILABLE FREE TRANSLATIONS/i.test(translated)) throw new Error('mymemory quota exceeded')
    if (status !== 200 || !translated.trim()) throw new Error(`mymemory error: ${data.responseDetails ?? status}`)
    return translated
  }
}
