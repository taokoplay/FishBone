import type { CSSProperties, ReactNode } from 'react'

export interface StatCardItem {
  /** 稳定 key（列表渲染用） */
  key: string
  /** 顶部标签，如「今日提交（次）」 */
  label: string
  /** 主数值（已格式化的展示字符串） */
  value: string
  /** 底部副文案 */
  sub?: string
  /** 语义色：add 绿 / del 红 / warn 红 / 默认主色 */
  tone?: 'add' | 'del' | 'warn'
  /** 右下角迷你柱（7 天趋势）；全 0 或省略则不渲染 */
  spark?: readonly number[]
  /** 迷你柱颜色类（沿用调用页/KPI 的类型色） */
  sparkTone?: 'req' | 'bug' | 'ins' | 'commit'
  /** 点击行为；省略则渲染为纯展示 div */
  onClick?: () => void
}

interface Props {
  items: StatCardItem[]
  /** 容器附加类名（个别页面微调间距用） */
  className?: string
  /** 容器 aria-label */
  ariaLabel?: string
}

/**
 * 统计指标卡（公共）：调用记录、代码页、待办页共用同一套卡片——
 * 标签 11.5px 灰、数值 22px/600（等宽数字）、副文案 11px，
 * 底色 --fill、圆角 10px；可选右下角迷你柱与点击行为。
 */
export function StatCards({ items, className = '', ariaLabel }: Props) {
  return (
    <section className={`stat-cards ${className}`.trim()} aria-label={ariaLabel}>
      {items.map((item) => {
        const Tag = item.onClick ? 'button' : 'div'
        const sparkMax = item.spark ? Math.max(1, ...item.spark) : 1
        return (
          <Tag
            type={item.onClick ? 'button' : undefined}
            className={`stat-card${item.onClick ? ' is-clickable' : ''}`}
            key={item.key}
            onClick={item.onClick}
          >
            <span className="stat-card-label">{item.label}</span>
            <strong className={`stat-card-value${item.tone ? ` is-${item.tone}` : ''}`}>{item.value}</strong>
            {item.sub && <em className="stat-card-sub">{item.sub}</em>}
            {item.spark && item.spark.some((v) => v > 0) && (
              <div className="stat-card-spark" aria-hidden="true">
                {item.spark.map((v, idx) => (
                  <i
                    key={idx}
                    className={item.sparkTone ? `tone-${item.sparkTone}` : undefined}
                    style={{ height: `${Math.max(8, (v / sparkMax) * 100)}%` } as CSSProperties}
                  />
                ))}
              </div>
            )}
          </Tag>
        )
      })}
    </section>
  )
}
