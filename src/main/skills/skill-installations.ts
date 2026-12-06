/**
 * 已安装技能副本的探测与更新。
 * 有侧车（.fishbone-skill.json）才认作 FishBone 装的、允许自动覆盖；没有侧车只提示，覆盖要显式确认。
 */

import fs from 'node:fs'
import path from 'node:path'
import { SKILL_SIDECAR_FILE, readSkill, type BundledSkill } from '../mcp/mcp-skills'
import type { InstalledSkillInfo, SkillInstallRootInfo, SkillOwnership, SkillState } from '../../shared/skills'

/** 扫描结果直接沿用共享类型：渲染层展示的字段与主进程一致，避免两处漂移 */
export type InstalledSkill = InstalledSkillInfo
export type SkillInstallRoot = SkillInstallRootInfo
export type { SkillOwnership, SkillState }

/** 各客户端的默认技能目录：扫描与写入都限定在这里，避免误写别处 */
export function skillInstallRoots(homeDir: string): SkillInstallRoot[] {
  return [
    { id: 'claude-code', label: 'Claude Code', path: path.join(homeDir, '.claude', 'skills') },
    { id: 'codex', label: 'Codex', path: path.join(homeDir, '.codex', 'skills') },
    { id: 'agents', label: 'DSH / PI-Desktop', path: path.join(homeDir, '.agents', 'skills') },
    { id: 'cursor', label: 'Cursor', path: path.join(homeDir, '.cursor', 'skills') },
  ]
}

interface Sidecar {
  skill: string
  sha256: string
  installedAt: string | null
  appVersion: string | null
}

/** 读安装凭据；读不到或格式不对都当作没有（按 foreign 处理） */
function readSidecar(dir: string): Sidecar | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(dir, SKILL_SIDECAR_FILE), 'utf8')) as Record<string, unknown>
    if (typeof parsed.skill !== 'string' || typeof parsed.sha256 !== 'string') return null
    return {
      skill: parsed.skill,
      sha256: parsed.sha256,
      installedAt: typeof parsed.installedAt === 'string' ? parsed.installedAt : null,
      appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : null,
    }
  } catch {
    return null
  }
}

/** 扫描各技能目录：只看子目录下的 SKILL.md，其它文件一律忽略 */
export function inspectSkillInstallations(options: {
  roots: ReadonlyArray<SkillInstallRoot>
  bundled: ReadonlyArray<BundledSkill>
  /** 默认只返回与 FishBone 相关的副本（内置技能或带侧车），避免把用户上百个无关技能铺满设置页 */
  includeUnrelated?: boolean
}): InstalledSkill[] {
  const bundledByName = new Map(options.bundled.map((skill) => [skill.name, skill]))
  const items: InstalledSkill[] = []
  for (const root of options.roots) {
    let names: string[]
    try {
      names = fs.readdirSync(root.path, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    } catch {
      continue
    }
    for (const name of names) {
      const dir = path.join(root.path, name)
      const file = path.join(dir, 'SKILL.md')
      let text: string
      try {
        text = fs.readFileSync(file, 'utf8')
      } catch {
        continue
      }
      const skill = readSkill(name, file, text)
      const bundled = bundledByName.get(name) ?? null
      const sidecar = readSidecar(dir)
      /* 没有内置版本、也没有侧车：这是用户自己的技能，FishBone 既不该管也更新不了 */
      if (!options.includeUnrelated && !bundled && !sidecar) continue
      const ownership: SkillOwnership = !sidecar || sidecar.skill !== name
        ? 'foreign'
        : sidecar.sha256 === skill.sha256 ? 'managed' : 'modified'
      /* 版本落后，或版本相同但内容不同（被手改 / 装的是旧内容），都算需要更新 */
      const state: SkillState = !bundled
        ? 'no-bundled'
        : skill.version < bundled.version
          || (skill.version === bundled.version && skill.sha256 !== bundled.sha256)
          ? 'outdated'
          : skill.version > bundled.version ? 'ahead' : 'current'
      items.push({
        rootId: root.id,
        rootLabel: root.label,
        name,
        dir,
        file,
        version: skill.version,
        sha256: skill.sha256,
        bundledVersion: bundled?.version ?? null,
        ownership,
        state,
        installedAt: sidecar?.installedAt ?? null,
        appVersion: sidecar?.appVersion ?? null,
        updatable: ownership === 'managed' && state === 'outdated',
      })
    }
  }
  return items.sort((left, right) => left.rootId.localeCompare(right.rootId) || left.name.localeCompare(right.name))
}

export interface SkillUpdateResult {
  ok: boolean
  error?: string
  /** 更新后的副本记录，便于界面立即刷新 */
  item?: InstalledSkill
}

/**
 * 覆盖一份副本：写 SKILL.md + 侧车，写完回读校验。
 * 写坏比不写更糟，所以校验不一致直接报错，不谎报成功。
 */
export function applySkillUpdate(options: {
  target: InstalledSkill
  bundled: BundledSkill
  appVersion: string
  now?: string
}): SkillUpdateResult {
  const { target, bundled, appVersion } = options
  try {
    const text = fs.readFileSync(bundled.file, 'utf8')
    fs.mkdirSync(target.dir, { recursive: true })
    fs.writeFileSync(target.file, text, 'utf8')
    fs.writeFileSync(
      path.join(target.dir, SKILL_SIDECAR_FILE),
      `${JSON.stringify({
        skill: bundled.name,
        version: bundled.version,
        sha256: bundled.sha256,
        installedAt: options.now ?? new Date().toISOString(),
        appVersion,
      }, null, 2)}\n`,
      'utf8',
    )
    const written = readSkill(bundled.name, target.file, fs.readFileSync(target.file, 'utf8'))
    if (written.sha256 !== bundled.sha256) return { ok: false, error: '写入后校验不一致，请重试' }
    const updated = inspectSkillInstallations({
      roots: [{ id: target.rootId, label: target.rootLabel, path: path.dirname(target.dir) }],
      bundled: [bundled],
    }).find((item) => item.name === target.name)
    return updated ? { ok: true, item: updated } : { ok: true }
  } catch (error) {
    return { ok: false, error: (error as Error).message }
  }
}
