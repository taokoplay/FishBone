import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdtemp, open, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ElectronHttpExecutor } from 'electron-updater/out/electronHttpExecutor'

const MIB = 1024 * 1024
const PART_BYTES = 8 * MIB
const WORKERS = 4
const IDLE_MS = 30_000
const RETRIES = 2

type DownloadOptions = Parameters<ElectronHttpExecutor['download']>[2]
type FetchRange = (url: URL, init: RequestInit) => Promise<Response>

class RangeUnavailable extends Error {}

/** 对同一 ZIP 发起独立范围请求。短读、瞬时 HTTP 错误和空闲超时可重试。 */
async function fetchPart(
  fetchRange: FetchRange, url: URL, start: number, end: number, total: number,
  signal: AbortSignal, consume?: (buffer: Uint8Array, position: number) => Promise<void>,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    const request = new AbortController()
    const requestSignal = AbortSignal.any([signal, request.signal])
    let timer: ReturnType<typeof setTimeout> | undefined
    const resetTimeout = () => {
      clearTimeout(timer)
      timer = setTimeout(() => request.abort(), IDLE_MS)
    }
    try {
      resetTimeout()
      const response = await fetchRange(url, {
        signal: requestSignal,
        headers: { Range: `bytes=${start}-${end}`, 'Accept-Encoding': 'identity' },
        credentials: 'omit',
      })
      if (response.status === 408 || response.status === 429 || response.status >= 500) {
        throw new Error(`Temporary response ${response.status}`)
      }
      const encoding = response.headers.get('content-encoding')
      if (response.status !== 206 || response.headers.get('content-range') !== `bytes ${start}-${end}/${total}`
        || (encoding && encoding !== 'identity') || !response.body) {
        throw new RangeUnavailable('Unexpected byte range response')
      }
      // 探测只需确认服务端支持范围，随后正式下载仍从字节 0 开始。
      if (!consume) return
      const reader = response.body.getReader()
      let position = start
      while (true) {
        resetTimeout()
        const { done, value } = await reader.read()
        if (done) break
        if (position + value.length > end + 1) throw new RangeUnavailable('Range exceeded expected length')
        await consume(value, position)
        position += value.length
      }
      if (position !== end + 1) throw new Error('Range ended early')
      return
    } catch (error) {
      if (signal.aborted || error instanceof RangeUnavailable || attempt >= RETRIES) throw error
    } finally {
      clearTimeout(timer)
      request.abort()
    }
  }
}

async function downloadInParts(
  fetchRange: FetchRange, url: URL, destination: string, size: number, sha512: string,
  options: DownloadOptions,
): Promise<void> {
  const abort = new AbortController()
  const cancel = () => abort.abort()
  const { cancellationToken, onProgress } = options
  cancellationToken.once('cancel', cancel)
  let temporaryDirectory: string | undefined
  try {
    if (cancellationToken.cancelled) cancel()
    await fetchPart(fetchRange, url, 0, 0, size, abort.signal)
    temporaryDirectory = await mkdtemp(join(dirname(destination), '.update-parts-'))
    const staging = join(temporaryDirectory, 'package.zip')
    const file = await open(staging, 'wx')
    const started = Date.now()
    let next = 0
    let transferred = 0
    function report(delta: number, verified = false) {
      transferred += delta
      onProgress?.({
        total: size, transferred, delta,
        percent: verified ? 100 : Math.min(99, 100 * transferred / size),
        bytesPerSecond: Math.round(transferred * 1000 / Math.max(1, Date.now() - started)),
      })
    }
    try {
      const workers = Array.from({ length: WORKERS }, async () => {
        try {
          while (next < size && !abort.signal.aborted) {
            const start = next
            next += PART_BYTES
            const end = Math.min(next, size) - 1
            await fetchPart(fetchRange, url, start, end, size, abort.signal, async (data, position) => {
              let written = 0
              while (written < data.length) {
                const result = await file.write(data, written, data.length - written, position + written)
                if (result.bytesWritten === 0) throw new RangeUnavailable('Cannot write update package')
                written += result.bytesWritten
              }
            })
            report(end - start + 1)
          }
        } catch (error) {
          abort.abort()
          throw error
        }
      })
      const results = await Promise.allSettled(workers)
      const failure = results.find(result => result.status === 'rejected')
      if (failure) throw failure.reason
      abort.signal.throwIfAborted()
      if ((await file.stat()).size !== size) throw new Error('Update size mismatch')
    } finally {
      await file.close()
    }
    const hash = createHash('sha512')
    for await (const chunk of createReadStream(staging, { signal: abort.signal })) hash.update(chunk)
    if (hash.digest('base64') !== sha512) throw new Error('Update checksum mismatch')
    abort.signal.throwIfAborted()
    await rename(staging, destination)
    report(0, true)
  } finally {
    cancellationToken.removeListener('cancel', cancel)
    if (temporaryDirectory) await rm(temporaryDirectory, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** 仅替换 MacUpdater 的整包 HTTP 下载。选架构、差分、缓存和安装仍由原更新器处理。 */
export function addMacParallelDownload(
  executor: Pick<ElectronHttpExecutor, 'download'>,
  fetchRange: FetchRange,
  findSize: (sha512: string) => number | undefined,
): void {
  const original = executor.download.bind(executor)
  executor.download = async (url, destination, options) => {
    const sha512 = options.sha512
    const size = sha512 ? findSize(sha512) : undefined
    const publicZip = url.origin === 'https://github.com' && url.pathname.startsWith('/taokoplay/FishBone/releases/download/')
      && url.pathname.toLowerCase().endsWith('.zip')
    const hasPrivateHeaders = Object.keys(options.headers ?? {}).some(header => /^(authorization|cookie|private-token)$/i.test(header))
    if (publicZip && !hasPrivateHeaders && !options.sha2 && sha512 && size && Number.isSafeInteger(size) && size >= PART_BYTES * 2
      && !options.cancellationToken.cancelled) {
      try {
        await downloadInParts(fetchRange, url, destination, size, sha512, options)
        return destination
      } catch {
        // 由原下载器再走一次完整传输与校验。已取消的令牌会让原下载器直接返回取消。
        if (!options.cancellationToken.cancelled) console.warn('[updater] 分片下载未完成，回退到普通下载')
      }
    }
    return original(url, destination, options)
  }
}
