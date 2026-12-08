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

/**
 * 图标内容的短指纹，用作 URL 版本号。
 *
 * 不能用 projects.updateTime：改项目名、绑知识库（setVaultRoot）都会更新它，
 * 那些改动跟图标无关，却会让所有界面重新取一遍图。用图标字节的指纹，
 * 只有图标真变了 URL 才变，缓存命中率最高。
 * 取 data URL 的尾部片段当指纹，不必解码整张图；base64 尾部是原始字节的
 * 直接映射，内容变则尾部必然变。
 */
function iconFingerprint(icon: string): string {
  let tail = ''
  for (let i = icon.length - 1; i >= 0 && tail.length < 48; i--) tail += icon[i]
  return `${icon.length.toString(36)}-${tail}`
}

/** 协议只认 base64 形式的 data URL（桌面端拖图与 MCP 都产这种） */
const isBase64DataUrl = (icon: string) => /^data:[^,]*;base64,/i.test(icon)

/** data URL → 供 <img> 用的图标 URL；没有图标时返回 undefined（界面回落到首字） */
export function projectIconUrl(id: string, icon: string | undefined): string | undefined {
  if (!icon) return undefined
  /* 已经是协议 URL（重复转换、或外部直接塞进来）原样返回，避免退化成「没有图标」 */
  if (icon.startsWith(`${ICON_SCHEME}:`)) return icon
  if (!icon.startsWith('data:')) return undefined
  /* URL-encoded 的 data URL（如 url-encoded SVG）不能被 decodeDataUrl 解出字节，
   * 走协议只会 404。这类图标总量极小，原样交给 <img> 还能显示，
   * 不要为了统一而让它变成破图。 */
  if (!isBase64DataUrl(icon)) return icon
  return `${ICON_SCHEME}://p/${encodeURIComponent(id)}?v=${encodeURIComponent(iconFingerprint(icon))}`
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
