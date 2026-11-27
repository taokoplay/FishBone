import React from 'react'
import type { VaultDocEntry } from '../../../shared/models'
import type { TreeDir } from './tree'
import { docSmall, folderSmall, imageGlyph, videoGlyph, fileGlyph } from './icons'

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

export function TreeView({
  node, depth, activePath, collapsed, forceOpen, onToggle, onPick, onPickFile, onContextMenu,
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
}) {
  return (
    <>
      {node.dirs.map((dir) => {
        const isCollapsed = !forceOpen && collapsed.has(dir.path)
        return (
          <div key={dir.path} className="kb-dir-group">
            <button
              className="kb-dir"
              style={{ marginLeft: -depth * 16, paddingLeft: depth * 16 + 10, width: `calc(100% + ${depth * 16}px)` }}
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
                />
              </div>
            )}
          </div>
        )
      })}
      {node.files.map((file) => {
        const kind = file.kind ?? 'doc'
        const icon = kind === 'image' ? imageGlyph : kind === 'video' ? videoGlyph : kind === 'other' ? fileGlyph : docSmall
        return (
          <button
            key={file.path}
            className={`kb-file kb-file-${kind}${activePath === file.path ? ' active' : ''}`}
            style={{ marginLeft: -depth * 16, paddingLeft: depth * 16 + 29, width: `calc(100% + ${depth * 16}px)` }}
            title={file.ext ? `${file.path}（${file.ext}）` : file.path}
            onClick={() => onPickFile(file)}
            onContextMenu={(event) => onContextMenu(file.path, 'file', event)}
          >
            <span className="kb-node-icon doc">{icon}</span>
            <span className="kb-file-name">{file.title}</span>
            {file.ext && kind !== 'doc' && <span className="kb-file-ext">{file.ext.replace('.', '').toUpperCase()}</span>}
          </button>
        )
      })}
    </>
  )
}
