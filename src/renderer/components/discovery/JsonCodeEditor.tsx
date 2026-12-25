import { useMemo, useRef, type KeyboardEvent } from 'react'
import { highlightTextLines } from '../../../shared/text-highlight'

export function JsonCodeEditor({ value, onChange, ariaLabel }: { value: string; onChange: (next: string) => void; ariaLabel: string }) {
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const lines = useMemo(() => value.split('\n'), [value])
  const tokens = useMemo(() => highlightTextLines(lines, 'json'), [lines])

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key !== 'Tab' || event.metaKey || event.ctrlKey || event.altKey) return
    event.preventDefault()
    const input = event.currentTarget
    const start = input.selectionStart
    const end = input.selectionEnd
    onChange(value.slice(0, start) + '  ' + value.slice(end))
    requestAnimationFrame(() => {
      const next = inputRef.current
      if (!next) return
      next.selectionStart = next.selectionEnd = start + 2
    })
  }

  return <div className="dr-json-editor">
    <div className="dr-json-sheet">
      <div className="dr-json-gutter" aria-hidden="true">
        {lines.map((_, index) => <div key={index}>{index + 1}</div>)}
      </div>
      <div className="dr-json-code">
        <pre className="dr-json-highlight" aria-hidden="true">
          {tokens.map((line, index) => <div key={index} className="dr-json-line">
            {line.length ? line.map((token, i) => token.kind === 'plain' ? <span key={i}>{token.text}</span> : <span key={i} className={`dr-jk-${token.kind}`}>{token.text}</span>) : '\u200b'}
          </div>)}
        </pre>
        <textarea ref={inputRef} className="dr-json-input" aria-label={ariaLabel} value={value} spellCheck={false} wrap="off"
          onChange={event => onChange(event.target.value)} onKeyDown={handleKeyDown} />
      </div>
    </div>
  </div>
}
