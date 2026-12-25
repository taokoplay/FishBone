import { app, dialog, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import { access, mkdir, open, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import type { DiscoveryDownloadInput, DiscoveryDownloadResult } from '../../shared/discovery'
import { trustedDiscoveryMediaHost } from '../../shared/discovery-media'

const MAX_FILES = 24
const MAX_BYTES = 512 * 1024 * 1024
const MAX_REDIRECTS = 3

const mimeExtensions: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm',
}

function allowedUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || value.length > 4096) return null
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !trustedDiscoveryMediaHost(url.hostname)) return null
    return url
  } catch { return null }
}

function safeName(value: unknown): string {
  if (typeof value !== 'string') return 'xiaohongshu'
  const cleaned = value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 70)
  return cleaned || 'xiaohongshu'
}

function urlExtension(url: URL): string {
  const match = /\.([A-Za-z0-9]{2,5})$/.exec(url.pathname)
  const ext = match?.[1]?.toLowerCase()
  return ext && ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'mp4', 'mov', 'webm'].includes(ext) ? (ext === 'jpeg' ? 'jpg' : ext) : ''
}

async function availablePath(folder: string, base: string, index: number, ext: string): Promise<string> {
  for (let attempt = 1; attempt < 1000; attempt++) {
    const suffix = attempt === 1 ? '' : `-${attempt}`
    const name = `${base}-${String(index + 1).padStart(2, '0')}${suffix}.${ext}`
    const target = path.join(folder, name)
    try { await access(target); continue } catch { return target }
  }
  throw new Error('无法生成不重复的文件名')
}

async function openAllowed(url: URL, signal: AbortSignal): Promise<Response> {
  let current = url
  for (let step = 0; step <= MAX_REDIRECTS; step++) {
    const response = await fetch(current.href, {
      signal, redirect: 'manual', headers: { Referer: 'https://www.xiaohongshu.com/', 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36' },
    })
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location')
      if (!location || step === MAX_REDIRECTS) throw new Error('媒体地址重定向无效')
      const next = allowedUrl(new URL(location, current).href)
      if (!next) throw new Error('媒体地址不在允许的域名内')
      current = next
      continue
    }
    if (!response.ok || !response.body) throw new Error(`媒体请求失败（HTTP ${response.status}）`)
    const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
    if (type && !type.startsWith('image/') && !type.startsWith('video/') && type !== 'application/octet-stream') throw new Error('媒体类型无效')
    return response
  }
  throw new Error('媒体地址重定向过多')
}

async function downloadOne(url: URL, folder: string, base: string, index: number): Promise<string> {
  const response = await openAllowed(url, AbortSignal.timeout(180_000))
  const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  const ext = mimeExtensions[type] || urlExtension(url) || (type.startsWith('video/') ? 'mp4' : 'webp')
  const target = await availablePath(folder, base, index, ext)
  const temp = `${target}.${process.pid}.${randomUUID()}.part`
  const handle = await open(temp, 'w', 0o600)
  let size = 0
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.byteLength
      if (size > MAX_BYTES) throw new Error('文件超过 512 MB 上限')
      await handle.write(chunk)
    }
  } catch (error) {
    await handle.close().catch(() => {})
    await unlink(temp).catch(() => {})
    throw error
  }
  await handle.close()
  await rename(temp, target)
  return target
}

export async function downloadDiscoveryMedia(input: DiscoveryDownloadInput, parent?: BrowserWindow | null): Promise<DiscoveryDownloadResult> {
  if (!input || !Array.isArray(input.urls) || input.urls.length < 1 || input.urls.length > MAX_FILES) throw new Error('下载文件数量无效')
  const urls = input.urls.map(allowedUrl)
  if (urls.some(url => !url)) throw new Error('下载地址不在允许的域名内')
  const options = { title: '选择下载文件夹', defaultPath: app.getPath('downloads'), properties: ['openDirectory', 'createDirectory'] as const }
  const picked = parent ? await dialog.showOpenDialog(parent, { ...options, properties: [...options.properties] }) : await dialog.showOpenDialog({ ...options, properties: [...options.properties] })
  const folder = picked.filePaths[0]
  if (picked.canceled || !folder) return { canceled: true, files: [] }
  await mkdir(folder, { recursive: true })
  const base = safeName(input.name)
  const files: string[] = []
  const errors: string[] = []
  for (const [index, url] of urls.entries()) {
    try { files.push(await downloadOne(url!, folder, base, index)) }
    catch (error) { errors.push(error instanceof Error ? error.message : '下载失败') }
  }
  if (!files.length) throw new Error(errors[0] || '下载失败')
  return { canceled: false, files, folder, ...(errors.length ? { errors } : {}) }
}