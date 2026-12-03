import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'

type Listener = (message: string) => void
const listeners = new Set<Listener>()

/** 全局轻提示：任意位置调用，由应用根部的 ToastHost 渲染 */
export function toast(message: string): void {
  for (const listener of listeners) listener(message)
}

export function ToastHost(): React.JSX.Element | null {
  const [items, setItems] = useState<Array<{ id: number; message: string }>>([])

  useEffect(() => {
    let seq = 0
    const listener: Listener = (message) => {
      const id = ++seq
      setItems((prev) => [...prev, { id, message }])
      window.setTimeout(() => {
        setItems((prev) => prev.filter((item) => item.id !== id))
      }, 2200)
    }
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }, [])

  if (items.length === 0) return null
  return createPortal(
    <div className="toast-stack" role="status" aria-live="polite">
      {items.map((item) => <div className="toast-item" key={item.id}>{item.message}</div>)}
    </div>,
    document.body,
  )
}
