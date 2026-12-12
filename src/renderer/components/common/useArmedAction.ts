import { useEffect, useState } from 'react'

/**
 * 菜单里危险操作的两步确认：第一次点击只进入确认态（文案换成「确认删除」），第二次才执行。
 *
 * - resetKey 变化（换目标、关闭菜单）时自动回到未确认，避免下次打开还是确认态
 * - confirm(key) 返回 true 表示这次点击应当真正执行
 *
 * RowMenu、Dropdown、ContextMenu 里的删除项共用这一份逻辑。
 */
export function useArmedAction(resetKey?: unknown) {
  const [armedKey, setArmedKey] = useState<string | null>(null)

  useEffect(() => { setArmedKey(null) }, [resetKey])

  return {
    armedKey,
    confirm(key: string) {
      if (armedKey === key) {
        setArmedKey(null)
        return true
      }
      setArmedKey(key)
      return false
    },
    reset() { setArmedKey(null) },
  }
}
