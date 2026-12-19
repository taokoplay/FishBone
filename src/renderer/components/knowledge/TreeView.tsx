import { knowledgeMessages as t } from '../../messages/knowledge'
import React from 'react'
import type { VaultDocEntry } from '../../../shared/models'
import type { VaultAccess } from '../../../shared/vault-permissions'
import type { TreeDir } from './tree'
import { TreeDirs, TREE_GUIDE } from '../common/TreeDirs'
import { docSmall, folderSmall, imageGlyph, videoGlyph, textGlyph, fileGlyph, denyReadGlyph, denyWriteGlyph } from './icons'

export { TREE_GUIDE }

/** 树行上的 MCP 访问限制标记：只在已开启时渲染，继承来的锁降透明度 */
function LockMarks({ access }: { access?: VaultAccess }) {
  if (!access) return null
  const marks: Array<{ key: 'read' | 'write'; from?: string; glyph: React.ReactNode; label: string }> = []
  if (access.denyRead) {
    marks.push({ key: 'read', from: access.readFrom, glyph: denyReadGlyph(10), label: t('blockMCPReading') })
  }
  if (access.denyWrite) {
    marks.push({ key: 'write', from: access.writeFrom, glyph: denyWriteGlyph(10), label: t('blockMCPWriting') })
  }
  if (marks.length === 0) return null
  return (
    <span className="kb-node-locks">
      {marks.map((mark) => (
        <span
          key={mark.key}
          className={`kb-node-lock${mark.from ? ' inherited' : ''}`}
          title={mark.from ? t('inheritedRestriction', { label: mark.label, path: mark.from }) : mark.label}
        >
          {mark.glyph}
        </span>
      ))}
    </span>
  )
}

export function FolderOption({
  node, depth, selected, onSelect, onDragOver, onDragLeave, onDrop, isDropTarget, baseIndent = 8,
}: {
  node: TreeDir
  depth: number
  selected: string
  onSelect: (path: string) => void
  /** 可选的拖放目标回调；知识库原有调用方不传时保持原行为。 */
  onDragOver?: (path: string, event: React.DragEvent<HTMLButtonElement>) => void
  /** 可选的拖离回调；知识库原有调用方不传时保持原行为。 */
  onDragLeave?: (path: string, event: React.DragEvent<HTMLButtonElement>) => void
  /** 可选的拖放完成回调；知识库原有调用方不传时保持原行为。 */
  onDrop?: (path: string, event: React.DragEvent<HTMLButtonElement>) => void
  /** 判断当前树行是否正在接收拖放，用于显示目标高亮。 */
  isDropTarget?: (path: string) => boolean
  /** 第一级行距左缘的缩进；素材树用更紧的 4px，知识库不传时沿用 8px。 */
  baseIndent?: number
}) {
  return (
    <>
      <button
        type="button"
        className={`kb-dir-option${selected === node.path ? ' active' : ''}${isDropTarget?.(node.path) ? ' drop-target' : ''}`}
        style={{ paddingLeft: baseIndent + depth * 14 }}
        onClick={() => onSelect(node.path)}
        onDragOver={(event) => onDragOver?.(node.path, event)}
        onDragLeave={(event) => onDragLeave?.(node.path, event)}
        onDrop={(event) => onDrop?.(node.path, event)}
      >
        <span className="kb-dir-option-icon">{folderSmall}</span>
        {node.name}
      </button>
      {node.dirs.map((child) => (
        <FolderOption
          key={child.path}
          node={child}
          depth={depth + 1}
          selected={selected}
          onSelect={onSelect}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          isDropTarget={isDropTarget}
          baseIndent={baseIndent}
        />
      ))}
    </>
  )
}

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
  // 抵消祖先目录的缩进，让选中高亮仍铺满整行。
  const indent = depth * TREE_GUIDE
  // 包括根目录在内，同级文件图标和文件夹箭头共用第一列。
  const rowStyle = { marginLeft: -indent, paddingLeft: indent + 10, width: `calc(100% + ${indent}px)` }

  return (
    <>
      {/* 目录行复用公共 TreeDirs；知识库里点击整行即切换展开。
          每个目录展开后的内容（子目录 + 该层文件）由 renderChildren 回调交给 TreeView 自己递归，
          目录与文件仍在同一个 .kb-children 容器里，引导线连续。 */}
      <TreeDirs
        node={node}
        depth={depth}
        collapsed={collapsed}
        forceOpen={forceOpen}
        onToggle={onToggle}
        onContextMenu={(path, event) => onContextMenu(path, 'dir', event)}
        nodeProps={(path) => ({ tail: <LockMarks access={access?.(path)} /> })}
        /* 知识库：目录下没有子目录但有文档时仍要能展开看到文件行 */
        isExpandable={(dir) => dir.dirs.length > 0 || dir.files.length > 0}
        renderChildren={(dir) => (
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
        )}
      />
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
            style={rowStyle}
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
