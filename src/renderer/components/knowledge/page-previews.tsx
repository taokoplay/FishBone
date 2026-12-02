import type { ComponentType } from 'react'
import type { VaultFileType } from '../../../shared/file-types'
import { HtmlPreview } from './HtmlPreview'

export interface PagePreviewProps {
  path: string
  content: string
  /** fishbone-preview:// URL；不需要协议的预览组件可以忽略 */
  url: string
  error: string
}

export interface PagePreviewDefinition {
  /** 对应 shared/file-types.ts 里的 type id */
  id: string
  Component: ComponentType<PagePreviewProps>
  /** 视图切换按钮文案 */
  pageLabel?: string
  sourceLabel?: string
  /** 是否需要向主进程要 fishbone-preview:// URL，默认需要 */
  needsPreviewUrl?: boolean
}

export const PAGE_PREVIEWS: Record<string, PagePreviewDefinition> = {
  html: {
    id: 'html',
    Component: HtmlPreview,
    pageLabel: '网页',
    sourceLabel: '源码',
    needsPreviewUrl: true,
  },
}

/** 只有 file-types 里声明 preview: 'page' 且注册了组件时才走网页/预览视图 */
export function pagePreviewForType(type: VaultFileType | null): PagePreviewDefinition | null {
  if (!type || type.preview !== 'page') return null
  return PAGE_PREVIEWS[type.id] ?? null
}
