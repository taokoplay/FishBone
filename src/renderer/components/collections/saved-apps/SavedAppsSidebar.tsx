import { useMemo } from 'react'
import { useLocale } from '../../../use-locale'
import { savedAppsMessages as t } from '../../../messages/savedApps'
import {
  openAllSaved, openRankings, savedAppsTagCounts, toggleSavedAppsTag, useSavedAppsStore,
} from './store'
import { countryFlag, countryName } from './helpers'
import { SaIcon } from './icons'

/**
 * 项目收藏第二栏：发现 → 各国排行榜；我的收藏 → 全部收藏 + 标签统计。
 * 与 SavedAppsPanel 共用 module-level store（view / tag / count / country）。
 */
export function SavedAppsSidebar({ onView }: { onView: (view: 'projects') => void }) {
  const locale = useLocale()
  const state = useSavedAppsStore()
  const total = state.saved.length
  const tags = useMemo(() => savedAppsTagCounts(state.saved, locale === 'en' ? 'en' : 'zh-CN'), [state.saved, locale])

  const goRankings = () => { onView('projects'); openRankings() }
  const goAllSaved = () => { onView('projects'); openAllSaved() }
  const pickTag = (tag: string) => { onView('projects'); toggleSavedAppsTag(tag) }

  return (
    <div className="sa-side">
      <div className="sa-side-head">
        <div className="sa-side-title">
          <span className="sa-side-title-star" aria-hidden="true"><SaIcon name="star" size={14} /></span>
          {t('sidebarTitle')}
        </div>
        <div className="sa-side-sub">{t('sidebarSubtitle')}</div>
      </div>

      <div className="sa-side-label">{t('discover')}</div>
      <button
        type="button"
        className={`sa-side-nav${state.view === 'ranking' ? ' active' : ''}`}
        aria-current={state.view === 'ranking' ? 'page' : undefined}
        onClick={goRankings}
      >
        <span className="sa-side-nav-ico"><SaIcon name="globe" size={14} /></span>
        <span className="sa-side-nav-label">{t('countryRankings')}</span>
        <span className="sa-side-nav-meta">
          <span aria-hidden="true">{countryFlag(state.country)}</span> {locale === 'en' ? state.country.toUpperCase() : countryName(state.country)}
        </span>
      </button>

      <div className="sa-side-label">
        {t('mySaved')} <em>· {total}</em>
      </div>
      <button
        type="button"
        className={`sa-side-nav${state.view === 'saved' && !state.tag ? ' active' : ''}`}
        aria-current={state.view === 'saved' && !state.tag ? 'page' : undefined}
        onClick={goAllSaved}
      >
        <span className="sa-side-nav-ico"><SaIcon name="star" size={13} /></span>
        <span className="sa-side-nav-label">{t('allSaved')}</span>
        <span className="sa-side-nav-count">{total}</span>
      </button>

      {tags.length > 0 && (
        <>
          <div className="sa-side-label">{t('tags')}</div>
          <div className="sa-side-tags">
            {tags.map(({ tag, count }) => {
              const active = state.view === 'saved' && state.tag === tag
              return (
                <button
                  key={tag}
                  type="button"
                  className={`sa-side-tag${active ? ' active' : ''}`}
                  aria-label={t('filterByTag', { tag })}
                  aria-pressed={active}
                  title={t('filterByTag', { tag })}
                  onClick={() => pickTag(tag)}
                >
                  <span className="sa-side-hash" aria-hidden="true">#</span>
                  <span className="sa-side-tag-name">{tag}</span>
                  <em>{count}</em>
                </button>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
