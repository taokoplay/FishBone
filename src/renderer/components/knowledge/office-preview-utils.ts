import { formatSize } from './format'

/** Office 预览要把整个文件读进内存解析，超过这个体积引导用默认应用打开 */
export const OFFICE_PREVIEW_MAX_BYTES = 50 * 1024 * 1024

export async function fetchPreviewBytes(url: string, maxBytes = OFFICE_PREVIEW_MAX_BYTES): Promise<ArrayBuffer> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`读取文件失败（HTTP ${response.status}）`)

  const length = Number(response.headers.get('content-length') || 0)
  if (length > maxBytes) {
    throw new Error(`文件 ${formatSize(length)}，超过应用内预览上限 ${formatSize(maxBytes)}，请用默认应用打开`)
  }

  const buffer = await response.arrayBuffer()
  if (buffer.byteLength > maxBytes) {
    throw new Error(`文件 ${formatSize(buffer.byteLength)}，超过应用内预览上限 ${formatSize(maxBytes)}，请用默认应用打开`)
  }
  return buffer
}

export function describePreviewError(cause: unknown): string {
  if (cause instanceof Error && cause.message) {
    if (/central directory|zip|corrupt|invalid/i.test(cause.message)) {
      return '文件解析失败：可能已损坏或不是有效的 Office 文档，请用默认应用打开'
    }
    if (/password|encrypted/i.test(cause.message)) {
      return '文件已加密，暂不支持预览，请用默认应用打开'
    }
    return cause.message
  }
  return '文件解析失败，请用默认应用打开'
}
