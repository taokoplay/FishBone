import { createContext, useContext } from 'react'

export type DiscoveryCacheState = 'checking' | 'ready' | 'caching' | 'cached' | 'failed'

export interface DiscoveryCacheView {
  key: string
  state: DiscoveryCacheState
  percent: number
}

export interface DiscoveryCacheActions {
  key: string
  start(): void
  open(): void
}

export interface DiscoveryCacheHost {
  view: DiscoveryCacheView | null
  report(key: string, view: DiscoveryCacheView | null): void
  actions: { current: DiscoveryCacheActions | null }
}

export const DiscoveryCacheContext = createContext<DiscoveryCacheHost | null>(null)

export function useDiscoveryCacheHost(): DiscoveryCacheHost | null {
  return useContext(DiscoveryCacheContext)
}
