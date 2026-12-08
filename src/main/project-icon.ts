/**
 * 项目图标：数据库里存的是完整 data URL（PNG 常见 650KB），而列表一次返回
 * 14 个项目就有 2MB——MCP 每次写入都会触发界面重拉项目列表，这 2MB 里
 * 99% 是图标。
 *
 * 所以离开主进程时把 data URL 换成一个稳定 URL：`fishbone-icon://p/<id>?v=<版本>`。
 * `<img src>` 用法完全不变，Chromium 按 URL 缓存图片，后续渲染零 IPC。
 * 版本取项目的 updatedAt：改任何字段都会变，重取一次图标（很小概率、很小代价），
 * 换来的是不必额外存一列哈希。
 */

/** 与 app: / fishbone-media: 一样注册为特权 scheme，见 main.ts */
export const ICON_SCHEME = 'fishbone-icon'

/** data URL → 供 <img> 用的图标 URL；没有图标时返回 undefined（界面回落到首字） */
export function projectIconUrl(id: string, version: string, icon: string | undefined): string | undefined {
  if (!icon) return undefined
  /* 已经是 URL 形态（内存存储里可能存过），原样返回避免嵌套 */
  if (!icon.startsWith('data:')) return icon
  return `${ICON_SCHEME}://p/${encodeURIComponent(id)}?v=${encodeURIComponent(version)}`
}

/** 解析图标请求：`fishbone-icon://p/<id>?v=...` → projectId；其他路径返回 null */
export function parseIconRequest(requestUrl: string): string | null {
  try {
    const url = new URL(requestUrl)
    if (url.protocol !== `${ICON_SCHEME}:`) return null
    /* standard scheme 下 host 是 p，pathname 是 /<id> */
    if (url.hostname !== 'p') return null
    const id = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
    return id || null
  } catch {
    return null
  }
}

/** data URL → [mime, bytes]；不是合法 data URL 时返回 null */
export function decodeDataUrl(dataUrl: string): { mime: string; bytes: Buffer } | null {
  const matched = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl)
  if (!matched) return null
  try {
    return { mime: matched[1].toLowerCase(), bytes: Buffer.from(matched[2], 'base64') }
  } catch {
    return null
  }
}
