import { useEffect, useMemo, useRef, useState } from 'react'
import type { DiscoveryQuery } from '../../../../shared/discovery'
import { discoveryPageRequest } from '../../../../shared/discovery-page'
import { appleChartRow } from '../../../../shared/discovery-apple'
import type { SavedAppChartEntry, SavedAppChartResult, SavedAppChartType } from '../../../../shared/saved-apps'
import { savedAppsMessages as t } from '../../../messages/savedApps'
import { toast } from '../../common/Toast'
import { savedAppsError } from './helpers'
import type { RankingOptions } from './RankingView'

interface Page {
  entries: SavedAppChartEntry[]
  fetchedAt?: string
  source?: string
  fromCache?: boolean
}

// Only the standalone, non-discovery panel uses the native chart cache.
const chartCache = new Map<string, SavedAppChartResult>()

export function useRuleSearch(options: RankingOptions | undefined, country: string, storedChart: SavedAppChartType) {
  const [input, setInput] = useState('')
  const [submitted, setSubmitted] = useState('')
  const [composing, setComposing] = useState(false)
  const rule = options?.rule
  const canSearch = !!rule && !!options?.page.toolbar.includes('search') && discoveryPageRequest(rule, rule.searchRequest)
  const keyword = canSearch ? input.trim() : ''
  const waiting = canSearch && (composing || (!!keyword && submitted !== keyword))
  const enabled = !options || !!options.active || !!keyword
  const [page, setPage] = useState<{ key: string; data?: Page; error?: string; refreshing?: boolean }>()
  const pending = useRef('')
  const [lastList, setLastList] = useState<{ key: string; data: Page }>()

  useEffect(() => {
    if (!keyword || composing) { setSubmitted(''); return }
    if (keyword === submitted) return
    const timer = window.setTimeout(() => setSubmitted(keyword), 300)
    return () => window.clearTimeout(timer)
  }, [keyword, submitted, composing])

  useEffect(() => {
    if (!canSearch) setInput('')
  }, [canSearch, country, storedChart])

  const request: DiscoveryQuery | undefined = options && {
    source: options.rule.id, params: options.params, ...(options.countryParam && { country }),
    ...(keyword ? { kind: 'search', keyword } as const : {
      kind: 'list', chart: options.active?.definition.label, category: options.category?.label,
    } as const),
  }
  // A saved-app notification recreates rule and query objects. Reload only on an actual rule/parameter change.
  const revision = useMemo(() => rule && JSON.stringify([
    rule.id, rule.version, rule.apiDomain, rule.params, rule.map, rule.parser, rule.request, rule.searchRequest,
    rule.charts, rule.categories,
  ]), [rule])
  const key = request ? revision + JSON.stringify(request) : `${country}:${storedChart}`
  const current = page?.key === key && !waiting ? page : undefined
  const previous = !keyword && lastList?.key === key ? lastList.data : undefined
  const result = current?.data ?? previous ?? (!options ? chartCache.get(key) : undefined)

  function cancel() {
    const id = pending.current
    pending.current = ''
    if (id && options) void window.desktopApi?.discovery?.cancel?.(id).catch(() => {})
  }

  async function load(force = false) {
    if (!enabled || waiting) return
    cancel()
    const requestId = crypto.randomUUID()
    pending.current = requestId
    setPage({ key, data: result, refreshing: force })
    try {
      let data: Page
      if (options && request) {
        const response = await options.query({ ...request, force, requestId })
        if (pending.current !== requestId) return
        data = {
          entries: response.items.map((item, index) => ({
            ...appleChartRow(item, index),
            mapped: {
              ...item.raw, id: item.id, title: item.title, author: item.author, url: item.url,
              metric: item.metric ?? item.raw?.metric, version: item.version ?? item.raw?.version,
              updatedAt: item.updatedAt ?? item.raw?.updatedAt, tags: item.tags ?? item.raw?.tags,
              ...Object.fromEntries((item.extra ?? []).map(field => [field.key, field.value])),
            },
          })),
          source: response.status, fetchedAt: response.fetchedAt, fromCache: response.cached,
        }
        if (!keyword) setLastList({ key, data })
      } else {
        const api = window.desktopApi?.savedApps
        if (!api) throw new Error(t('chartError'))
        const chart = await api.chart(country, storedChart, force ? { force: true } : undefined)
        if (pending.current !== requestId) return
        chartCache.set(key, chart)
        data = chart
      }
      setPage({ key, data })
    } catch (error) {
      if (pending.current !== requestId) return
      const message = savedAppsError(error, t(keyword ? 'searchFailed' : 'chartError'))
      setPage({ key, data: result, error: message })
      if (force) toast(message)
    } finally {
      if (pending.current === requestId) pending.current = ''
    }
  }

  useEffect(() => {
    if (!waiting && enabled) {
      if (previous) setPage({ key, data: previous })
      else void load()
    }
    return cancel
  }, [key, waiting, enabled])

  return {
    input, setInput, composing, setComposing, submit: () => setSubmitted(keyword), keyword, canSearch, enabled, key,
    result, error: current?.error, loading: !result && !current?.error, refreshing: current?.refreshing,
    refresh: () => void load(true),
  }
}
