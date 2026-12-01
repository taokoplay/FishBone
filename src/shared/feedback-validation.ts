export const feedbackLimits = { minContent: 10, maxContent: 800, maxName: 32 } as const

export function feedbackIssue(content: string, name: string, email: string): string {
  const length = content.trim().length
  if (length < feedbackLimits.minContent) return `反馈内容还需 ${feedbackLimits.minContent - length} 个字符。`
  if (length > feedbackLimits.maxContent) return '反馈内容最多 800 个字符。'
  if (!name.trim() || name.trim().length > feedbackLimits.maxName) return '称呼需要 1–32 个字符。'
  if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return '请填写有效的邮箱地址。'
  return ''
}
