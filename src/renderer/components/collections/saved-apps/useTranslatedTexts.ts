import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../../../use-locale'
import { toast } from '../../common/Toast'
import { savedAppsMessages as t } from '../../../messages/savedApps'
import { savedAppsError } from './helpers'

const EMPTY = new Map<string, string>()

/** 每次只提交一张评价卡的标题和正文。翻页时复用已处理的原文，同语言也只判断一次。 */
export function useTranslatedTexts(texts: string[], enabled: boolean, batchSize = 2) {
  const target = useLocale()
  const cache = useRef({ target, map: EMPTY })
  const [result, setResult] = useState(cache.current)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!enabled || !window.desktopApi?.savedApps?.translateTexts) {
      setBusy(false)
      return
    }
    let cancelled = false
    const unique = new Set(texts.filter(Boolean))
    const previous = cache.current.target === target ? cache.current.map : EMPTY
    const map = new Map([...previous].filter(([text]) => unique.has(text)))
    const todo = [...unique].filter((text) => !map.has(text))
    setBusy(todo.length > 0)

    async function translate() {
      for (let i = 0; i < todo.length; i += batchSize) {
        const batch = todo.slice(i, i + batchSize)
        const items = await window.desktopApi.savedApps.translateTexts(batch, target)
        if (cancelled) return
        for (const { text, translated } of items) map.set(text, translated || text)
        cache.current = { target, map: new Map(map) }
        setResult(cache.current)
      }
    }
    void translate().catch((error) => {
      if (!cancelled) toast(savedAppsError(error, t('translateFailed')))
    }).finally(() => {
      if (!cancelled) setBusy(false)
    })
    return () => { cancelled = true }
  }, [enabled, target, texts, batchSize])

  return { map: enabled && result.target === target ? result.map : EMPTY, busy: enabled && busy }
}

/** 取一条文本的展示文本：开启翻译且有译文时返回译文，否则返回原文。 */
export function pickTranslated(map: Map<string, string>, original: string, enabled: boolean): string {
  if (!enabled || !original) return original
  return map.get(original) ?? original
}
