/**
 * 「复制给 Agent」：把知识库里的一篇文档 / 一个目录变成一行引用，Agent 粘贴后直接走 FishBone MCP。
 * 怎么读这行引用（直接 read_document、不查项目不列目录、本机路径怎么处理）写在两处：
 * MCP 连接说明（mcp-server.ts 的 instructions）与内置技能 fishbone-skills；这里只负责生成引用本身。
 * 渲染层菜单与验证脚本共用。
 */

import type { VaultFileKind } from './models'

/** doc：Markdown / 文本能按文本读取；dir：目录；binary：图片、PDF、Office 等二进制 */
export type KnowledgeAgentKind = 'doc' | 'dir' | 'binary'

export interface KnowledgeAgentRef {
  /** MCP 的 project 参数按 ID 命中最稳：同名项目不会串 */
  projectId: string
  /** 相对 Vault 根目录的路径（目录带尾斜杠） */
  path: string
  kind: KnowledgeAgentKind
  /** 本机完整路径；二进制 / 读锁走不通 MCP 时给 Agent 直接读文件 */
  absolutePath?: string
  /** 自身或祖先目录已设置「禁止 MCP 读取」 */
  mcpReadDenied?: boolean
}

/** 文件条目的 kind → Agent 读取路线；未知扩展名按二进制处理 */
export function knowledgeAgentKindFor(kind?: VaultFileKind | null): KnowledgeAgentKind {
  return kind === 'doc' || kind === 'text' ? 'doc' : 'binary'
}

/** 本机路径：二进制与读锁都走这条，括号里说明为什么不能走 MCP */
const localFileLine = (reason: string, absolutePath?: string) => (
  absolutePath
    ? `${reason}，读本机文件再继续：${absolutePath}`
    : `${reason}，但取不到本机路径；需要走 MCP 时请在 FishBone 里取消「禁止 MCP 读取」。`
)

export function knowledgeAgentSnippet(ref: KnowledgeAgentRef): string {
  const directory = ref.path.replace(/\/+$/, '')
  if (ref.kind === 'binary') {
    return localFileLine('FishBone 知识库里的二进制文件，MCP 读不出', ref.absolutePath)
  }
  if (ref.mcpReadDenied) {
    return localFileLine(`这篇 FishBone 知识库${ref.kind === 'dir' ? '目录' : '文档'}禁止 MCP 读取`, ref.absolutePath)
  }
  if (ref.kind === 'dir') {
    return `先看这个 FishBone 知识库目录里有什么再继续：project=${ref.projectId} dir=${directory}/`
  }
  return `先读这篇 FishBone 知识库文档再继续（read_document）：project=${ref.projectId} path=${ref.path}`
}
