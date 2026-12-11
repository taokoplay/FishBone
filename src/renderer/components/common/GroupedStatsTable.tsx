import type { CSSProperties, ReactNode } from 'react'

/** 一列的定义：普通列渲染单元格内容，分隔列只画竖线 */
export interface GroupedColumn {
  /** 稳定 key */
  key: string
  /** 表头文字 */
  label: ReactNode
  /** grid 列宽（track sizing），如 'minmax(80px, 1fr)' 或 '52px' */
  width: string
  /** 单元格对齐：数字列默认 right */
  align?: 'left' | 'center' | 'right'
  /** 表头是排序按钮时传入；省略则渲染纯文字 */
  head?: ReactNode
}

/** 一行：key + 每列单元格内容 + 可选的点击/标题 */
export interface GroupedRow {
  key: string
  /** colKey → 单元格；缺失的列渲染空 */
  cells: Record<string, ReactNode>
  /** 单元格类名：colKey → 附加 class（如 is-warn / is-zero） */
  cellClass?: Record<string, string>
  title?: string
  onClick?: () => void
  /** 整行附加类名（如 is-error） */
  className?: string
}

interface Props {
  /** 有序列定义（不含分隔列——分隔按 groups 自动插） */
  columns: GroupedColumn[]
  /** 分组边界：在这些 colKey 之前插分隔列 */
  separatorsBefore?: string[]
  rows: GroupedRow[]
  /** 表格 aria-label */
  ariaLabel: string
  /** 容器附加类名（调用方补充局部样式） */
  className?: string
  /** 外层卡片类名；默认 cockpit-card，与调用记录项目表同壳 */
  cardClassName?: string
  /** 无数据时的提示 */
  emptyText?: string
}

/**
 * 分组统计表（通用）：表头 + 行都是 grid，组与组之间用「空列 + 居中竖线」分隔，
 * 竖线贯穿整行高度。调用记录的「按项目统计」与代码页签的「仓库分析」共用，
 * 保证同一套行高、字号、色调与分隔视觉。
 */
export function GroupedStatsTable({
  columns, separatorsBefore = [], rows, ariaLabel, className = '',
  cardClassName = 'cockpit-card', emptyText,
}: Props) {
  /* 展开 grid 轨道：普通列用各自 width，分隔列固定 36px */
  const tracks: string[] = []
  const layout: Array<{ kind: 'col'; col: GroupedColumn } | { kind: 'sep' }> = []
  for (const col of columns) {
    if (separatorsBefore.includes(col.key)) {
      tracks.push('36px')
      layout.push({ kind: 'sep' })
    }
    tracks.push(col.width)
    layout.push({ kind: 'col', col })
  }
  const gridStyle = { gridTemplateColumns: tracks.join(' ') } as CSSProperties

  const alignOf = (col: GroupedColumn) => col.align ?? 'right'

  return (
    <section className={`${cardClassName} grouped-stats ${className}`.trim()}>
      <div className="grouped-stats-grid is-head" style={gridStyle} role="row">
        {layout.map((item, index) => (
          item.kind === 'sep'
            ? <span className="col-sep" aria-hidden="true" key={`sep-${index}`} />
            : (
              <span
                className={`grouped-cell is-${alignOf(item.col)}`}
                role="columnheader"
                key={item.col.key}
              >
                {item.col.head ?? item.col.label}
              </span>
            )
        ))}
      </div>
      {rows.length === 0 && emptyText ? (
        <div className="cockpit-empty-row" role="status">{emptyText}</div>
      ) : rows.map((row) => {
        const Tag = row.onClick ? 'button' : 'div'
        return (
          <Tag
            type={row.onClick ? 'button' : undefined}
            className={`grouped-stats-grid${row.className ? ` ${row.className}` : ''}`}
            style={gridStyle}
            role="row"
            key={row.key}
            title={row.title}
            onClick={row.onClick}
          >
            {layout.map((item, index) => (
              item.kind === 'sep'
                ? <span className="col-sep" aria-hidden="true" key={`sep-${index}`} />
                : (
                  <span
                    className={`grouped-cell is-${alignOf(item.col)}${row.cellClass?.[item.col.key] ? ` ${row.cellClass[item.col.key]}` : ''}`}
                    role="cell"
                    key={item.col.key}
                  >
                    {row.cells[item.col.key]}
                  </span>
                )
            ))}
          </Tag>
        )
      })}
    </section>
  )
}
