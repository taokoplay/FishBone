import { randomUUID } from 'node:crypto'
import { constants, promises as fs, type Stats } from 'node:fs'
import path from 'node:path'

export interface AppImageFile {
  bytes: Uint8Array
  mime: string
}

const MAX_BYTES = 16 * 1024 * 1024
const STEM = /^\d{5,20}\/(?:icon|[a-z]{2}\/(?:iphone|ipad)\/(?:0[1-9]|[1-9]\d{1,3}))-[a-f0-9]{20}$/
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', avif: 'image/avif' }
type Extension = keyof typeof TYPES
const PNG = Buffer.from('89504e470d0a1a0a', 'hex')

export function isAppImageUrl(url: string): boolean {
  try {
    if (typeof url !== 'string' || !/^https:\/\/[a-z0-9.-]+(?::443)?(?:[/?#]|$)/i.test(url)) return false
    const u = new URL(url)
    return u.protocol === 'https:' && !u.username && !u.password && !u.port && /^(?:[a-z0-9-]+\.)*mzstatic\.com$/.test(u.hostname)
  } catch { return false }
}

function extension(bytes: Buffer): Extension | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (bytes.subarray(0, 8).equals(PNG)) return 'png'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  if (/^ftypavi[fs]$/.test(bytes.toString('latin1', 4, 12))) return 'avif'
  return null
}

function hasCode(error: unknown, code: string): boolean {
  return (error as NodeJS.ErrnoException)?.code === code
}

async function stat(file: string): Promise<Stats | null> {
  try { return await fs.lstat(file) } catch (error) {
    if (hasCode(error, 'ENOENT')) return null
    throw error
  }
}

/** root 来自本机设置；只允许在其下逐级创建固定结构，不能递归穿过中间链接。 */
async function imagePath(root: string, stem: string, create = false): Promise<string | null> {
  if (!path.isAbsolute(root) || typeof stem !== 'string' || !STEM.test(stem)) throw new Error('Invalid App Store image path')
  const parts = stem.split('/')
  const name = parts.pop()!
  let dir = path.resolve(root)
  for (const part of ['', ...parts]) {
    dir = path.join(dir, part)
    let entry = await stat(dir)
    if (!entry && create) {
      try { await fs.mkdir(dir, { recursive: !part }) } catch (error) {
        if (!hasCode(error, 'EEXIST')) throw error
      }
      entry = await stat(dir)
    }
    if (!entry) return null
    if (!entry.isDirectory()) throw new Error('Unsafe App Store image directory')
  }
  if (path.relative(await fs.realpath(root), await fs.realpath(dir)) !== parts.join(path.sep)) {
    throw new Error('App Store image outside collection')
  }
  return path.join(dir, name)
}

function sameFile(a: Stats, b: Stats | null): boolean {
  return !!b && b.isFile() && a.ino === b.ino && a.dev === b.dev && a.size === b.size && a.mtimeMs === b.mtimeMs
}

async function findImage(root: string, stem: string, headerOnly = false) {
  const base = await imagePath(root, stem)
  if (!base) return null
  for (const ext of Object.keys(TYPES) as Extension[]) {
    const file = `${base}.${ext}`
    const entry = await stat(file)
    if (!entry) continue
    if (!entry.isFile()) throw new Error('Unsafe App Store image file')
    if (!entry.size || entry.size > MAX_BYTES) continue
    const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0))
    try {
      if (!sameFile(entry, await handle.stat())) throw new Error('App Store image changed during open')
      const bytes = Buffer.allocUnsafe(headerOnly ? Math.min(12, entry.size) : entry.size)
      let offset = 0
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
        if (!bytesRead) throw new Error('Incomplete App Store image read')
        offset += bytesRead
      }
      if (!sameFile(entry, await handle.stat())) throw new Error('App Store image changed during read')
      if (extension(bytes) === ext) return { file, entry, ext, bytes }
    } finally { await handle.close() }
  }
  return null
}

/** 启动补齐和删除只校验文件头，不加载整张截图。 */
export async function hasAppImage(root: string, stem: string): Promise<boolean> {
  return !!await findImage(root, stem, true)
}

export async function readAppImage(root: string, stem: string): Promise<AppImageFile | null> {
  const image = await findImage(root, stem)
  return image && { bytes: image.bytes, mime: TYPES[image.ext] }
}

/** 同目录临时文件写完才发布；link 原子拒绝重名，rename 则可能替换用户文件。 */
async function saveImage(root: string, stem: string, bytes: Buffer, ext: Extension): Promise<boolean> {
  const base = await imagePath(root, stem, true)
  if (!base) throw new Error('Missing App Store image directory')
  const tmp = `${base}.${randomUUID()}.tmp`
  const handle = await fs.open(tmp, 'wx', 0o600)
  const ownsTemp = async () => await imagePath(root, stem) === base && sameFile(await handle.stat(), await stat(tmp))
  try {
    await handle.writeFile(bytes)
    if (!await ownsTemp()) throw new Error('App Store image temporary file changed')
    try {
      await fs.link(tmp, `${base}.${ext}`)
      return true
    } catch (error) {
      if (!hasCode(error, 'EEXIST')) throw error
      const existing = await findImage(root, stem)
      return !!existing && bytes.equals(existing.bytes)
    }
  } finally {
    try {
      if (await ownsTemp()) await fs.unlink(tmp)
    } finally { await handle.close() }
  }
}

async function download(url: string, fetchImpl: typeof fetch): Promise<Buffer> {
  if (!isAppImageUrl(url)) throw new Error('Invalid App Store image URL')
  const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(20_000) })
  const reader = response.body?.getReader()
  try {
    if (!reader || response.status !== 200 || response.redirected || (response.url && !isAppImageUrl(response.url))) {
      throw new Error(`Invalid App Store image response (${response.status})`)
    }
    if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('App Store image too large')
    const chunks: Uint8Array[] = []
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BYTES) throw new Error('App Store image too large')
      chunks.push(value)
    }
    return Buffer.concat(chunks, size)
  } catch (error) {
    void reader?.cancel().catch(() => {})
    throw error
  }
}

export async function ensureAppImage(root: string, stem: string, url: string, fetchImpl: typeof fetch = fetch): Promise<AppImageFile> {
  const cached = await readAppImage(root, stem)
  if (cached) return cached
  const bytes = await download(url, fetchImpl)
  const ext = extension(bytes)
  if (!ext) throw new Error('Unsupported App Store image format')
  if (!await saveImage(root, stem, bytes, ext)) throw new Error('App Store image name already in use')
  return { bytes, mime: TYPES[ext] }
}

export async function copyAppImage(fromRoot: string, toRoot: string, stem: string): Promise<boolean> {
  const image = await findImage(fromRoot, stem)
  if (!image) return false
  const existing = await findImage(toRoot, stem)
  if (existing) return existing.bytes.equals(image.bytes)
  return saveImage(toRoot, stem, image.bytes, image.ext)
}

export async function deleteAppImage(root: string, stem: string): Promise<void> {
  const image = await findImage(root, stem, true)
  if (!image || !await imagePath(root, stem)) return
  if (!sameFile(image.entry, await stat(image.file))) return
  try { await fs.unlink(image.file) } catch (error) {
    if (!hasCode(error, 'ENOENT')) throw error
  }
}
