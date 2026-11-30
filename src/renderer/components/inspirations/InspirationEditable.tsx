import { useEffect, useRef, useState, type MutableRefObject, type ReactNode, forwardRef, useImperativeHandle } from 'react'

/** 正文 #标签 转为带高亮 span 的 HTML */
export function highlightHtml(text: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const parts: Array<{ t: string; tag: boolean }> = []
  const re = /#[^\s#.,，。;；!！?？]+/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push({ t: text.slice(last, m.index), tag: false })
    parts.push({ t: m[0], tag: true })
    last = m.index + m[0].length
  }
  if (last < text.length) parts.push({ t: text.slice(last), tag: false })
  return parts.map((p) => (p.tag ? `<span class="ins-tag-hl">${esc(p.t)}</span>` : esc(p.t))).join('')
}

export function hasOpenHashDraft(text: string, caret: number): boolean {
  return /#[^\s#]*$/.test(text.slice(0, caret))
}

function readCaretOffset(el: HTMLElement): number {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0 || !el.contains(sel.anchorNode)) return 0
  const range = sel.getRangeAt(0)
  const pre = range.cloneRange()
  pre.selectNodeContents(el)
  pre.setEnd(range.endContainer, range.endOffset)
  return pre.toString().length
}

function restoreCaretOffset(el: HTMLElement, offset: number): void {
  if (offset <= 0) {
    const r = document.createRange()
    r.selectNodeContents(el)
    r.collapse(true)
    const s = window.getSelection()
    s?.removeAllRanges()
    s?.addRange(r)
    return
  }
  /* 收集文本节点，找到严格越过 offset 的插入点（避免落在高亮 span 内部末尾——否则后续输入会进入 span 被染色） */
  const texts: Text[] = []
  const collect = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) texts.push(node as Text)
    for (const child of Array.from(node.childNodes)) collect(child)
  }
  collect(el)
  let cur = 0
  for (const t of texts) {
    const len = t.textContent?.length ?? 0
    if (cur + len > offset) {
      const r = document.createRange()
      r.setStart(t, offset - cur)
      r.collapse(true)
      const s = window.getSelection()
      s?.removeAllRanges()
      s?.addRange(r)
      return
    }
    cur += len
  }
  /* offset 等于总长：光标放整个内容末尾（元素级，不进入任何 span） */
  const r = document.createRange()
  r.selectNodeContents(el)
  r.collapse(false)
  const s = window.getSelection()
  s?.removeAllRanges()
  s?.addRange(r)
}

export interface InspirationEditableHandle {
  /** 点选候选：替换光标前最近的未闭合 #（无则追加到末尾） */
  pickTag(tag: string): void
  focus(): void
  /** 清空内容 */
  clear(): void
}

interface Props {
  /** 受控文本（DOM 为渲染源，外部 text 变化时自动同步 DOM） */
  text: string
  onTextChange(text: string): void
  placeholder: string
  /** 编辑区最小高度（px） */
  minHeight: number
  /** 中文输入法组字标记（组字期间跳过高亮重设） */
  composingRef: MutableRefObject<boolean>
  /** 输入 # 触发：query = # 后草稿（外部据此弹出标签菜单） */
  onHashTrigger(query: string): void
  /** 菜单打开期间的输入（外部更新过滤/关闭菜单） */
  onMenuInput?(query: string): void
  /** 点选候选回调（组件内已完成 # 草稿替换） */
  onTagPicked?(tag: string): void
  /** 菜单锚点（组件渲染光标处的零尺寸 span，外部 Popover 挂锚） */
  menuAnchorRef: MutableRefObject<HTMLSpanElement | null>
  /** Enter（无 Shift）提交回调；未传时 Enter 换行 */
  onSubmit?(): void
  /** Enter 拦截：返回 true 表示已处理（如选中菜单候选），组件不再插换行/提交 */
  onEnterIntercept?(): boolean
  /** 菜单键盘导航：ArrowUp/Down/Enter 等返回 true 表示已处理（组件不再处理该键） */
  onNavigationKeys?(e: React.KeyboardEvent<HTMLDivElement>): boolean
  /** true = Enter 提交 / Shift+Enter 换行；false = Enter 换行 / ⌘+Enter 提交（默认 false） */
  enterToSend?: boolean
  className?: string
  children?: ReactNode
}

/** 灵感富文本输入框（随手发与编辑抽屉共用）：contentEditable + #标签 蓝色高亮 + # 弹出菜单 */
export const InspirationEditable = forwardRef<InspirationEditableHandle, Props>(function InspirationEditable(
  { text, onTextChange, placeholder, minHeight, composingRef, onHashTrigger, onMenuInput, onTagPicked, menuAnchorRef, onSubmit, enterToSend = false, onEnterIntercept, onNavigationKeys, className, children },
  ref,
) {
  const editRef = useRef<HTMLDivElement>(null)
  const prevTextRef = useRef('')
  const [anchor, setAnchor] = useState<{ top: number; left: number } | null>(null)

  /* 外部 text 变化 → 同步 DOM（保持光标；组字期间跳过） */
  useEffect(() => {
    const el = editRef.current
    if (!el) return
    if ((el.textContent ?? '') === text) return
    if (composingRef.current) return
    const offset = readCaretOffset(el)
    el.innerHTML = text ? highlightHtml(text) : ''
    restoreCaretOffset(el, offset)
    prevTextRef.current = text
  }, [text, composingRef])

  const handleInput = () => {
    const el = editRef.current
    if (!el) return
    const text = el.textContent ?? ''
    const caret = readCaretOffset(el)
    const typingHash = text.endsWith('#') && prevTextRef.current === text.slice(0, -1)
    if (typingHash) {
      const sel = window.getSelection()
      if (sel && sel.rangeCount > 0) {
        const rect = sel.getRangeAt(0).getBoundingClientRect()
        const rootRect = el.getBoundingClientRect()
        setAnchor({ top: rect.bottom - rootRect.top + 4, left: rect.left - rootRect.left })
      }
      onHashTrigger('')
      onTextChange(text)
      prevTextRef.current = text
      return
    }
    const hashAt = text.slice(0, caret).lastIndexOf('#')
    const query = hashAt >= 0 && !/\s/.test(text.slice(hashAt + 1, caret)) ? text.slice(hashAt + 1, caret) : ''
    /* query 为空 = 标签已被空格/换行结束 → 外部据此关闭菜单 */
    onMenuInput?.(query)
    prevTextRef.current = text
    onTextChange(text)
  }

  useImperativeHandle(ref, () => ({
    pickTag(tag: string) {
      const el = editRef.current
      if (!el) return
      const full = el.textContent ?? ''
      const caret = readCaretOffset(el)
      const before = full.slice(0, caret)
      const hashAt = before.lastIndexOf('#')
      const useReplace = hashAt >= 0 && !/\s/.test(before.slice(hashAt + 1))
      const next = useReplace
        ? `${full.slice(0, hashAt)}#${tag} ${full.slice(caret)}`
        : `${full.slice(0, caret)}#${tag} ${full.slice(caret)}`
      el.innerHTML = highlightHtml(next)
      restoreCaretOffset(el, (useReplace ? hashAt : caret) + `#${tag} `.length)
      prevTextRef.current = next
      onTextChange(next)
      onTagPicked?.(tag)
    },
    focus() {
      const el = editRef.current
      if (!el) return
      el.focus()
      /* 光标默认落在文本末尾（打开抽屉时继续上次输入位置） */
      const range = document.createRange()
      range.selectNodeContents(el)
      range.collapse(false)
      const selection = window.getSelection()
      if (selection) {
        selection.removeAllRanges()
        selection.addRange(range)
      }
    },
    clear() {
      const el = editRef.current
      if (!el) return
      el.innerHTML = ''
      prevTextRef.current = ''
      onTextChange('')
    },
  }))

  return (
    <div className={`ins-editable-root${className ? ` ${className}` : ''}`} style={{ minHeight }}>
      <span ref={menuAnchorRef} className="tag-anchor" style={{ top: anchor?.top ?? -9999, left: anchor?.left ?? -9999 }} />
      <div
        ref={editRef}
        className="ins-editable"
        contentEditable
        suppressContentEditableWarning
        data-placeholder={placeholder}
        onInput={handleInput}
        onCompositionStart={() => { composingRef.current = true }}
        onCompositionEnd={() => { composingRef.current = false; handleInput() }}
        onCut={() => setTimeout(handleInput, 0)}
        onPaste={(e) => { e.preventDefault(); const t = e.clipboardData.getData('text/plain'); if (t) document.execCommand('insertText', false, t) }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (onNavigationKeys?.(e)) { e.preventDefault(); return }
          if (e.key !== 'Enter') return
          if (onEnterIntercept?.()) { e.preventDefault(); return }
          const send = enterToSend ? !e.shiftKey : (e.metaKey || e.ctrlKey)
          if (send) {
            e.preventDefault()
            onSubmit?.()
            return
          }
          if (!enterToSend) {
            e.preventDefault()
            /* 确定性换行：按光标偏移拆分文本重新解析（标签被截断时每行独立判断高亮） */
            const el = editRef.current
            if (el) {
              const offset = readCaretOffset(el)
              const full = el.textContent ?? ''
              const next = full.slice(0, offset) + '\n' + full.slice(offset)
              el.innerHTML = highlightHtml(next)
              restoreCaretOffset(el, offset + 1)
              onTextChange(next)
              prevTextRef.current = next
            }
          }
        }}
      />
      {children}
    </div>
  )
})
