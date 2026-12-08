/*
 * 从 git tag 批量补录历史版本到 FishBone 项目。
 *
 * 背景：FishBone 项目早期发版只在 git tag 与 GitHub Release 里留记录，
 * 没进 FishBone 的版本表，导致「已发布版本下零条目」——发出去之后没人
 * 知道那一版改了什么。这个脚本把 tag 的附注（= 发版说明）逐条写成版本。
 *
 * 用法（需先 pnpm build）：
 *   ELECTRON_RUN_AS_NODE=1 electron scripts/import-tag-versions.js <projectName>
 *   ELECTRON_RUN_AS_NODE=1 electron scripts/import-tag-versions.js <projectName> --refresh
 *   ELECTRON_RUN_AS_NODE=1 electron scripts/import-tag-versions.js <projectName> --db <path>
 *
 * 说明：
 * - 默认读 App 的真实数据库（补录历史数据是一次性迁移），跑前先备份
 * - 发布时间优先取 GitHub Release 的 publishedAt（用户真正拿到的时刻），
 *   没有 Release 的旧 tag 才用 tag 提交时间
 * - --refresh 会重刷已有版本的 notes / 下载地址 / 发布时间，但**不会覆盖
 *   人工整理过的说明**（notes 含「###」小节的视为已整理）
 */
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')

/* 参数：<projectName> [--refresh] [--db <path>] */
const args = process.argv.slice(2)
const projectName = args.find((a) => !a.startsWith('--')) || 'FishBone'
const channel = 'GitHub Releases'

/** 跑 git 拿输出；失败返回空串（没有 tag 附注 / 不是 git 仓库） */
function git(args) {
  try {
    return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trim()
  } catch {
    return ''
  }
}

/** 全部 tag，按版本号从大到小 */
function listTags() {
  const out = git(['tag', '--sort=v:refname'])
  return out.split('\n').map((tag) => tag.trim()).filter(Boolean).reverse()
}

/** tag 附注正文 */
function tagBody(tag) {
  return git(['tag', '-l', '--format=%(contents)', tag])
}

/** tag 指向的提交时间（Release 未发布时的兜底） */
function tagCommitDate(tag) {
  return git(['log', '-1', '--format=%cI', `${tag}^{commit}`])
}

/** GitHub Release 的实际发布时刻：用户真正拿到的时刻，优先于提交时间 */
function releasePublishedAt(tag) {
  try {
    const out = execFileSync('gh', ['release', 'view', tag, '--json', 'publishedAt', '-q', '.publishedAt'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    }).trim()
    return out && out !== 'null' ? out : ''
  } catch {
    return ''
  }
}

/** 发版说明整理成版本 notes：
 *  - 去掉标题行与空行，首行作为一句话概述
 *  - 保留「新增 / 优化 / 修复 / 注意 / 验证」这类小节，去掉「验证：」这类噪音
 */
function toNotes(body, version) {
  const lines = body.split('\n')
  /* 标题行：第一行通常是「FishBone 0.x.x」或「FishBone 桌面客户端 v0.x.x」 */
  let start = 0
  while (start < lines.length && !lines[start].trim()) start++
  if (start < lines.length && /^FishBone\b/.test(lines[start].trim())) start++
  const kept = []
  for (const line of lines.slice(start)) {
    const text = line.trim()
    if (!text) { kept.push(''); continue }
    /* 「验证：」是构建自检，不是给用户看的内容 */
    if (/^验证[：:]/.test(text)) break
    kept.push(text)
  }
  /* 去掉尾部空行 */
  while (kept.length && !kept[kept.length - 1]) kept.pop()
  /* 首行不是小节标题时，把它提为概述，后面空一行 */
  const out = []
  let first = true
  for (const line of kept) {
    if (first && line && !line.startsWith('#')) { out.push(line, ''); first = false; continue }
    first = false
    out.push(line)
  }
  const text = out.join('\n').trim()
  return text || `v${version} 发布。`
}

/** 小节标题标准化：「新增：」→「### 新增」，保持版本说明的三段式 */
function normalizeSections(text) {
  return text.split('\n').map((line) => {
    const m = /^([新增优化修复变更注意调整]+)[：:]\s*(.*)$/.exec(line.trim())
    if (!m) return line
    const head = m[1]
    const rest = m[2]
    return rest ? `### ${head}\n\n${rest}` : `### ${head}`
  }).join('\n')
}

function main() {
  /* 直接用真实数据库：脚本是补录历史数据的一次性迁移，
   * 需要在 App 的库上跑。默认路径与 App 一致，可用 argv[3] 覆盖。 */
  const dbFlag = args.indexOf('--db')
  const dbPath = dbFlag >= 0 && args[dbFlag + 1]
    ? args[dbFlag + 1]
    : path.join(os.homedir(), 'Library/Application Support/FishBone/fishbone.sqlite')
  if (!fs.existsSync(dbPath)) throw new Error(`找不到数据库：${dbPath}`)
  try {
    const db = new ProjectDatabase(dbPath)
    const project = db.listProjects().find((item) => item.name === projectName)
    if (!project) throw new Error(`找不到项目「${projectName}」，现有：${db.listProjects().map((p) => p.name).join('、')}`)

    /* --refresh：已存在的版本也重刷 notes 与发布时间（补录后修正格式时用） */
    const refresh = process.argv.includes('--refresh')
    const existing = new Map(db.listVersions(project.id).map((v) => [v.version, v]))
    const tags = listTags()
    const created = []
    const skipped = []
    const updated = []
    for (const tag of tags) {
      const version = tag.replace(/^v/, '')
      const prior = existing.get(version)
      if (prior && !refresh) { skipped.push(version); continue }
      const body = tagBody(tag)
      /* Release 时刻优先；没有 Release（如 v0.1.8）就用 tag 提交时间 */
      const date = releasePublishedAt(tag) || tagCommitDate(tag)
      const notes = normalizeSections(toNotes(body, version))
      const fields = {
        notes,
        downloadUrl: `https://github.com/taokoplay/FishBone/releases/tag/${tag}`,
        channelType: channel,
        deviceTypes: ['Mac 桌面端', 'Windows 桌面端', 'Linux'],
      }
      if (prior) {
        /* 已存在：只补 / 修 notes、下载地址与发布时间，不动版本号与关联条目。
         * notes 含「###」小节的说明是人工整理过的（对齐版本说明规范），
         * 不要用 tag 原文覆盖它——原文往往是纯列表，没有概述句。 */
        const curated = typeof prior.notes === 'string' && prior.notes.includes('###')
        const patch = curated
          ? { downloadUrl: fields.downloadUrl, channelType: fields.channelType, deviceTypes: fields.deviceTypes, status: 'released', releaseAt: date }
          : { ...fields, status: 'released', releaseAt: date }
        db.updateVersionContainer(prior.id, patch)
        updated.push({ version, id: prior.id, date, keptNotes: curated })
        continue
      }
      const container = db.createVersionContainer(project.id, { version, ...fields })
      db.updateVersionContainer(container.id, { status: 'released', releaseAt: date })
      created.push({ version, id: container.id, date })
    }

    console.log(`项目「${projectName}」补录完成`)
    console.log(`  新建 ${created.length} 个：${created.map((c) => c.version).join('、') || '无'}`)
    console.log(`  已存在跳过 ${skipped.length} 个：${skipped.join('、') || '无'}`)
    if (updated.length) {
      console.log(`  已存在重刷 ${updated.length} 个：${updated.map((c) => c.version).join('、')}`)
      const kept = updated.filter((c) => c.keptNotes).map((c) => c.version)
      if (kept.length) console.log(`  保留人工整理的说明：${kept.join('、')}`)
    }
    for (const item of created) {
      const after = db.getVersionContainer(item.id)
      console.log(`  v${item.version}  status=${after.status}  releaseAt=${after.releaseAt}  notes=${after.notes ? after.notes.split('\n').length + ' 行' : '空'}`)
    }
    /* 抽查一条 notes 内容 */
    if (created.length) {
      const sample = db.getVersionContainer(created[0].id)
      console.log('\n--- 样例 notes（' + created[0].version + '）---')
      console.log(sample.notes)
    }
  } finally {
    /* better-sqlite3 同步句柄，进程退出即释放 */
  }
}

main()
