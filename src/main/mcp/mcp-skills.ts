/** 随 App 打包的 Agent 技能：以 MCP resources 暴露，客户端读取后自行写入技能目录 */

import fs from 'node:fs/promises'
import path from 'node:path'
import type { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { ListResourcesRequestSchema, ReadResourceRequestSchema } from '@modelcontextprotocol/sdk/types.js'

/** 工具目录与校验器只依赖静态 schema：缓存一次，供每个 HTTP 会话复用 */
export interface FishboneMcpOptions {
  /** 随 App 打包的技能目录：通过 MCP resources 暴露，供 Agent 自行取用安装 */
  skillsDir?: string
  /** 这次请求用的凭证名：写进调用记录，便于按客户端筛选 */
  clientName?: string
}

/** 技能目录里可用的技能（子目录 + SKILL.md） */
export async function listBundledSkills(skillsDir: string | undefined) {
  if (!skillsDir) return []
  const entries = await fs.readdir(skillsDir, { withFileTypes: true }).catch(() => [])
  const skills: Array<{ name: string; description: string; file: string }> = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const file = path.join(skillsDir, entry.name, 'SKILL.md')
    const text = await fs.readFile(file, 'utf8').catch(() => null)
    if (text === null) continue
    const matched = /^description:\s*(.+)$/m.exec(text)
    skills.push({ name: entry.name, description: matched ? matched[1].trim().slice(0, 200) : '', file })
  }
  return skills.sort((a, b) => a.name.localeCompare(b.name))
}


/** 把内置技能注册成 fishbone://skills/<name> 资源；无目录时返回空列表 */
export function registerSkillResources(server: Server, skillsDir: string | undefined): void {
  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    const skills = await listBundledSkills(skillsDir)
    return {
      resources: skills.map((skill) => ({
        uri: `fishbone://skills/${skill.name}`,
        name: skill.name,
        description: skill.description || 'FishBone MCP 技能',
        mimeType: 'text/markdown',
      })),
    }
  })

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = String(request.params.uri ?? '')
    const matched = /^fishbone:\/\/skills\/([a-z0-9-]+)$/i.exec(uri)
    if (!matched) return { contents: [] }
    const skill = (await listBundledSkills(skillsDir)).find((item) => item.name === matched[1])
    if (!skill) return { contents: [] }
    const text = await fs.readFile(skill.file, 'utf8')
    return { contents: [{ uri, mimeType: 'text/markdown', text }] }
  })
}
