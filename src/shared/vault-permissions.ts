import type { VaultPermission } from './models'

/** 只改传入字段的权限补丁；两个字段都关时上层会删除记录 */
export interface VaultPermissionPatch {
  denyRead?: boolean
  denyWrite?: boolean
}

/** 解析后的生效状态（自身 + 祖先文件夹继承） */
export interface VaultAccess {
  denyRead: boolean
  denyWrite: boolean
  /** 读锁来自哪个上级目录（自身命中时为空） */
  readFrom?: string
  /** 写锁来自哪个上级目录（自身命中时为空） */
  writeFrom?: string
}

/**
 * 归一化知识库相对路径：统一成 `/` 分隔、去掉 `./` 与重复斜杠。
 * 拒绝 `..`（防止用路径变体绕过锁）；根目录返回空串。
 */
export function normalizeVaultPath(raw: unknown): string {
  const text = String(raw ?? '').trim()
  if (!text) return ''
  const segments: string[] = []
  for (const segment of text.replace(/\\/g, '/').split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') throw new Error('知识库路径不能包含 ..')
    segments.push(segment)
  }
  return segments.join('/')
}

/** 大小写不敏感比较（macOS / Windows 文件系统默认不区分大小写） */
const fold = (value: string): string => value.normalize('NFC').toLowerCase()

/** parent 是否就是 path 本身或以 `parent/` 开头；空 parent 不覆盖任何路径 */
export function isSameOrDescendant(parent: string, path: string): boolean {
  const base = fold(parent)
  const target = fold(path)
  if (!base) return false
  return target === base || target.startsWith(`${base}/`)
}

/** 统一分隔符、去掉尾部斜杠；Windows 盘符/UNC 路径大小写不敏感 */
function canonicalVaultRoot(value: string): string {
  const unified = value.replace(/\\/g, '/').replace(/\/+$/, '')
  if (/^[A-Za-z]:\//.test(unified) || unified.startsWith('//')) return unified.toLowerCase()
  return unified
}

/** 两个 Vault 根是否指向同一位置（兼容 Windows 盘符大小写与 / \ 混用） */
export function isSameVaultRoot(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  if (!left || !right) return false
  return canonicalVaultRoot(left) === canonicalVaultRoot(right)
}

/** 权限记录是否属于当前 Vault 位置（换库/搬库后旧记录不生效） */
export function isPermissionActive(
  permission: VaultPermission,
  rootPath: string | null | undefined,
): boolean {
  return isSameVaultRoot(permission.vaultRoot, rootPath)
}

function longer(current: string | undefined, candidate: string): string {
  return !current || candidate.length > current.length ? candidate : current
}

/**
 * 计算某个相对路径的生效访问限制。
 * - 自身记录（file 或 dir）直接命中；
 * - 祖先目录记录（kind=dir）对子项继承；
 * - 只统计 vaultRoot 与当前根一致的记录。
 */
export function resolveVaultAccess(
  rows: readonly VaultPermission[],
  rootPath: string | null | undefined,
  path: string,
): VaultAccess {
  const access: VaultAccess = { denyRead: false, denyWrite: false }
  let target = ''
  try {
    target = normalizeVaultPath(path)
  } catch {
    return { denyRead: true, denyWrite: true }
  }
  if (!target || !rootPath) return access

  for (const row of rows) {
    if (!isPermissionActive(row, rootPath)) continue
    const same = fold(row.path) === fold(target)
    if (!same && (row.kind !== 'dir' || !isSameOrDescendant(row.path, target))) continue
    if (row.denyRead) {
      access.denyRead = true
      if (!same) access.readFrom = longer(access.readFrom, row.path)
    }
    if (row.denyWrite) {
      access.denyWrite = true
      if (!same) access.writeFrom = longer(access.writeFrom, row.path)
    }
  }
  return access
}

/** 找出某个路径自身的权限记录（不含继承），大小写不敏感 */
export function findOwnPermission(
  rows: readonly VaultPermission[],
  rootPath: string | null | undefined,
  path: string,
): VaultPermission | undefined {
  if (!rootPath) return undefined
  const target = fold(path)
  return rows.find((row) => isPermissionActive(row, rootPath) && fold(row.path) === target)
}
