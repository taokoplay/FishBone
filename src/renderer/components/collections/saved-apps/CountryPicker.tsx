import { useEffect, useMemo, useRef, useState } from 'react'
import { Popover } from '../../common/Popover'
import { APP_STORE_PINNED_COUNTRIES, APP_STORE_STOREFRONTS } from '../../../../shared/appstore-storefronts'
import { useLocale } from '../../../use-locale'
import { savedAppsMessages as t } from '../../../messages/savedApps'
import { countryFlag, countryName } from './helpers'
import { SaIcon } from './icons'

function decodeName(value: string): string {
  return value.replace(/&#39;/g, "'").replace(/&amp;/g, '&')
}

/** 175 个 storefront 的可搜索选择器：置顶常用市场，支持中文 / 英文 / 代码匹配。 */
export function CountryPicker({ open, anchor, selected, attempted, onSelect, onClose, width = 300 }: {
  open: boolean
  anchor: HTMLElement | null
  selected?: string
  /** 详情里已抓取的国家：列表里给「已抓取」小标 */
  attempted?: string[]
  onSelect: (code: string) => void
  onClose: () => void
  width?: number
}) {
  useLocale()
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) { setQuery(''); return }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 20)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const pinned = useMemo(() => APP_STORE_PINNED_COUNTRIES.map((code) => APP_STORE_STOREFRONTS.find((item) => item.code === code)).filter(Boolean), [])
  const pinnedSet = useMemo(() => new Set<string>(APP_STORE_PINNED_COUNTRIES), [])

  const q = query.trim().toLowerCase()
  const matches = useMemo(() => {
    if (!q) return null
    return APP_STORE_STOREFRONTS.filter((item) =>
      item.code.includes(q)
      || item.zh.toLowerCase().includes(q)
      || item.en.toLowerCase().includes(q)
      || decodeName(item.en).toLowerCase().includes(q)
      || countryName(item.code).toLowerCase().includes(q))
  }, [q])

  const attemptedSet = useMemo(() => new Set(attempted ?? []), [attempted])

  const renderItem = (code: string) => {
    const active = code === selected
    const fetched = attemptedSet.has(code)
    return (
      <button
        key={code}
        type="button"
        role="option"
        aria-selected={active}
        className={`sa-country-item${active ? ' active' : ''}`}
        onClick={() => { onSelect(code); onClose() }}
      >
        <span className="sa-country-item-flag" aria-hidden="true">{countryFlag(code)}</span>
        <span className="sa-country-item-name">{countryName(code)}</span>
        {fetched && <span className="sa-country-item-tag">{t('countryChipAvailable')}</span>}
        <span className="sa-country-item-code">{code.toUpperCase()}</span>
        {active && <span className="sa-country-item-check"><SaIcon name="check" size={12} /></span>}
      </button>
    )
  }

  return (
    <Popover
      open={open}
      anchor={anchor}
      onOutsideClick={onClose}
      width={width}
      maxHeight={430}
      estimatedHeight={430}
      className="sa-pop-layer sa-country-layer"
    >
      <div className="sa-country-pop" onClick={(event) => event.stopPropagation()}>
        <div className="sa-pop-search">
          <SaIcon name="search" size={14} />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('countrySearchPlaceholder')}
            aria-label={t('countrySearchPlaceholder')}
            autoComplete="off"
            spellCheck={false}
          />
        </div>
        <div className="sa-country-list" role="listbox" aria-label={t('chooseCountry')}>
          {matches ? (
            matches.length === 0
              ? <div className="sa-pop-empty">{t('noCountryMatches')}</div>
              : matches.map((item) => renderItem(item.code))
          ) : (
            <>
              <div className="sa-country-group">{t('pinnedCountries')}</div>
              {pinned.map((item) => item && renderItem(item.code))}
              <div className="sa-country-group">{t('allCountries')}</div>
              {APP_STORE_STOREFRONTS.filter((item) => !pinnedSet.has(item.code)).map((item) => renderItem(item.code))}
            </>
          )}
        </div>
      </div>
    </Popover>
  )
}
