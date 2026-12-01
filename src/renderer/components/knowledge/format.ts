/** 取路径最后一段（同时兼容 Windows `\` 与 POSIX `/`） */
export const baseName = (value: string): string => {
  const trimmed = value.replace(/[\\/]+$/, '')
  return trimmed.split(/[\\/]/).pop() || value
}

/** 知识库页面用到的日期与体积格式化 */
export const day = (iso?: string) => (iso ? new Date(iso).toLocaleDateString('zh-CN') : '—')

export const formatSize = (bytes?: number): string => {
  if (!bytes || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
