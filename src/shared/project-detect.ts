/**
 * 拖入文件夹 → 识别为项目。纯函数：主进程读目录清单后交给这里推断，渲染层只展示结论。
 *
 * 三种来源：
 * - manifest：`.fishbone/project.json` 存在且 app=FishBone → 可直接恢复（名字 / 类型 / id 都在）
 * - vault：目录内有 `.obsidian/` 或 `知识库/` → 可绑定为知识库
 * - 代码特征：Package.swift / *.xcodeproj / package.json 等 → 推断支持设备
 */
import { PROJECT_TYPES, type ProjectType } from './models'

export interface ProjectFolderEntry {
  /** 相对被拖入目录的路径，目录以 / 结尾；只列前两层 */
  path: string
  isDirectory: boolean
}

export interface ProjectManifestLite {
  app?: unknown
  schemaVersion?: unknown
  id?: unknown
  name?: unknown
  types?: unknown
}

export interface DetectedProjectFolder {
  /** 文件夹名（去掉尾部斜杠） */
  folderName: string
  /** 读到的 project.json；没有或解析失败为 null */
  manifest: { id: string; name: string; types: ProjectType[]; valid: boolean; reason?: string } | null
  /** 推断出的支持设备；manifest 有效时优先用 manifest 的 */
  types: ProjectType[]
  /** 推断依据，给用户看的说明 */
  evidence: string[]
  /** 可绑定的知识库目录（相对路径）；多个时取第一个 */
  vault: string | null
  /** 目录里有什么值得展示的文件（给确认弹窗做摘要） */
  highlights: string[]
}

/** 代码特征 → 支持设备。顺序即优先级：一个项目同时有 xcodeproj 和 package.json 时，两种都给 */
const CODE_MARKERS: Array<{ test: (entries: ProjectFolderEntry[], names: Set<string>) => boolean; types: ProjectType[]; label: string; fallback?: boolean }> = [
  { test: (_e, names) => has(names, '.xcodeproj') || has(names, '.xcworkspace'), types: ['iOS'], label: 'Xcode 工程' },
  { test: (_e, names) => names.has('Package.swift'), types: ['iOS', 'iPadOS'], label: 'Swift Package' },
  { test: (_e, names) => has(names, '.swiftpm') || names.has('Package@swift-5.9.swift') || names.has('Package@swift-6.0.swift'), types: ['iOS'], label: 'Swift Package' },
  { test: (_e, names) => names.has('AndroidManifest.xml'), types: ['安卓 APP'], label: 'Android 工程' },
  { test: (_e, names) => has(names, '.har') || names.has('module.json5') || names.has('oh-package.json5'), types: ['鸿蒙 APP'], label: '鸿蒙工程' },
  { test: (_e, names) => names.has('app.json') && (names.has('project.config.json') || names.has('sitemap.json')), types: ['微信小程序'], label: '微信小程序' },
  { test: (_e, names) => names.has('project.config.json'), types: ['微信小程序'], label: '小程序配置' },
  { test: (entries) => entries.some((e) => e.path === 'electron/' || e.path === 'src/main/' || e.path === 'src/preload/'), types: ['Mac 桌面端', 'Windows 桌面端'], label: 'Electron 工程' },
  { test: (entries, names) => names.has('tauri.conf.json') || entries.some((e) => e.path === 'src-tauri/'), types: ['Mac 桌面端', 'Windows 桌面端'], label: 'Tauri 工程' },
  /* package.json 是兜底：Electron / Tauri 已在上面命中时不再叠加 Web */
  { test: (_e, names) => names.has('package.json'), types: ['Web'], label: 'Node 工程', fallback: true },
  { test: (_e, names) => names.has('Cargo.toml'), types: ['SDK'], label: 'Rust 包' },
  { test: (_e, names) => has(names, '.podspec') || names.has('Podfile'), types: ['iOS'], label: 'CocoaPods' },
  { test: (_e, names) => names.has('SKILL.md'), types: ['Skills'], label: 'Agent Skill' },
]

/** 根目录下的普通文件，用来给确认弹窗做「检测到 …」摘要 */
const HIGHLIGHT_FILES = new Set([
  'README.md', 'readme.md', 'Package.swift', 'package.json', 'Cargo.toml', 'tauri.conf.json',
  'SKILL.md', 'project.config.json', 'AndroidManifest.xml', 'oh-package.json5', 'app.json',
])

export function detectProjectFolder(
  absolutePath: string,
  entries: ProjectFolderEntry[],
  manifestRaw: ProjectManifestLite | null | 'invalid',
): DetectedProjectFolder {
  const folderName = absolutePath.replace(/\\/g, '/').replace(/\/+$/, '').split('/').pop() || absolutePath

  /* ── manifest ── */
  let manifest: DetectedProjectFolder['manifest'] = null
  if (manifestRaw && manifestRaw !== 'invalid') {
    const app = manifestRaw.app
    const id = typeof manifestRaw.id === 'string' && manifestRaw.id.trim() ? manifestRaw.id.trim() : ''
    const name = typeof manifestRaw.name === 'string' && manifestRaw.name.trim() ? manifestRaw.name.trim() : ''
    const types = Array.isArray(manifestRaw.types)
      ? (manifestRaw.types.filter((t): t is ProjectType => typeof t === 'string' && PROJECT_TYPE_SET.has(t as ProjectType)))
      : []
    if (app !== 'FishBone') manifest = { id, name, types, valid: false, reason: 'project.json 的 app 字段不是 FishBone' }
    else if (!id) manifest = { id, name, types, valid: false, reason: 'project.json 缺少 id' }
    else manifest = { id, name: name || folderName, types, valid: true }
  } else if (manifestRaw === 'invalid') {
    manifest = { id: '', name: folderName, types: [], valid: false, reason: 'project.json 不是合法 JSON' }
  }

  /* ── 顶层文件名集合（去重） ── */
  const topLevel = new Set<string>()
  for (const entry of entries) {
    const first = entry.path.split('/')[0]
    if (first) topLevel.add(entry.isDirectory && entry.path.endsWith('/') ? first : first)
  }
  const nameVariants = new Set<string>()
  for (const name of topLevel) {
    nameVariants.add(name)
    const dot = name.lastIndexOf('.')
    if (dot >= 0) nameVariants.add(name.slice(dot))
  }

  /* ── 代码特征 ── */
  const evidence: string[] = []
  const inferredTypes: ProjectType[] = []
  const matched = CODE_MARKERS.filter((marker) => marker.test(entries, nameVariants))
  const strong = matched.filter((marker) => !marker.fallback)
  for (const marker of strong.length ? strong : matched) {
    evidence.push(marker.label)
    for (const type of marker.types) if (!inferredTypes.includes(type)) inferredTypes.push(type)
  }

  /* ── 知识库 ── */
  let vault: string | null = null
  if (entries.some((e) => e.path === '.obsidian/' || e.path === '.obsidian')) vault = '.'
  else {
    const sub = entries.find((e) => e.isDirectory && /^(知识库|knowledge|docs|wiki|notes)\/$/i.test(e.path))
    if (sub) vault = sub.path.replace(/\/$/, '')
  }
  if (vault) evidence.push(vault === '.' ? '当前目录就是 Obsidian Vault' : `含「${vault}」知识库目录`)

  /* ── 高亮文件 ── */
  const highlights: string[] = []
  for (const entry of entries) {
    const name = entry.path.split('/')[0]
    if (!entry.isDirectory && HIGHLIGHT_FILES.has(name)) highlights.push(name)
  }
  const swiftCount = entries.filter((e) => !e.isDirectory && e.path.toLowerCase().endsWith('.swift')).length
  const mdCount = entries.filter((e) => !e.isDirectory && e.path.toLowerCase().endsWith('.md')).length
  if (swiftCount) highlights.push(`${swiftCount} 个 .swift`)
  if (mdCount && mdCount > 1) highlights.push(`${mdCount} 篇 Markdown`)

  return {
    folderName,
    manifest,
    types: manifest?.valid && manifest.types.length ? manifest.types : inferredTypes,
    evidence,
    vault,
    highlights,
  }
}

const PROJECT_TYPE_SET = new Set<string>(PROJECT_TYPES)

function has(names: Set<string>, suffix: string): boolean {
  for (const name of names) if (name.endsWith(suffix)) return true
  return false
}
