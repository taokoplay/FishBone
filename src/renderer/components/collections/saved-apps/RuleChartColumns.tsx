import type { ReactNode } from 'react'
import type { DiscoveryPage, DiscoveryPageColumn, DiscoveryParser } from '../../../../shared/discovery'
import type { SavedAppChartEntry, SavedAppSummary } from '../../../../shared/saved-apps'
import { getLocale } from '../../../i18n'
import { discoveryBrowserT as browser } from '../../../messages/discoveryBrowser'
import { savedAppsMessages as t } from '../../../messages/savedApps'
import { formatCount, formatRating, genreLabel, priceLabel, relativeTime, summaryUpdatedAt } from './helpers'
import { SaIcon } from './icons'
import '../../discovery/apple.css'

interface Column { field: string; label: string; width: string }

export function appColumns(columns: DiscoveryPageColumn[], saved: boolean, parser?: DiscoveryParser): Column[] {
  const english = getLocale() === 'en'
  const labels: Record<string, string> = {
    title: t('colApp'), category: t('colCategory'), rank: t('colRank'), price: t('colPrice'), rating: t('colRating'),
    tags: t('tags'), metric: browser('metric'), updatedAt: t('colUpdated'), actions: saved ? browser('actions') : t('colSaved'),
  }
  const widths: Record<string, string> = {
    title: 'minmax(190px, 1fr)', rank: '38px', category: '88px', rating: '106px', price: '64px', actions: saved ? '56px' : '82px',
  }
  return columns.map(({ field, label, labelEn }) => {
    const name = (english && labelEn) || label || labels[field] || parser?.fields.find(f => f.key === field)?.label || field
    return { field, label: name, width: widths[field] ?? 'minmax(100px, 0.45fr)' }
  })
}

// One column contract for the header, skeleton, table and card layouts.
export function AppResults({ columns, layout, label, loading, saved, ranked, children }: {
  columns: Column[]; layout: DiscoveryPage['layout']; label: string; loading?: boolean; saved?: boolean; ranked?: boolean
  children?: ReactNode
}) {
  const base = saved ? 'sa-saved' : 'sa-rank'
  const tracks = columns.map(column => column.width)
  if (!saved) tracks.unshift('18px')
  return (
    <div className={`${base}-list sa-results${saved || ranked ? '' : ' sa-unranked'}`} data-layout={layout}
      aria-label={label} aria-busy={loading} role={loading ? 'status' : 'list'}
      style={layout === 'list' ? { gridTemplateColumns: `3px ${tracks.join(' ')} 3px` } : undefined}>
      {layout === 'list' && <div className={`${base}-head`} aria-hidden="true">
        {!saved && <span />}
        {columns.map(col => <span key={col.field} data-field={col.field} title={col.label}>{col.label}</span>)}
      </div>}
      {loading ? Array.from({ length: saved ? 5 : 8 }, (_, i) => (
        <div key={i} className={`${base}-row sa-skel-row`}>
          {!saved && <span className="sa-skel sa-skel-cbx" />}
          {columns.map(({ field }) => field === 'title' ? (
            <div key={field} className="sa-result-title">
              <span className="sa-skel sa-skel-icon" />
              <span className="sa-skel-col"><span className="sa-skel sa-skel-name" /><span className="sa-skel sa-skel-dev" /></span>
            </div>
          ) : <span key={field} className="sa-skel sa-skel-cat" />)}
        </div>
      )) : children}
    </div>
  )
}

function text(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'string') return value.trim()
  if (Array.isArray(value)) return value.map(text).filter(Boolean).join(', ')
  return value ? JSON.stringify(value).slice(0, 512) : ''
}

// The native store exposes summaries for saved apps and parsed fields for online results.
export function RuleChartColumns({ columns, app, saved, title, actions }: {
  columns: Column[]; app: SavedAppChartEntry | SavedAppSummary; saved?: SavedAppSummary; title: ReactNode; actions: ReactNode
}) {
  const summary = 'primaryGenre' in app ? app : saved
  const entry = 'rank' in app ? app : undefined
  const data = entry?.mapped
  function cell(field: string) {
    switch (field) {
      case 'title': return <div className="sa-result-title">{title}</div>
      case 'actions': return actions
      case 'rank': return entry && entry.rank > 0 ? (
        <span className={`sa-rank-no${entry.rank <= 3 ? ' top' : ''}`}>{entry.rank}</span>
      ) : null
      case 'category': {
        const label = genreLabel(entry?.genre || summary?.primaryGenre || '')
        return label && <span className="sa-rank-cat" title={label}>{label}</span>
      }
      case 'rating': return app.rating > 0 && (
        <span className="sa-rank-rating">
          <span className="sa-star"><SaIcon name="star" size={11} /></span>{formatRating(app.rating)}
          {app.ratingCount > 0 && <span className="sa-rank-count">({formatCount(app.ratingCount)})</span>}
        </span>
      )
      case 'price': {
        const missingPrice = data ? !text(data.price) : !entry && !summary?.storefronts?.length
        if (missingPrice && !app.priceText) return null
        const value = missingPrice ? app.priceText : priceLabel(app.price, app.priceText)
        return <span className="sa-rank-price" title={value}>{value}</span>
      }
      case 'tags': return text(summary?.tags?.length ? summary.tags : data?.tags)
      case 'metric': return text(data?.metric) || (app.rating > 0 && formatRating(app.rating))
      case 'updatedAt': return relativeTime(text(data?.updatedAt) || (summary && summaryUpdatedAt(summary)))
      default: {
        const native: Record<string, unknown> = { id: app.appleId, author: app.developer, url: entry?.storeUrl,
          version: summary?.version, bundleId: summary?.bundleId, ratingCount: app.ratingCount, releaseDate: entry?.releaseDate }
        const value = text(data && Object.hasOwn(data, field) ? data[field] : native[field])
        return value && <span title={value}>{value}</span>
      }
    }
  }
  return columns.map(({ field, label }) => (
    <div key={field} className="sa-result-cell" data-field={field} data-label={label}>
      {cell(field) || <span className="sa-muted">—</span>}
    </div>
  ))
}
