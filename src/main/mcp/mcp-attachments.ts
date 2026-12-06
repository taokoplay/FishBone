import path from 'node:path'
import type { TaskAttachment } from '../../shared/models'
import { storeAttachment } from '../attachment-storage'
import type { AttachmentOwnerKind, ProjectDatabase } from '../db/project-database'
import { resolveDomainProject, type DomainTool } from './mcp-domain'

const MAX_BYTES = 20 * 1024 * 1024
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_BYTES / 3)
const kinds: AttachmentOwnerKind[] = ['inspiration', 'requirement', 'bug']
const ownerFields = {
  kind: { type: 'string', enum: kinds, description: '记录类型：inspiration、requirement 或 bug' },
  id: { type: 'string', minLength: 1, description: '已保存的记录 ID，可用 list_inspirations 或 list_tasks 查询' },
  project: { type: 'string', description: '记录所属项目名称或 ID；仅未归属项目的全局灵感可传空字符串' },
}

const signature = (bytes: Buffer, offset: number, text: string) => bytes.subarray(offset, offset + text.length).equals(Buffer.from(text, 'latin1'))
const isoMedia = (bytes: Buffer) => bytes.length >= 12 && signature(bytes, 4, 'ftyp')
const ebml = (bytes: Buffer) => signature(bytes, 0, '\x1a\x45\xdf\xa3')
const validators: Record<string, (bytes: Buffer) => boolean> = {
  png: (bytes) => signature(bytes, 0, '\x89PNG\r\n\x1a\n'),
  jpg: (bytes) => signature(bytes, 0, '\xff\xd8\xff'),
  jpeg: (bytes) => signature(bytes, 0, '\xff\xd8\xff'),
  gif: (bytes) => signature(bytes, 0, 'GIF87a') || signature(bytes, 0, 'GIF89a'),
  webp: (bytes) => signature(bytes, 0, 'RIFF') && signature(bytes, 8, 'WEBP'),
  heic: isoMedia,
  heif: isoMedia,
  avif: isoMedia,
  bmp: (bytes) => bytes.length >= 14 && signature(bytes, 0, 'BM'),
  mp4: isoMedia,
  mov: (bytes) => isoMedia(bytes) || (bytes.length >= 8 && ['moov', 'mdat', 'wide'].some((atom) => signature(bytes, 4, atom))),
  m4v: isoMedia,
  webm: ebml,
  mkv: ebml,
  ogv: (bytes) => signature(bytes, 0, 'OggS'),
  mp3: (bytes) => signature(bytes, 0, 'ID3') || (bytes.length >= 4 && bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0),
  m4a: isoMedia,
  wav: (bytes) => signature(bytes, 0, 'RIFF') && signature(bytes, 8, 'WAVE'),
  aac: (bytes) => bytes.length >= 7 && bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0,
  pdf: (bytes) => signature(bytes, 0, '%PDF-'),
}
const supportedExtensions = Object.keys(validators).join('、')

function requireOwner(db: ProjectDatabase, args: Record<string, unknown>): { kind: AttachmentOwnerKind; id: string; projectId: string } {
  const { kind, id, project } = args
  if (kind !== 'inspiration' && kind !== 'requirement' && kind !== 'bug') throw new Error('不支持的记录类型')
  if (typeof id !== 'string' || !id.trim()) throw new Error('必须提供已保存的记录 ID')
  if (typeof project !== 'string' || (!project.trim() && !(kind === 'inspiration' && project === ''))) {
    throw new Error('必须提供记录所属的项目；全局灵感可传空字符串')
  }
  const projectId = project === '' ? '' : resolveDomainProject(db, project).id
  return { kind, id, projectId }
}

function decodeUpload(args: Record<string, unknown>) {
  const { fileName, dataBase64 } = args
  // Disallow encoded paths as well as literal separators. The renderer treats attachment paths as URLs.
  if (typeof fileName !== 'string' || Buffer.byteLength(fileName, 'utf8') > 180 || fileName.trim() !== fileName
    || /^[.]|[ .]$|[\\/:*?"<>|%\u0000-\u001f\u007f]/.test(fileName)
    || /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(fileName)) {
    throw new Error('fileName 必须是单个合法文件名（最多 180 字节，不可包含路径）')
  }
  const extension = path.extname(fileName).slice(1).toLowerCase()
  if (!Object.hasOwn(validators, extension)) throw new Error(`不支持该附件类型。支持：${supportedExtensions}`)
  if (typeof dataBase64 !== 'string' || !dataBase64 || dataBase64.length > MAX_BASE64_LENGTH) {
    throw new Error('dataBase64 不能为空，解码后最大 20 MiB')
  }
  // Buffer accepts invalid characters and even truncated data. Require canonical standard base64.
  if (dataBase64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(dataBase64)) throw new Error('dataBase64 必须为标准 Base64')
  const bytes = Buffer.from(dataBase64, 'base64')
  if (bytes.length > MAX_BYTES) throw new Error('附件大小不能超过 20 MiB')
  if (bytes.toString('base64') !== dataBase64) throw new Error('dataBase64 必须为标准 Base64')
  if (!validators[extension](bytes)) throw new Error('附件文件头不符合文件扩展名')
  return { fileName, bytes }
}

function metadata({ path: _storagePath, ...attachment }: TaskAttachment) {
  return attachment
}

const missingRecord = '此项目下找不到对应记录，请重新查询记录 ID 和项目归属'

export const attachmentTools: DomainTool[] = [
  {
    name: 'add_attachment',
    description: '把截图、录屏、设计稿或日志存进需求、BUG 或灵感的附件时使用：先拿到记录 id 再挂，最多 20 MiB。需提供文件名与真实读取后的 Base64 内容；超过几百 KB 建议让用户在客户端拖拽。',
    group: 'tasks',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        ...ownerFields,
        fileName: { type: 'string', minLength: 1, maxLength: 180, description: `文件名，不含路径。支持 ${supportedExtensions}` },
        dataBase64: { type: 'string', minLength: 4, maxLength: MAX_BASE64_LENGTH, description: '标准 Base64 编码的文件内容，无 data URL 前缀。单文件最大 20 MiB。' },
      },
      required: ['kind', 'id', 'project', 'fileName', 'dataBase64'],
      additionalProperties: false,
    },
    async run(db, args, userDataDir) {
      const { kind, id, projectId } = requireOwner(db, args)
      const rows = kind === 'inspiration' ? db.listInspirations(projectId)
        : kind === 'requirement' ? db.listRequirements(projectId) : db.listBugs(projectId)
      if (!rows.some((record) => record.id === id && record.projectId === projectId)) throw new Error(missingRecord)
      const { fileName, bytes } = decodeUpload(args)
      const owner = kind === 'inspiration' ? { inspirationId: id } : { projectId, taskId: id }
      const attachment = await storeAttachment(userDataDir, owner, fileName, bytes)
      // Read and update the latest attachment list in one transaction after the asynchronous save.
      if (!db.mutateAttachments(kind, projectId, id, (current) => [...current, attachment])) throw new Error(missingRecord)
      return { kind, id, attachment: metadata(attachment) }
    },
  },
  {
    name: 'remove_attachment',
    description: '移除附件引用时使用；磁盘文件保留，不影响其他记录。',
    group: 'tasks',
    write: true,
    inputSchema: {
      type: 'object',
      properties: {
        ...ownerFields,
        attachmentId: { type: 'string', minLength: 1, description: '该记录的附件 ID，可用 get_task 或 get_inspiration 获取' },
      },
      required: ['kind', 'id', 'project', 'attachmentId'],
      additionalProperties: false,
    },
    run(db, args) {
      const { kind, id, projectId } = requireOwner(db, args)
      const { attachmentId } = args
      if (typeof attachmentId !== 'string' || !attachmentId.trim()) throw new Error('必须提供附件 ID')
      const next = db.mutateAttachments(kind, projectId, id, (current) => {
        const remaining = current.filter((attachment) => attachment.id !== attachmentId)
        if (remaining.length === current.length) throw new Error('此记录没有该附件，请重新查询附件 ID')
        return remaining
      })
      if (!next) throw new Error(missingRecord)
      return { kind, id, removedAttachmentId: attachmentId }
    },
  },
]
