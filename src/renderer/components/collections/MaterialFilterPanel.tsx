import { assetsMessages as t } from '../../messages/assets'
import { Popover } from '../common/Popover'
import type { MaterialFilter } from './materialFilters'

/** 标签筛选面板：多选取并集。资产类型与评分各有独立的工具条入口，不在这里聚合 */
export function MaterialFilterPanel({ anchor, filter, tags, onChange, onClose }: {
  anchor: HTMLElement | null
  filter: MaterialFilter
  /** 当前素材里出现过的全部标签（去重），按字母序 */
  tags: string[]
  onChange: (next: MaterialFilter) => void
  onClose: () => void
}) {
  const toggleIn = <T,>(list: T[], item: T): T[] => (list.includes(item) ? list.filter((x) => x !== item) : [...list, item])

  return (
    <Popover open anchor={anchor} width={320} estimatedHeight={140} align="left" onOutsideClick={onClose} className="mat-pref-popover mat-filter-popover">
      <div className="mat-pref" onClick={(e) => e.stopPropagation()}>
        <div className="mat-pref-row mat-pref-row-col">
          <span className="mat-pref-label">{t('filterTags')}</span>
          {tags.length === 0 ? (
            <span className="mat-pref-hint">{t('noTagsYet')}</span>
          ) : (
            <div className="mat-pref-chips">
              {tags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className={`mat-pref-chip${filter.tags.includes(tag) ? ' on' : ''}`}
                  aria-pressed={filter.tags.includes(tag)}
                  onClick={() => onChange({ ...filter, tags: toggleIn(filter.tags, tag) })}
                >#{tag}</button>
              ))}
            </div>
          )}
        </div>
      </div>
    </Popover>
  )
}
