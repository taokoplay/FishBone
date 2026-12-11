import React from 'react'
import type { VaultDocEntry } from '../../../shared/models'
import type { VaultAccess } from '../../../shared/vault-permissions'
import type { TreeDir } from './tree'
import { docSmall, folderSmall, imageGlyph, videoGlyph, textGlyph, fileGlyph, denyReadGlyph, denyWriteGlyph } from './icons'

/** 树行上的 MCP 访问限制标记：只在已开启时渲染，继承来的锁降透明度 */
function LockMarks({ access }: { access?: VaultAccess }) {
  if (!access) return null
  const marks: Array<{ key: 'read' | 'write'; from?: string; glyph: React.ReactNode; label: string }> = []
  if (access.denyRead) {
    marks.push({ key: 'read', from: access.readFrom, glyph: denyReadGlyph(10), label: '禁止 MCP 读取' })
  }
  if (access.denyWrite) {
    marks.push({ key: 'write', from: access.writeFrom, glyph: denyWriteGlyph(10), label: '禁止 MCP 写入' })
  }
  if (marks.length === 0) return null
  return (
    <span className="kb-node-locks">
      {marks.map((mark) => (
        <span
          key={mark.key}
          className={`kb-node-lock${mark.from ? ' inherited' : ''}`}
          title={mark.from ? `${mark.label}（继承自 ${mark.from}）` : mark.label}
        >
          {mark.glyph}
        </span>
      ))}
    </span>
  )
}

export function FolderOption({
  node, depth, selected, onSelect,
}: {
  node: TreeDir
  depth: number
  selected: string
  onSelect: (path: string) => void
}) {
  return (
    <>
      <button
        type="button"
        className={`kb-dir-option${selected === node.path ? ' active' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => onSelect(node.path)}
      >
        <span className="kb-dir-option-icon">{folderSmall}</span>
        {node.name}
      </button>
      {node.dirs.map((child) => (
        <FolderOption key={child.path} node={child} depth={depth + 1} selected={selected} onSelect={onSelect} />
      ))}
    </>
  )
}

/**
 * 层级引导线位置：.kb-children 每层往右挪这么多，竖线就落在上一级箭头下方。
 * 按钮用等量的负 margin 抵消回去，内容再用 paddingLeft 自左摆放。
 */
export const TREE_GUIDE = 16
/**
 * 内容每级实际缩进，必须与 TREE_GUIDE 相等：箭头中心随 paddingLeft 每级右移，
 * 引导线随 TREE_GUIDE 每级右移，两者不等就会让竖线偏离上一级箭头。
 */
export const TREE_INDENT = TREE_GUIDE

export function TreeView({
  node, depth, activePath, collapsed, forceOpen, onToggle, onPick, onPickFile, onContextMenu, access,
}: {
  node: TreeDir
  depth: number
  activePath: string | null
  collapsed: Set<string>
  forceOpen: boolean
  onToggle: (path: string) => void
  onPick: (path: string) => void
  onPickFile: (file: VaultDocEntry) => void
  onContextMenu: (path: string, kind: 'file' | 'dir', event: React.MouseEvent) => void
  access?: (path: string) => VaultAccess
}) {
  return (
    <>
      {node.dirs.map((dir) => {
        const isCollapsed = !forceOpen && collapsed.has(dir.path)
        return (
          <div key={dir.path} className="kb-dir-group">
            <button
              className="kb-dir"
              style={{ marginLeft: -depth * TREE_GUIDE, paddingLeft: depth * TREE_INDENT + 10, width: `calc(100% + ${depth * TREE_GUIDE}px)` }}
              onClick={() => onToggle(dir.path)}
              onContextMenu={(event) => onContextMenu(dir.path, 'dir', event)}
            >
              <svg
                className={`kb-caret-svg${isCollapsed ? '' : ' open'}`}
                width="12" height="12" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              >
                <path d="m9 6 6 6-6 6" />
              </svg>
              <span className="kb-node-icon folder">{folderSmall}</span>
              <span className="kb-dir-name">{dir.name}</span>
              <LockMarks access={access?.(dir.path)} />
            </button>
            {!isCollapsed && (
              <div className="kb-children">
                <TreeView
                  node={dir}
                  depth={depth + 1}
                  activePath={activePath}
                  collapsed={collapsed}
                  forceOpen={forceOpen}
                  onToggle={onToggle}
                  onPick={onPick}
                  onPickFile={onPickFile}
                  onContextMenu={onContextMenu}
                  access={access}
                />
              </div>
            )}
          </div>
        )
      })}
      {node.files.map((file) => {
        const kind = file.kind ?? 'doc'
        const icon = kind === 'image'
          ? imageGlyph
          : kind === 'video'
            ? videoGlyph
            : kind === 'text'
              ? textGlyph
              : kind === 'other'
                ? fileGlyph
                : docSmall
        return (
          <button
            key={file.path}
            className={`kb-file kb-file-${kind}${activePath === file.path ? ' active' : ''}`}
            /* 26 = 文件夹行的内边距 10 + 箭头 12 + 图标 14 + 两个 4px 间距（.kb-dir 的 gap），
               换成别的 gap 要同步这里，否则子级文件与文件夹名字对不齐 */
            style={{ marginLeft: -depth * TREE_GUIDE, paddingLeft: depth * TREE_INDENT + 26, width: `calc(100% + ${depth * TREE_GUIDE}px)` }}
            title={file.ext ? `${file.path}（${file.ext}）` : file.path}
            onClick={() => onPickFile(file)}
            onContextMenu={(event) => onContextMenu(file.path, 'file', event)}
          >
            <span className="kb-node-icon doc">{icon}</span>
            <span className="kb-file-name">{file.title}</span>
            {((file.ext && kind !== 'doc') || access?.(file.path)) && (
              <span className="kb-file-tail">
                {file.ext && kind !== 'doc' && <span className="kb-file-ext">{file.ext.replace('.', '').toUpperCase()}</span>}
                <LockMarks access={access?.(file.path)} />
              </span>
            )}
          </button>
        )
      })}
    </>
  )
}
