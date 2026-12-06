import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { VaultPermission, VaultPermissionKind } from '../../shared/models'
import type { VaultPermissionPatch } from '../../shared/vault-permissions'
import {
  findOwnPermission, isSameOrDescendant, isSameVaultRoot, normalizeVaultPath, resolveVaultAccess,
  type VaultAccess,
} from '../../shared/vault-permissions'
import type { ProjectDatabase } from '../db/project-database'
import { vaultIndexChanged } from '../search/changes'

/**
 * 知识库 MCP 访问限制：只存显式配置，继承结果由 shared/vault-permissions 计算。
 * 桌面端界面与 Obsidian 不受影响，判定只发生在 MCP 工具入口。
 */
export class VaultPermissionService {
  constructor(private readonly database: ProjectDatabase) {}

  list(projectId: string): VaultPermission[] {
    return this.database.listVaultPermissions(projectId)
  }

  /** 某路径的生效权限（含祖先继承）；项目未绑定库时返回全放开 */
  access(projectId: string, path: string): VaultAccess {
    const project = this.database.getProject(projectId)
    return resolveVaultAccess(this.list(projectId), project?.vaultRoot, path)
  }

  /**
   * 设置某路径的两把锁；patch 省略的字段沿用现有记录。
   * 两把锁都关闭时删除记录并返回 null。路径必须真实存在（防止留下永远不命中的隐形规则）。
   */
  async set(
    projectId: string,
    relativePath: string,
    kind: VaultPermissionKind,
    patch: VaultPermissionPatch,
  ): Promise<VaultPermission | null> {
    const project = this.database.getProject(projectId)
    if (!project) throw new Error('项目不存在')
    const rootPath = project.vaultRoot
    if (!rootPath) throw new Error('项目尚未绑定知识库')

    const raw = String(relativePath ?? '').trim()
    if (/^(?:[A-Za-z]:|\\\\|\/)/.test(raw)) throw new Error('路径必须是相对知识库根目录')
    const clean = normalizeVaultPath(raw)
    if (!clean) throw new Error('不能对知识库根目录设置访问限制')

    const target = path.join(rootPath, ...clean.split('/'))
    const stat = await fs.stat(target).catch(() => null)
    if (!stat) throw new Error('目标文件或文件夹不存在，请刷新后重试')
    const actualKind: VaultPermissionKind = stat.isDirectory() ? 'dir' : 'file'
    if (kind !== actualKind) kind = actualKind

    const existing = findOwnPermission(this.list(projectId), rootPath, clean)
    const denyRead = patch.denyRead ?? existing?.denyRead ?? false
    const denyWrite = patch.denyWrite ?? existing?.denyWrite ?? false
    const now = new Date().toISOString()

    // 同路径的大小写变体只保留一条记录
    for (const row of this.list(projectId)) {
      if (row.path.toLowerCase() === clean.toLowerCase() && isSameVaultRoot(row.vaultRoot, rootPath)) {
        this.database.deleteVaultPermission(projectId, row.path)
      }
    }
    if (!denyRead && !denyWrite) {
      vaultIndexChanged(this.database, projectId, clean)
      return null
    }

    const saved = this.database.upsertVaultPermission({
      projectId,
      path: clean,
      kind,
      denyRead,
      denyWrite,
      vaultRoot: rootPath,
      updateTime: now,
    })
    vaultIndexChanged(this.database, projectId, clean)
    return saved
  }

  /** 清除某路径自身的限制；继承自上级目录的锁不受影响 */
  clear(projectId: string, relativePath: string): void {
    const raw = String(relativePath ?? '').trim()
    if (/^(?:[A-Za-z]:|\\\\|\/)/.test(raw)) throw new Error('路径必须是相对知识库根目录')
    const clean = normalizeVaultPath(raw)
    if (!clean) return
    for (const row of this.list(projectId)) {
      if (row.path.toLowerCase() === clean.toLowerCase()) {
        this.database.deleteVaultPermission(projectId, row.path)
      }
    }
    vaultIndexChanged(this.database, projectId, clean)
  }

  /** 整个 Vault 根目录移动后，迁移该库的权限快照 */
  rebaseRoot(projectId: string, fromRoot: string | null | undefined, toRoot: string | null | undefined): void {
    if (!fromRoot || !toRoot || isSameVaultRoot(fromRoot, toRoot)) return
    const now = new Date().toISOString()
    for (const row of this.list(projectId)) {
      if (!isSameVaultRoot(row.vaultRoot, fromRoot)) continue
      this.database.upsertVaultPermission({ ...row, vaultRoot: toRoot, updateTime: now })
    }
    vaultIndexChanged(this.database, projectId)
  }

  /**
   * 文件/文件夹在 Vault 内移动后迁移权限记录（MCP move_document 成功后调用）。
   * 目标位置已有记录时合并两把锁，避免覆盖已有配置。
   */
  moved(projectId: string, fromRelative: string, toRelative: string): void {
    const from = normalizeVaultPath(fromRelative)
    const to = normalizeVaultPath(toRelative)
    if (!from || !to || from === to) return
    const rows = this.list(projectId)
    const now = new Date().toISOString()

    for (const row of rows) {
      if (!isSameOrDescendant(from, row.path)) continue
      const nextPath = row.path === from ? to : `${to}${row.path.slice(from.length)}`
      this.database.deleteVaultPermission(projectId, row.path)
      const clash = this.list(projectId).find(
        (item) => item.path.toLowerCase() === nextPath.toLowerCase(),
      )
      if (clash) {
        this.database.upsertVaultPermission({
          ...clash,
          kind: clash.kind === 'dir' || row.kind === 'dir' ? 'dir' : 'file',
          denyRead: clash.denyRead || row.denyRead,
          denyWrite: clash.denyWrite || row.denyWrite,
          vaultRoot: row.vaultRoot,
          updateTime: now,
        })
        continue
      }
      this.database.upsertVaultPermission({ ...row, path: nextPath, updateTime: now })
    }
    vaultIndexChanged(this.database, projectId, from, to)
  }
}
