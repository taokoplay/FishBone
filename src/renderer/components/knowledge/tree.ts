import type { VaultDocEntry } from '../../../shared/models'

export interface TreeDir {
  name: string
  path: string
  dirs: TreeDir[]
  files: VaultDocEntry[]
}

/** 把扁平文档列表构建成目录树 */
export function buildTree(entries: VaultDocEntry[], folders: string[] = []): TreeDir {
  const root: TreeDir = { name: '', path: '', dirs: [], files: [] }
  const dirMap = new Map<string, TreeDir>([['', root]])

  const ensureDir = (dirPath: string): TreeDir => {
    const cached = dirMap.get(dirPath)
    if (cached) return cached
    const parentPath = dirPath.includes('/') ? dirPath.slice(0, dirPath.lastIndexOf('/')) : ''
    const parent = ensureDir(parentPath)
    const node: TreeDir = { name: dirPath.split('/').pop() ?? dirPath, path: dirPath, dirs: [], files: [] }
    parent.dirs.push(node)
    dirMap.set(dirPath, node)
    return node
  }

  for (const folder of folders) ensureDir(folder)
  for (const entry of entries) ensureDir(entry.dir).files.push(entry)
  return root
}
