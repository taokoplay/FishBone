import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { TaskAttachment } from '../shared/models'

const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.heic', '.heif', '.avif', '.bmp'])
const videoExtensions = new Set(['.mp4', '.mov', '.m4v', '.webm', '.ogv', '.mkv'])

function storageSegment(value: string): string {
  return value.replace(/[\\/:*?"<>|%\u0000-\u001f]/g, '-').replace(/^\.+/, '_').trim() || 'file'
}

// A pre-existing link inside the data folder must not redirect an upload.
async function ensureDirectory(directory: string): Promise<void> {
  try {
    await fs.mkdir(directory, { mode: 0o700 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  if (!(await fs.lstat(directory)).isDirectory()) throw new Error('附件目录无效')
}

export async function storeAttachment(
  userDataDir: string,
  owner: { inspirationId: string } | { projectId: string; taskId: string },
  fileName: string,
  bytes: Buffer,
): Promise<TaskAttachment> {
  const root = path.resolve(userDataDir, 'attachments')
  const segments = 'inspirationId' in owner
    ? ['inspirations', owner.inspirationId]
    : [owner.projectId, owner.taskId]
  let directory = root
  await ensureDirectory(directory)
  for (const segment of segments) {
    directory = path.join(directory, storageSegment(segment))
    await ensureDirectory(directory)
  }

  const safeName = storageSegment(fileName)
  const extension = path.extname(safeName)
  const stem = path.basename(safeName, extension)
  const kind = imageExtensions.has(extension.toLowerCase()) ? 'image' : videoExtensions.has(extension.toLowerCase()) ? 'video' : 'file'
  for (let index = 0; ; index += 1) {
    const name = index === 0 ? safeName : `${stem}-${index}${extension}`
    const target = path.join(directory, name)
    try {
      await fs.writeFile(target, bytes, { flag: 'wx', mode: 0o600 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw error
    }
    return { id: randomUUID(), name, kind, size: bytes.byteLength, path: path.relative(root, target).split(path.sep).join('/') }
  }
}
