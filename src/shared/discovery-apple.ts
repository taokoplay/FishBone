import type { DiscoveryItem } from './discovery'
import type { SavedAppChartEntry } from './saved-apps'

/** Adapt rule results for the native cards without turning search order into a chart rank. */
export function appleChartRow(item: DiscoveryItem, index: number): SavedAppChartEntry {
  const raw = item.raw ?? {}
  return {
    mapped: raw,
    appleId: item.id, rank: Number(raw.rank ?? index + 1), name: item.title, developer: item.author,
    iconUrl: item.iconUrl ?? '', genre: item.category ?? '', rating: Number(raw.rating ?? item.metric) || 0,
    ratingCount: Number(raw.ratingCount) || 0, price: Number(raw.price) || 0, priceText: String(raw.priceText ?? ''),
    releaseDate: String(raw.releaseDate ?? ''), storeUrl: item.url,
  }
}
