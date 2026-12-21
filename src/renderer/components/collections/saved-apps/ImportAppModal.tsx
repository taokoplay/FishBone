import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocale } from '../../../use-locale'
import { savedAppsMessages as t } from '../../../messages/savedApps'
import { Modal } from '../../Modal'
import { toast } from '../../common/Toast'
import { APP_STORE_PINNED_COUNTRIES } from '../../../../shared/appstore-storefronts'
import type {
  SavedAppImportItem, SavedAppLinkPreview, SavedAppSearchResult, SavedAppSummary,
} from '../../../../shared/saved-apps'
import { AppIcon } from './AppIcon'
import {
  countryFlag, countryName, formatCount, formatRating, genreLabel, linkErrorText, priceLabel,
  savedAppsError,
} from './helpers'
import { SaIcon, SaSpinner } from './icons'

const EXAMPLE_LINKS = [
  'https://apps.apple.com/us/app/muse-from-meta/id6760173601',
  'https://apps.apple.com/cn/app/id6466733523',
  'https://apps.apple.com/jp/app/claude/id6473753684',
  'https://apps.apple.com/us/app/anki/id373493387',
  'not a link',
]

type ImportTab = 'link' | 'search'

/** 导入 App：粘贴链接 / App ID（300ms 预览校验）或搜索 App Store（350ms 搜索）。 */
export function ImportAppModal({ defaultCountry, saved, onClose, onImported, onViewSaved }: {
  defaultCountry: string
  saved: SavedAppSummary[]
  onClose: () => void
  onImported: () => Promise<void> | void
  onViewSaved: () => void
}) {
  useLocale()
  const [tab, setTab] = useState<ImportTab>('link')
  const [linkText, setLinkText] = useState('')
  const [previews, setPreviews] = useState<SavedAppLinkPreview[] | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  const [searchCountry, setSearchCountry] = useState(defaultCountry)
  const [searchQuery, setSearchQuery] = useState('')
  const [results, setResults] = useState<SavedAppSearchResult[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [addingId, setAddingId] = useState<string | null>(null)

  const linkSeqRef = useRef(0)
  const searchSeqRef = useRef(0)
  const linkInputRef = useRef<HTMLTextAreaElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const savedAppleIds = useMemo(() => new Set(saved.map((app) => app.appleId)), [saved])

  const focusTab = (next: ImportTab) => {
    setTab(next)
    window.setTimeout(() => {
      if (next === 'link') linkInputRef.current?.focus()
      else searchInputRef.current?.focus()
    }, 30)
  }

  useEffect(() => {
    window.setTimeout(() => linkInputRef.current?.focus(), 30)
  }, [])

  /* 链接 / App ID：输入停顿 300ms 后调 previewLinks 批量校验。 */
  useEffect(() => {
    const text = linkText.trim()
    if (!text) {
      setPreviews(null)
      setPreviewing(false)
      setPreviewError(null)
      return
    }
    setPreviewing(true)
    setPreviewError(null)
    const seq = ++linkSeqRef.current
    const timer = window.setTimeout(() => {
      const api = window.desktopApi?.savedApps
      if (!api) { setPreviewError(t('previewFailed')); setPreviewing(false); return }
      api.previewLinks(linkText, defaultCountry)
        .then((list) => {
          if (seq !== linkSeqRef.current) return
          setPreviews(list)
          setPreviewing(false)
        })
        .catch((error) => {
          if (seq !== linkSeqRef.current) return
          setPreviewError(savedAppsError(error, t('previewFailed')))
          setPreviewing(false)
          setPreviews(null)
        })
    }, 300)
    return () => window.clearTimeout(timer)
  }, [linkText, defaultCountry])

  /* 搜索 App Store：350ms 防抖；国家切换时用新国家重搜。 */
  useEffect(() => {
    const term = searchQuery.trim()
    if (!term) {
      searchSeqRef.current += 1
      setResults(null)
      setSearching(false)
      setSearchError(null)
      return
    }
    setSearching(true)
    setSearchError(null)
    setResults(null)
    const seq = ++searchSeqRef.current
    const timer = window.setTimeout(() => {
      const api = window.desktopApi?.savedApps
      if (!api) { setSearchError(t('searchFailed')); setSearching(false); return }
      api.search(term, searchCountry)
        .then((list) => {
          if (seq !== searchSeqRef.current) return
          setResults(list)
          setSearching(false)
        })
        .catch((error) => {
          if (seq !== searchSeqRef.current) return
          setSearchError(savedAppsError(error, t('searchFailed')))
          setSearching(false)
          setResults(null)
        })
    }, 350)
    return () => window.clearTimeout(timer)
  }, [searchQuery, searchCountry])

  const linkStats = useMemo(() => {
    const list = previews ?? []
    let ok = 0
    let already = 0
    let bad = 0
    for (const item of list) {
      if (item.status === 'ok') {
        if (item.appleId && savedAppleIds.has(item.appleId)) already += 1
        else ok += 1
      } else {
        bad += 1
      }
    }
    return { list, ok, already, bad, total: list.length }
  }, [previews, savedAppleIds])

  const linkSavable = useMemo(
    () => (previews ?? []).filter((item) => item.status === 'ok' && item.appleId && !savedAppleIds.has(item.appleId)),
    [previews, savedAppleIds],
  )

  const submitLinks = async () => {
    if (submitting || linkSavable.length === 0) {
      if (!submitting && linkSavable.length === 0) toast(t('noSavableToast'))
      return
    }
    const items: SavedAppImportItem[] = linkSavable.map((item) => {
      const country = item.country || defaultCountry
      return { appleId: item.appleId as string, country, source: { type: 'link', country } }
    })
    setSubmitting(true)
    try {
      const result = await window.desktopApi.savedApps.addMany(items)
      toast(t('linkImportDone', { count: result.added }))
      await onImported()
      onViewSaved()
      onClose()
    } catch (error) {
      toast(savedAppsError(error, t('importFailed')))
    } finally {
      setSubmitting(false)
    }
  }

  const addFromSearch = async (result: SavedAppSearchResult) => {
    if (addingId) return
    if (savedAppleIds.has(result.appleId)) { toast(t('alreadySavedToast')); return }
    setAddingId(result.appleId)
    try {
      const res = await window.desktopApi.savedApps.addMany([{
        appleId: result.appleId,
        country: searchCountry,
        source: { type: 'search', country: searchCountry },
      }])
      if (res.added > 0) toast(t('searchAddToast', { name: result.name }))
      else toast(t('alreadySavedToast'))
      await onImported()
    } catch (error) {
      toast(savedAppsError(error, t('importFailed')))
    } finally {
      setAddingId(null)
    }
  }

  const searchCountries = useMemo(() => {
    const codes = [defaultCountry, ...APP_STORE_PINNED_COUNTRIES]
    return [...new Set(codes)]
  }, [defaultCountry])

  const suggestions = [t('suggestChatGPT'), t('suggestNotion'), t('suggestJianying'), t('suggestDuolingo'), t('suggestAnkiMobile')]
  const searchTerm = searchQuery.trim()

  const footer = tab === 'link' ? (
    <div className="sa-import-foot">
      <span className="sa-import-foot-hint">
        {linkStats.total > 0
          ? t('linkStats', { total: linkStats.total, ok: linkStats.ok, saved: linkStats.already, bad: linkStats.bad })
          : t('linkStatsHint')}
      </span>
      <button type="button" className="sa-btn" onClick={onClose}>{t('cancel')}</button>
      <button
        type="button"
        className="sa-btn sa-btn-primary"
        disabled={submitting || previewing || linkSavable.length === 0}
        onClick={() => void submitLinks()}
      >
        {submitting && <SaSpinner size={12} />}
        {linkSavable.length > 0 ? t('saveCount', { count: linkSavable.length }) : t('saveApp')}
      </button>
    </div>
  ) : (
    <div className="sa-import-foot">
      <span className="sa-import-foot-hint">{t('searchFootHint')}</span>
      <button type="button" className="sa-btn" onClick={onClose}>{t('close')}</button>
      <button type="button" className="sa-btn sa-btn-primary" onClick={() => { onViewSaved(); onClose() }}>{t('viewMySaved')}</button>
    </div>
  )

  return (
    <Modal
      open
      onClose={onClose}
      width={620}
      fixedHeight={660}
      className="sa-import-modal"
      title={(
        <div className="sa-modal-head">
          <h3>{t('importTitle')}</h3>
          <p>{t('importLead')}</p>
        </div>
      )}
      footer={footer}
    >
      <div className="sa-import-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'link'}
          className={`sa-import-tab${tab === 'link' ? ' active' : ''}`}
          onClick={() => focusTab('link')}
        >
          {t('importTabLink')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'search'}
          className={`sa-import-tab${tab === 'search' ? ' active' : ''}`}
          onClick={() => focusTab('search')}
        >
          {t('importTabSearch')}
        </button>
      </div>

      {tab === 'link' ? (
        <div className="sa-import-pane">
          <textarea
            ref={linkInputRef}
            className="sa-link-area"
            value={linkText}
            onChange={(event) => setLinkText(event.target.value)}
            placeholder={t('linkPlaceholder')}
            aria-label={t('importLinkInputLabel')}
            spellCheck={false}
            autoComplete="off"
          />
          <div className="sa-link-help">
            <span>{t('linkHelp')}</span>
            <span className="sa-spacer" />
            <button
              type="button"
              className="sa-linklike"
              onClick={() => { setLinkText(EXAMPLE_LINKS.join('\n')); toast(t('exampleFilled')) }}
            >
              {t('fillExample')}
            </button>
          </div>

          {previewing && (
            <div className="sa-preview-status"><SaSpinner size={13} />{t('previewing')}</div>
          )}
          {previewError && (
            <div className="sa-preview-status error" role="alert">
              <SaIcon name="alert" size={13} />{previewError}
            </div>
          )}
          {!linkText.trim() ? (
            <div className="sa-preview-empty">{t('linkEmptyHint')}</div>
          ) : previews && previews.length > 0 ? (
            <div className="sa-preview-list" role="list" aria-label={t('linkPreviewList')}>
              {previews.map((preview, index) => {
                if (preview.status !== 'ok' || !preview.app) {
                  return (
                    <div className="sa-preview-row invalid" role="listitem" key={`bad:${index}:${preview.raw}`}>
                      <span className="sa-badge sa-badge-err">{t('invalidBadge')}</span>
                      <div className="sa-pv-main">
                        <div className="sa-pv-raw" title={preview.raw}>{preview.raw}</div>
                        <div className="sa-pv-sub">{linkErrorText(preview.errorCode)}</div>
                      </div>
                    </div>
                  )
                }
                const isSaved = Boolean(preview.appleId && savedAppleIds.has(preview.appleId))
                const code = preview.country || defaultCountry
                return (
                  <div className="sa-preview-row" role="listitem" key={`ok:${index}:${preview.appleId}`}>
                    <AppIcon src={preview.app.iconUrl} name={preview.app.name} size={32} />
                    <div className="sa-pv-main">
                      <div className="sa-pv-name" title={preview.app.name}>{preview.app.name}</div>
                      <div className="sa-pv-sub">
                        {preview.app.developer} · <span aria-hidden="true">{countryFlag(code)}</span> {countryName(code)}
                      </div>
                    </div>
                    {isSaved
                      ? <span className="sa-badge sa-badge-saved">{t('savedBadge')}</span>
                      : <span className="sa-badge sa-badge-ok">{t('savable')}</span>}
                  </div>
                )
              })}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="sa-import-pane">
          <div className="sa-search-country-row" role="group" aria-label={t('importCountryChipsLabel')}>
            <span className="sa-search-country-label">{t('searchCountryLabel')}</span>
            {searchCountries.map((code) => (
              <button
                key={code}
                type="button"
                className={`sa-search-country-chip${searchCountry === code ? ' on' : ''}`}
                aria-pressed={searchCountry === code}
                onClick={() => setSearchCountry(code)}
              >
                <span aria-hidden="true">{countryFlag(code)}</span> {countryName(code)}
              </button>
            ))}
          </div>
          <div className="sa-search-input-wrap">
            <SaIcon name="search" size={14} />
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t('searchPlaceholder')}
              aria-label={t('searchInputLabel')}
              autoComplete="off"
              spellCheck={false}
            />
            {searching && <SaSpinner size={13} />}
          </div>

          {!searchTerm ? (
            <>
              <div className="sa-search-suggest">
                <span>{t('searchSuggest')}</span>
                {suggestions.map((word) => (
                  <button key={word} type="button" className="sa-suggest-chip" onClick={() => setSearchQuery(word)}>{word}</button>
                ))}
              </div>
              <div className="sa-search-meta">{t('searchHint')}</div>
            </>
          ) : searchError ? (
            <div className="sa-preview-status error" role="alert">
              <SaIcon name="alert" size={13} />{searchError}
            </div>
          ) : searching && results === null ? (
            <div className="sa-preview-status"><SaSpinner size={13} />{t('searching')}</div>
          ) : results && results.length === 0 ? (
            <div className="sa-search-empty">
              {t('searchEmpty', { country: countryName(searchCountry), term: searchTerm })}
            </div>
          ) : results && results.length > 0 ? (
            <>
              <div className="sa-search-meta">
                {t('searchMeta', { country: countryName(searchCountry), count: results.length })}
              </div>
              <div className="sa-search-results" role="list" aria-label={t('searchResultList')}>
                {results.map((result) => {
                  const isSaved = savedAppleIds.has(result.appleId)
                  return (
                    <div className="sa-result-row" role="listitem" key={result.appleId}>
                      <AppIcon src={result.iconUrl} name={result.name} size={36} />
                      <div className="sa-rs-main">
                        <div className="sa-rs-name" title={result.name}>{result.name}</div>
                        <div className="sa-rs-sub">
                          {result.developer}
                          {result.genre && <> · {genreLabel(result.genre)}</>}
                          {result.rating > 0 && (
                            <> · <span className="sa-star"><SaIcon name="star" size={10} /></span> {formatRating(result.rating)} ({formatCount(result.ratingCount)})</>
                          )}
                          {' · '}{priceLabel(result.price, result.priceText)}
                        </div>
                      </div>
                      {isSaved ? (
                        <span className="sa-badge sa-badge-saved">{t('savedBadge')}</span>
                      ) : (
                        <button
                          type="button"
                          className="sa-btn sa-btn-primary sa-btn-sm"
                          disabled={addingId !== null}
                          onClick={() => void addFromSearch(result)}
                        >
                          {addingId === result.appleId ? <SaSpinner size={12} /> : <SaIcon name="plus" size={12} />}
                          {t('save')}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            </>
          ) : null}
        </div>
      )}
    </Modal>
  )
}
