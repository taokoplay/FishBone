import { constants, promises as fs, type BigIntStats } from 'node:fs'
import path from 'node:path'

export interface SourceFile { path: string; title: string; fingerprint: string }
const signature = (s: BigIntStats): string => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':')

/** Enumerate Markdown metadata only, following the directory authorization granted for this Vault. */
export async function markdownFiles(root: string): Promise<SourceFile[]> {
  const files: SourceFile[] = []
  const walk = async (directory: string) => {
    const entries = await fs.readdir(directory, { withFileTypes: true })
    for (const e of entries) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue
      const abs = path.join(directory, e.name)
      if (e.isDirectory()) { await walk(abs); continue }
      if (!e.isFile() || !/\.md$/i.test(e.name)) continue
      const stat = await fs.lstat(abs, { bigint: true }).catch(() => null)
      if (stat?.isFile()) files.push({ path: path.relative(root, abs).split(path.sep).join('/'), title: path.basename(e.name, path.extname(e.name)), fingerprint: signature(stat) })
    }
  }
  await walk(root)
  return files
}

/** Reject links or a file replaced during the read. An unreadable file loses its cached hits. */
export async function readSource(root: string, file: SourceFile): Promise<string | null> {
  try {
    const abs = path.join(root, file.path)
    const rel = path.relative(root, await fs.realpath(abs))
    if (rel.split(path.sep).join('/').normalize('NFC') !== file.path.normalize('NFC')) return null
    if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return null
    const h = await fs.open(abs, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
    try {
      const stat = await h.stat({ bigint: true })
      if (!stat.isFile() || signature(stat) !== file.fingerprint) return null
      const body = await h.readFile('utf8')
      return signature(await h.stat({ bigint: true })) === file.fingerprint ? body : null
    } finally { await h.close() }
  } catch { return null }
}
