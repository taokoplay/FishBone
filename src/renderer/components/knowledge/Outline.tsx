import type { ReactNode } from 'react'
import { collapseUpGlyph } from './icons'

/**
 * 知识库右侧导航卡片：Markdown 的「文档导航」与 DBML 的「表导航」共用一套壳。
 *
 * 统一的部分是容器（浅灰卡片）、头部（标题 + 计数胶囊 + 右上角收起）、
 * 可选搜索行，以及列表的滚动行为；列表内容由调用方渲染，
 * 文档导航是层级标题，表导航是分组的「表名 + 字段数」。
 */
export function KnowledgeOutline({
  title, count, ariaLabel, className = '', search, onCollapse, children,
}: {
  /** 卡片标题，同时作为收起按钮「隐藏…」的文案来源 */
  title: string
  /** 标题右侧的计数胶囊；不传就不渲染 */
  count?: number
  /** 无障碍名称；默认取 title */
  ariaLabel?: string
  /** 附加类名（如 dbml-outline 控制宽度与顶部间距） */
  className?: string
  /** 头部下方的搜索行；不传就没有。trailing 放搜索框右侧的小按钮（如「折叠全部分组」） */
  search?: { value: string; onChange: (value: string) => void; placeholder?: string; trailing?: ReactNode }
  /** 点右上角收起；不传就不显示收起按钮 */
  onCollapse?: () => void
  children: ReactNode
}) {
  return (
    <aside className={`kb-outline${className ? ` ${className}` : ''}`} aria-label={ariaLabel ?? title}>
      <div className="kb-outline-head">
        <span>{title}</span>
        {count !== undefined && <span className="kb-outline-count">{count}</span>}
        {onCollapse && (
          <button
            type="button"
            className="kb-outline-collapse"
            title={`隐藏${title}`}
            aria-label={`隐藏${title}`}
            onClick={onCollapse}
          >
            {collapseUpGlyph}
          </button>
        )}
      </div>
      {search && (
        <div className="kb-outline-search">
          <input
            className="dbml-search"
            type="search"
            placeholder={search.placeholder ?? '搜索…'}
            value={search.value}
            onChange={(event) => search.onChange(event.target.value)}
          />
          {search.trailing}
        </div>
      )}
      <nav className="kb-outline-list">{children}</nav>
    </aside>
  )
}
