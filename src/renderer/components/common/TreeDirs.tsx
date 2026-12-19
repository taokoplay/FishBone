import React from 'react'
import type { TreeDir } from '../knowledge/tree'
import { folderSmall } from '../knowledge/icons'

/**
 * 目录树公共组件：箭头 + 文件夹图标 + 名称 + 层级引导线 + 展开/收起，
 * 知识库侧栏与素材收藏侧栏共用同一套结构（.kb-dir-group / .kb-dir / .kb-children）。
 *
 * - 只负责目录行。展开后的内容由 renderChildren 决定：
 *   不传 → 自己递归只画子目录（纯目录树，如素材收藏侧栏）；
 *   传入 → 调用方渲染「子目录递归 + 该层文件行」（如知识库 TreeView），目录与文件同在一个引导线容器里。
 * - 行点击语义由调用方决定：知识库点行 = 切换展开（onSelect 不传时退化为 onToggle）；
 *   素材树点行 = 进入文件夹，箭头单独切换展开。
 * - 引导线位置与缩进量都来自 TREE_GUIDE，调用方需把它注入到容器 CSS 变量 --kb-tree-guide。
 */
export const TREE_GUIDE = 16

/** 每个目录行的附加渲染：选中态、行尾插槽（计数徽标 / 锁标记）、行按钮的额外属性（拖放目标等） */
export interface TreeDirsNodeProps {
  /** 当前是否选中（进入）该目录 */
  active?: boolean
  /** 行尾额外内容 */
  tail?: React.ReactNode
  /** 额外挂到行按钮上的事件与标记；className 会并到默认 class 上 */
  rowProps?: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'style' | 'onClick' | 'onContextMenu' | 'type'>
  /** 追加到行 class 的额外类名（如拖放高亮） */
  className?: string
}

export function TreeDirs({
  node,
  depth,
  collapsed,
  forceOpen,
  onToggle,
  onSelect,
  onContextMenu,
  nodeProps,
  renderChildren,
  isExpandable,
  leafCompact,
}: {
  /** 要渲染的目录层：通常是父节点的子树（渲染其 dirs） */
  node: Pick<TreeDir, 'dirs'>
  depth: number
  collapsed: Set<string>
  forceOpen: boolean
  onToggle: (path: string) => void
  /** 点击整行；不传则点击行等同于切换展开 */
  onSelect?: (path: string) => void
  onContextMenu?: (path: string, event: React.MouseEvent) => void
  /** 按路径取每个节点的附加 props；不传则无选中态与行尾 */
  nodeProps?: (path: string) => TreeDirsNodeProps
 /** 展开后的内容；不传则递归只画子目录 */
  renderChildren?: (dir: TreeDir) => React.ReactNode
  /** 自定义「是否有可展开的内容」；默认只看子目录数。传了 renderChildren 且目录下还有文件行时，
      调用方应把文件也算进去（如知识库：没有子目录但有文档的目录仍要箭头）。 */
  isExpandable?: (dir: TreeDir) => boolean
  /** 叶子节点不保留箭头占位，文件夹图标顶到箭头位置（更紧凑）。
      默认 false：知识库里目录图标要与文件行图标共用同一列，必须保留占位。 */
  leafCompact?: boolean
}) {
  // 抵消祖先目录的缩进，让选中高亮仍铺满整行。
  const indent = depth * TREE_GUIDE
  // 同级文件夹箭头和（调用方的）文件图标共用第一列。
  const rowStyle = { marginLeft: -indent, paddingLeft: indent + 10, width: `calc(100% + ${indent}px)` }

  return (
    <>
      {node.dirs.map((dir) => {
        const isCollapsed = !forceOpen && collapsed.has(dir.path)
        /* 没有子目录的叶子节点不画箭头，用等宽占位保持文件夹图标列对齐 */
        const expandable = isExpandable ? isExpandable(dir) : dir.dirs.length > 0
        const extra = nodeProps?.(dir.path)
        const { className: rowClassName, ...rowProps } = extra?.rowProps ?? {}
        const extraClass = [extra?.className, rowClassName].filter(Boolean).join(' ')
        return (
          <div key={dir.path} className="kb-dir-group">
            <button
              type="button"
              className={`kb-dir${extra?.active ? ' active' : ''}${extraClass ? ` ${extraClass}` : ''}`}
              style={rowStyle}
              onClick={() => (onSelect ? onSelect(dir.path) : onToggle(dir.path))}
              onContextMenu={(event) => onContextMenu?.(dir.path, event)}
              {...rowProps}
            >
              {expandable ? (
                <svg
                  className={`kb-caret-svg${isCollapsed ? '' : ' open'}`}
                  height="12" viewBox="0 0 24 24" fill="none"
                  stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
                  onClick={onSelect ? (event: React.MouseEvent) => { event.stopPropagation(); onToggle(dir.path) } : undefined}
                >
                  <path d="m9 6 6 6-6 6" />
                </svg>
              ) : !leafCompact ? (
                <span className="kb-caret-svg kb-caret-blank" aria-hidden="true" />
              ) : null}
              <span className="kb-node-icon folder">{folderSmall}</span>
              <span className="kb-dir-name">{dir.name}</span>
              {extra?.tail}
            </button>
            {expandable && !isCollapsed && (
              <div className="kb-children">
                {renderChildren
                  ? renderChildren(dir)
                  : (
                    <TreeDirs
                      node={dir}
                      depth={depth + 1}
                      collapsed={collapsed}
                      forceOpen={forceOpen}
                      onToggle={onToggle}
                      onSelect={onSelect}
                      onContextMenu={onContextMenu}
                      nodeProps={nodeProps}
                      isExpandable={isExpandable}
                      leafCompact={leafCompact}
                    />
                  )}
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}
