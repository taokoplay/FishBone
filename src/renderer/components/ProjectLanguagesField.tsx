import { useMemo, useState } from 'react'
import { APPLE_STORE_LANGUAGES, appleStoreLanguageName } from '../../shared/apple-store-languages'
import { APP_STORE_SOURCE_LOCALE, APP_STORE_TARGET_LOCALE, appStoreCopyEnabled, appStoreCopyTargetLocales } from '../../shared/appstore-copy'
import type { ProjectType } from '../../shared/models'
import { shellT } from '../messages/shell'
import { useLocale } from '../use-locale'

interface Props {
  /** 已选的 Apple locale shortcode（如 zh-Hans / en-US） */
  value: string[]
  onChange: (next: string[]) => void
  types: readonly ProjectType[]
}

/** 编辑项目 → 设备与语言：从 Apple App Store 本地化语言里多选支持语言 */
export function ProjectLanguagesField({ value, onChange, types }: Props) {
  const locale = useLocale()
  const [query, setQuery] = useState('')
  const selected = useMemo(() => new Set(value), [value])
  const keyword = query.trim().toLowerCase()
  const filtered = keyword
    ? APPLE_STORE_LANGUAGES.filter((item) =>
      item.en.toLowerCase().includes(keyword)
      || item.zh.toLowerCase().includes(keyword)
      || item.code.toLowerCase().includes(keyword))
    : APPLE_STORE_LANGUAGES
  const source = APPLE_STORE_LANGUAGES.find((item) => item.code === APP_STORE_SOURCE_LOCALE)
  const sourceName = source ? appleStoreLanguageName(source, locale) : APP_STORE_SOURCE_LOCALE
  const targets = appStoreCopyTargetLocales(value)
  const targetNames = targets.map((code) => {
    const item = APPLE_STORE_LANGUAGES.find((language) => language.code === code)
    return item ? appleStoreLanguageName(item, locale) : code
  })
  const targetSummary = value.length === 0
    ? shellT('languagesTargetsFallback', { locale: APP_STORE_TARGET_LOCALE })
    : targets.length === 0
      ? shellT('languagesTargetsNone', { source: sourceName })
      : shellT('languagesTargetsSummary', {
        targets: targetNames.join(locale === 'en' ? ', ' : '、'),
        source: sourceName,
      })

  const toggle = (code: string) => {
    onChange(selected.has(code) ? value.filter((item) => item !== code) : [...value, code])
  }
  const enabled = appStoreCopyEnabled(types)

  return (
    <div className="field project-languages-field">
      <label>{shellT('supportedLanguages')}</label>
      <p className="field-hint">{shellT(enabled ? 'supportedLanguagesHint' : 'languagesIOSOnlyHint')}</p>
      <div className="project-langs-bar">
        <input
          type="search"
          className="project-langs-search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={shellT('languagesPlaceholder')}
          aria-label={shellT('languagesSearch')}
        />
        <span className="project-langs-count">{shellT('languagesSelected', { count: value.length })}</span>
        {value.length > 0 && (
          <button type="button" className="btn-soft project-langs-clear" onClick={() => onChange([])}>{shellT('clear')}</button>
        )}
      </div>
      <div className="project-langs-list" role="group" aria-label={shellT('supportedLanguages')}>
        {filtered.map((item) => {
          const on = selected.has(item.code)
          return (
            <button
              key={item.code}
              type="button"
              className={`project-lang${on ? ' active' : ''}`}
              aria-pressed={on}
              title={`${item.en} · ${item.code}`}
              onClick={() => toggle(item.code)}
            >
              <span className="project-lang-name">{appleStoreLanguageName(item, locale)}</span>
              {item.code === APP_STORE_SOURCE_LOCALE && <span className="project-lang-source">{shellT('languagesSourceTag')}</span>}
              <span className="project-lang-code">{item.code}</span>
            </button>
          )
        })}
        {filtered.length === 0 && <p className="project-langs-empty">{shellT('languagesNoMatch')}</p>}
      </div>
      {enabled && <p className="field-hint project-langs-target" aria-live="polite">{targetSummary}</p>}
    </div>
  )
}
