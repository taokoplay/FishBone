import type { ProjectMeta, ProjectType } from './models'

/**
 * 项目扩展信息（Project.meta）的规范词表与按类型清单。
 *
 * 这是 UI 提示 / MCP 描述 / fishbone-skills 文档共同引用的「单一来源」：
 * - 键名固定，不写同义键；
 * - 单值是字符串，两个及以上同类值用同名字段建一层分组；
 * - 按支持设备推导形态：SDK / Skills 优先；有客户端类型才算 App；只有 Web 才算 Web。
 */

export type ProjectMetaForm = 'app' | 'web' | 'sdk' | 'skills' | 'generic'

/** 显示名和兼容别名只用于识别；推荐添加时仍写规范键，不改存量字段。 */
const fields: Record<string, { en: string; hint: [string, string]; aliases?: string[] }> = {
  英文名称: { en: 'English name', hint: ['对外使用的英文产品名', 'Product name in English'], aliases: ['英文名'] },
  官网: { en: 'Website', hint: ['产品官网或主页', 'Official website or homepage'], aliases: ['官方网站'] },
  'Git 仓库': { en: 'Git repository', hint: ['远程 Git 仓库地址', 'Remote Git repository URL'], aliases: ['仓库', '仓库地址', 'Git 仓库地址', 'Git 地址', 'Git repo'] },
  下载地址: { en: 'Download URL', hint: ['商店页面或安装包链接', 'Store page or installer URL'], aliases: ['下载链接', 'App Store 地址', 'App Store 链接'] },
  访问地址: { en: 'Web URL', hint: ['网站访问链接', 'Web application URL'], aliases: ['访问链接'] },
  文档: { en: 'Documentation', hint: ['使用或接入文档链接', 'User or integration guide URL'], aliases: ['文档地址', '文档链接'] },
  'Bundle ID': { en: 'Bundle ID', hint: ['例如 com.example.app', 'e.g. com.example.app'], aliases: ['Bundle Identifier'] },
  包名: { en: 'Package name', hint: ['应用包名或 SDK 包名', 'App or SDK package name'] },
  AppID: { en: 'AppID', hint: ['微信小程序 AppID', 'WeChat Mini Program AppID'] },
  入口: { en: 'Entry URL', hint: ['小程序入口链接', 'Mini Program entry URL'] },
  安装地址: { en: 'Install URL', hint: ['Skills 安装链接', 'Skill installation URL'] },
  适配宿主: { en: 'Supported hosts', hint: ['支持的 AI 宿主', 'Compatible AI hosts'] },
}

const normalizeKey = (name: string) => name.replace(/\s+/g, '').toLowerCase()
const fieldNames = new Map<string, string>()
for (const [key, spec] of Object.entries(fields)) {
  for (const name of [key, spec.en, ...(spec.aliases ?? [])]) fieldNames.set(normalizeKey(name), key)
}

export function projectMetaFieldKey(name: string): string | undefined {
  return fieldNames.get(normalizeKey(name))
}

export function projectMetaFieldLabel(key: string, locale: string): string {
  return locale === 'en' && Object.hasOwn(fields, key) ? fields[key].en : key
}

export function projectMetaFieldHint(name: string, locale: string): string {
  const key = projectMetaFieldKey(name)
  return key ? fields[key].hint[locale === 'en' ? 1 : 0] : ''
}

/** 客户端类型：勾了其中任意一个（且没有 SDK/Skills）即按 App 的模板推荐 */
const CLIENT_TYPES: readonly ProjectType[] = [
  'iOS', 'iPadOS', 'Apple Watch', '安卓 APP', '鸿蒙 APP', '微信小程序',
  'Mac 桌面端', 'Windows 桌面端', 'Linux', '安卓桌面端',
]
const APPLE_APP_TYPES: readonly ProjectType[] = ['iOS', 'iPadOS', 'Apple Watch']
const ANDROID_APP_TYPES: readonly ProjectType[] = ['安卓 APP', '安卓桌面端']
const HARMONY_APP_TYPES: readonly ProjectType[] = ['鸿蒙 APP']
const DESKTOP_APP_TYPES: readonly ProjectType[] = ['Mac 桌面端', 'Windows 桌面端', 'Linux']

/** 由支持设备判定扩展信息形态。SDK / Skills 的 types 里会有平台，不能因此当成 App。 */
export function projectMetaForm(types?: readonly string[] | null): ProjectMetaForm {
  const set = new Set(types ?? [])
  if (set.has('Skills')) return 'skills'
  if (set.has('SDK')) return 'sdk'
  if (CLIENT_TYPES.some((type) => set.has(type))) return 'app'
  if (set.has('Web')) return 'web'
  return 'generic'
}

export interface ProjectMetaFieldSpec {
  /** 规范键名，直接写进 Project.meta（或作为分组名） */
  key: string
  /** required = 对外发布时应填；suggested = 建议补充 */
  level: 'required' | 'suggested'
  /** 同类值超过一个时，分组里建议使用的行名（仅是引导，不强制） */
  rows?: readonly string[]
}

/**
 * 按当前支持设备返回推荐字段（顺序即 UI 展示顺序）。
 * 未选类型只给通用字段；SDK / Skills 优先（它们的 types 里常有 iOS 等支持平台，不算 App）。
 * App / Web 的支持设备可多选，按设备族取并集（例如 iOS + Web 同时要下载地址与访问地址）。
 */
export function projectMetaFieldSpecs(types?: readonly string[] | null): ProjectMetaFieldSpec[] {
  const set = new Set(types ?? [])
  const form = projectMetaForm(types)
  const out: ProjectMetaFieldSpec[] = []
  const index = new Map<string, number>()
  const add = (key: string, level: ProjectMetaFieldSpec['level'], rows?: readonly string[]) => {
    if (key === 'Git 仓库') rows = ['GitHub', 'Gitee', 'GitLab']
    const at = index.get(key)
    if (at !== undefined) {
      const current = out[at]
      if (current.level === 'suggested' && level === 'required') {
        out[at] = rows ? { key, level, rows } : { key, level }
      } else if (rows && !current.rows) {
        out[at] = { ...current, rows }
      }
      return
    }
    index.set(key, out.length)
    out.push(rows ? { key, level, rows } : { key, level })
  }

  if (form === 'generic') {
    add('英文名称', 'suggested')
    add('官网', 'suggested')
    add('Git 仓库', 'suggested')
    add('文档', 'suggested')
    return out
  }

  add('英文名称', 'required')
  add('官网', 'suggested')

  if (form === 'sdk') {
    add('包名', 'required', ['SPM', 'CocoaPods', 'npm', 'Maven'])
    add('文档', 'required')
    add('Git 仓库', 'suggested')
    return out
  }

  if (form === 'skills') {
    add('安装地址', 'required', ['市场', 'GitHub'])
    add('文档', 'required')
    add('Git 仓库', 'suggested')
    add('适配宿主', 'suggested')
    return out
  }

  /* App / Web：按支持设备族取并集。微信小程序用「入口」而不是「下载地址」。 */
  const apple = APPLE_APP_TYPES.some((type) => set.has(type))
  const androidOrHarmony = ANDROID_APP_TYPES.some((type) => set.has(type)) || HARMONY_APP_TYPES.some((type) => set.has(type))
  const miniProgram = set.has('微信小程序')
  const desktop = DESKTOP_APP_TYPES.some((type) => set.has(type))
  if (apple || androidOrHarmony || desktop) {
    add('下载地址', 'required', ['App Store', 'TestFlight', 'Google Play', '官网', 'GitHub Releases'])
  }
  if (apple) add('Bundle ID', 'required')
  if (androidOrHarmony) add('包名', 'required')
  if (miniProgram) {
    add('AppID', 'required')
    add('入口', 'required', ['小程序码', '主页', '体验版'])
  }
  // macOS 不一定走 App Store：App Store 应用建议补 Bundle ID，但不强制
  if (set.has('Mac 桌面端')) add('Bundle ID', 'suggested')
  if (set.has('Web')) add('访问地址', 'required', ['线上', '测试', '控制台'])
  add('文档', 'suggested')
  add('Git 仓库', 'suggested')
  return out
}

/** meta 的 MCP 入参校验：只接受字符串或一层「字符串 → 字符串」分组。空值清理留给数据层。 */
export function validateProjectMeta(raw: unknown):
  | { ok: true; meta: ProjectMeta }
  | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'meta 需为键值对对象（如 {"官网": "https://…", "Bundle ID": "com.x.y"}），分组值是字符串键值对象，传 {} 清空' }
  }
  const out: ProjectMeta = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string') {
      out[key] = value
      continue
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, error: 'meta 的每一项需为字符串，或为字段名到字符串值的分组对象（只支持一层分组）' }
    }
    const fields: Record<string, string> = {}
    for (const [field, fieldValue] of Object.entries(value as Record<string, unknown>)) {
      if (typeof fieldValue !== 'string') {
        return { ok: false, error: 'meta 的每一项需为字符串，或为字段名到字符串值的分组对象（只支持一层分组）' }
      }
      fields[field] = fieldValue
    }
    out[key] = fields
  }
  return { ok: true, meta: out }
}

/** 给 MCP 工具描述用的一句话标准；skill 文档里展开。 */
export const PROJECT_META_STANDARD_HINT =
  '项目资料按类型补：对外 App 至少「英文名称」「下载地址」（多条渠道时建同名分组）、Bundle ID / 包名、有则填「Git 仓库」；Web 填「访问地址」；SDK 填「包名」「文档」；Skills 填「安装地址」「文档」。单值写字符串，多个同类值用同名字段做一层分组。'

/** 未出现 / 已添加未填 / 已有值。按用途分组时看子键；按渠道分组时只看组名。 */
export function projectMetaFieldStates(meta?: ProjectMeta, types: readonly string[] = []): Map<string, boolean> {
  const states = new Map<string, boolean>()
  const appleOnly = projectMetaForm(types) === 'app' && APPLE_APP_TYPES.some(type => types.includes(type))
    && ![...ANDROID_APP_TYPES, ...HARMONY_APP_TYPES].some(type => types.includes(type))
  const record = (name: string, value: string) => {
    const key = projectMetaFieldKey(name) ?? name.trim()
    if (!key) return
    const text = value.trim()
    states.set(key, states.get(key) || Boolean(text))
    // 早期 Apple 项目常用「包名」记录反向域名；跨端项目仍分别核对两种标识。
    if (appleOnly && key === '包名' && /^[\w-]+(?:\.[\w-]+)+$/.test(text)) states.set('Bundle ID', true)
  }
  for (const [name, value] of Object.entries(meta ?? {})) {
    if (typeof value === 'string') record(name, value)
    else if (projectMetaFieldKey(name)) {
      // 如「下载地址 → 官网」不代表项目本身已填「官网」。
      const first = Object.entries(value).find(([label, url]) => label.trim() && url.trim())
      record(name, first?.[1] ?? '')
    } else {
      for (const [label, text] of Object.entries(value)) record(label, text)
    }
  }
  return states
}

export function projectMetaHasValue(meta: ProjectMeta | undefined, key: string, types?: readonly string[]): boolean {
  return projectMetaFieldStates(meta, types).get(key) === true
}
