import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'

const PREFIX = 'fishbone-media://discovery-icon/'
const HASH = /^[a-f0-9]{64}$/
const MAX_BYTES = 4 * 1024 * 1024
const EXTENSIONS = ['png', 'jpg', 'webp', 'gif', 'avif'] as const
type Extension = typeof EXTENSIONS[number]

const MIME: Record<Extension, string> = {
  png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
}

/** Remote icon URLs currently allowed by both the main cache and the renderer. */
export function isRemoteDiscoveryIcon(url: string): boolean {
  try {
    const parsed = new URL(url)
    const xhsCdn = parsed.hostname === 'xhscdn.com' || parsed.hostname.endsWith('.xhscdn.com')
    return parsed.protocol === 'https:' && !parsed.port && !parsed.username && !parsed.password &&
      (parsed.hostname === 'avatars.githubusercontent.com' || parsed.hostname.endsWith('.mzstatic.com') || xhsCdn)
  } catch { return false }
}

function signature(bytes: Buffer): Extension | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp'
  if (['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6))) return 'gif'
  if (bytes.length >= 12 && bytes.toString('latin1', 4, 8) === 'ftyp' && ['avif', 'avis'].includes(bytes.toString('latin1', 8, 12))) return 'avif'
  return null
}

async function download(url: string, fetchImpl: typeof fetch): Promise<{ bytes: Buffer; ext: Extension }> {
  if (!isRemoteDiscoveryIcon(url)) throw new Error('Invalid discovery icon URL')
  const response = await fetchImpl(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (response.status !== 200 || response.redirected) throw new Error('Invalid discovery icon response')
  if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Discovery icon too large')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Missing discovery icon body')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BYTES) throw new Error('Discovery icon too large')
      chunks.push(value)
    }
  } catch (error) {
    void reader.cancel().catch(() => {})
    throw error
  }
  const bytes = Buffer.concat(chunks, size)
  const ext = signature(bytes)
  if (!ext) throw new Error('Unsupported discovery icon format')
  return { bytes, ext }
}

/**
 * Local cache for discovery-item icons. URLs issued to the renderer carry only a content hash plus
 * the original public URL; the protocol handler checks both, reads from disk, and fetches lazily.
 */
export class DiscoveryIconCache {
  private readonly root: string
  private readonly fetchImpl: typeof fetch
  private readonly pending = new Map<string, Promise<{ bytes: Buffer; ext: Extension } | null>>()

  constructor(root: string, fetchImpl: typeof fetch = globalThis.fetch) {
    this.root = root
    this.fetchImpl = fetchImpl
  }

  private hash(url: string): string { return createHash('sha256').update(url).digest('hex') }

  localUrl(src: string): string {
    const url = src.trim()
    if (!isRemoteDiscoveryIcon(url)) return src
    return `${PREFIX}${this.hash(url)}?src=${Buffer.from(url, 'utf8').toString('base64url')}`
  }

  private async read(hash: string): Promise<{ bytes: Buffer; ext: Extension } | null> {
    for (const ext of EXTENSIONS) {
      try {
        const file = path.join(this.root, `${hash}.${ext}`)
        const bytes = await fs.readFile(file)
        if (bytes.byteLength > MAX_BYTES || signature(bytes) !== ext) continue
        return { bytes, ext }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    return null
  }

  private async write(hash: string, bytes: Buffer, ext: Extension): Promise<void> {
    await fs.mkdir(this.root, { recursive: true })
    const file = path.join(this.root, `${hash}.${ext}`)
    const temp = `${file}.${process.pid}.${Date.now()}.${randomUUID()}.tmp`
    await fs.writeFile(temp, bytes, { mode: 0o600 })
    try { await fs.rename(temp, file) }
    catch (error) { await fs.unlink(temp).catch(() => {}); throw error }
  }

  private load(hash: string, url: string): Promise<{ bytes: Buffer; ext: Extension } | null> {
    const existing = this.pending.get(hash)
    if (existing) return existing
    const task = (async () => {
      const cached = await this.read(hash)
      if (cached) return cached
      try {
        const image = await download(url, this.fetchImpl)
        await this.write(hash, image.bytes, image.ext)
        return image
      } catch { return null }
    })().finally(() => this.pending.delete(hash))
    this.pending.set(hash, task)
    return task
  }

  async response(url: URL): Promise<Response> {
    const miss = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } })
    try {
      if (url.protocol !== 'fishbone-media:' || url.hostname !== 'discovery-icon') return miss(404)
      const hash = url.pathname.slice(1)
      const encoded = url.searchParams.get('src')
      if (!HASH.test(hash) || !encoded) return miss(400)
      let source = ''
      try { source = Buffer.from(encoded, 'base64url').toString('utf8') } catch { /* invalid base64url */ }
      if (!isRemoteDiscoveryIcon(source) || this.localUrl(source) !== url.href) return miss(400)
      const image = await this.load(hash, source)
      if (!image) return miss(404)
      return new Response(image.bytes as BodyInit, { headers: {
        'Content-Type': MIME[image.ext], 'Cache-Control': 'public, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
      } })
    } catch { return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } }) }
  }
}
