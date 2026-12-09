/**
 * 知识库文件类型注册表：扩展名 → 文件种类 / 高亮语言 / 默认预览视图。
 * 主进程的 listDocuments、渲染层的阅读器与测试都从这里取结论；
 * 新增文件类型时只改这一张表（以及对应的高亮模块或自定义预览组件）。
 */

import type { VaultFileKind } from './models'
import type { TextLanguage } from './text-highlight/types'

export type VaultPreviewMode = 'markdown' | 'text' | 'page'

export interface VaultFileType {
  /** 稳定 id：测试、日志和后续按类型挂自定义渲染时使用 */
  id: string
  /** 小写扩展名，含点 */
  extensions: readonly string[]
  kind: VaultFileKind
  /** kind === 'text' 时必填 */
  language?: TextLanguage
  /** 打开文件时默认使用的视图 */
  preview?: VaultPreviewMode
  /** page 预览是否提供「源码」切换 */
  source?: boolean
}

const textType = (
  id: string,
  extensions: readonly string[],
  language: TextLanguage,
  preview: VaultPreviewMode = 'text',
): VaultFileType => ({ id, extensions, kind: 'text', language, preview })

export const VAULT_FILE_TYPES: readonly VaultFileType[] = [
  { id: 'markdown', extensions: ['.md'], kind: 'doc', preview: 'markdown' },

  textType('yaml', ['.yaml', '.yml'], 'yaml'),
  textType('json', ['.json', '.jsonc', '.json5', '.jsonl', '.ndjson'], 'json'),
  { ...textType('html', ['.html', '.htm', '.xhtml'], 'html', 'page'), source: true },
  textType('markup', ['.xml', '.vue', '.svelte'], 'html'),
  textType('css', ['.css', '.scss', '.less'], 'css'),
  textType('swift', ['.swift'], 'swift'),
  textType('javascript', ['.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx'], 'javascript'),
  textType('python', ['.py'], 'python'),
  textType('ruby', ['.rb'], 'ruby'),
  textType('shell', ['.sh', '.bash', '.zsh', '.fish'], 'shell'),
  textType('sql', ['.sql'], 'sql'),
  /* 数据库结构：知识库按扩展名路由到表结构 / ER 视图（PAGE_PREVIEWS.dbml）；源码高亮借 SQL */
  { ...textType('dbml', ['.dbml'], 'sql', 'page'), source: true },
  /* 接口文档：yaml/json 的文件名或正文命中 OpenAPI 特征时走接口视图（在 panel 里判定，不单列类型） */
  textType('clike', [
    '.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.m', '.mm',
    '.cs', '.java', '.kt', '.kts', '.go', '.rs', '.dart', '.scala', '.groovy', '.gradle', '.php',
  ], 'clike'),
  textType('toml', ['.toml'], 'toml'),
  textType('ini', ['.ini', '.conf', '.cfg', '.properties'], 'ini'),
  textType('text', ['.txt', '.log'], 'text'),

  // 二进制文档预览：不读文本，直接由 page 预览组件按 URL 取原始字节
  { id: 'pdf', extensions: ['.pdf'], kind: 'other', preview: 'page', source: false },
  { id: 'docx', extensions: ['.docx'], kind: 'other', preview: 'page', source: false },
  { id: 'xlsx', extensions: ['.xlsx', '.xls'], kind: 'other', preview: 'page', source: false },
  { id: 'pptx', extensions: ['.pptx'], kind: 'other', preview: 'page', source: false },

  {
    id: 'image',
    extensions: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.avif', '.heic', '.heif'],
    kind: 'image',
  },
  {
    id: 'video',
    extensions: ['.mp4', '.mov', '.m4v', '.webm', '.ogv', '.mkv'],
    kind: 'video',
  },
]

const EXTENSION_INDEX = new Map<string, VaultFileType>()
for (const type of VAULT_FILE_TYPES) {
  for (const ext of type.extensions) {
    if (!EXTENSION_INDEX.has(ext)) EXTENSION_INDEX.set(ext, type)
  }
}

/** 取路径的小写扩展名（含点）；没有扩展名时返回空串 */
export function extensionOfPath(value: string): string {
  const name = value.replace(/\\/g, '/').split('/').pop() ?? value
  const index = name.lastIndexOf('.')
  return index > 0 ? name.slice(index).toLowerCase() : ''
}

export function vaultFileTypeForExt(ext: string): VaultFileType | null {
  return EXTENSION_INDEX.get(ext.toLowerCase()) ?? null
}

export function vaultFileTypeForPath(path: string): VaultFileType | null {
  return vaultFileTypeForExt(extensionOfPath(path))
}

/** 未知扩展名按 other；图片 / 视频 / 文档 / 文本各自的 kind 由注册表决定 */
export function fileKindForExt(ext: string): VaultFileKind {
  return vaultFileTypeForExt(ext)?.kind ?? 'other'
}

export function isTextFileExt(ext: string): boolean {
  return vaultFileTypeForExt(ext)?.kind === 'text'
}

/** 按扩展名选高亮语言；非文本或未知类型退回 text（只做普通文本展示） */
export function textLanguage(ext: string): TextLanguage {
  return vaultFileTypeForExt(ext)?.language ?? 'text'
}

export function previewModeForPath(path: string): VaultPreviewMode | null {
  return vaultFileTypeForPath(path)?.preview ?? null
}

/** HTML 等可以渲染成网页的类型 */
export function isPagePreviewPath(path: string): boolean {
  return vaultFileTypeForPath(path)?.preview === 'page'
}
