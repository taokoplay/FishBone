#!/usr/bin/env node
/* 列表数据层性能基准：
   1) 合成数据（可调量级）：任务清单 / 版本列表在各分页位置、各排序与筛选下的耗时
   2) 真实数据：复制一份本地库再跑同样查询，避免污染原库
   对比基线是改造前的「全量读回内存」，用来量化分页到底省了什么。
   用法：node scripts/bench-lists.js [--tasks 1000] [--versions 60] [--rounds 20] */
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const Database = require('../node_modules/better-sqlite3')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')

const argv = process.argv.slice(2)
const arg = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 ? Number(argv[index + 1]) : fallback
}
const TASKS = arg('tasks', 1000)
const VERSIONS = arg('versions', 60)
const BUILDS_PER_VERSION = 3
const ROUNDS = arg('rounds', 20)
const DROP_INDEX = argv.includes('--drop-index')

const now = Date.now()
const iso = (offsetMs) => new Date(now - offsetMs).toISOString()

/* ── 计时工具：取 p50 / p95，避免单次抖动误导 ── */
function measure(fn, rounds = ROUNDS) {
  fn() // 预热
  const samples = []
  for (let index = 0; index < rounds; index += 1) {
    const start = process.hrtime.bigint()
    fn()
    samples.push(Number(process.hrtime.bigint() - start) / 1e6)
  }
  samples.sort((a, b) => a - b)
  const at = (ratio) => samples[Math.min(samples.length - 1, Math.floor(samples.length * ratio))]
  return { p50: at(0.5), p95: at(0.95) }
}

const fmt = (ms) => `${ms.toFixed(2)}ms`
const row = (label, result) => `  ${label.padEnd(46)} p50 ${fmt(result.p50).padStart(8)}   p95 ${fmt(result.p95).padStart(8)}`

/* ── 1. 合成数据 ── */
function buildSynthetic() {
  const dbPath = join(fs.mkdtempSync(join(tmpdir(), 'fishbone-bench-')), 'bench.sqlite')
  const app = new ProjectDatabase(dbPath)
  const project = app.createProject({ name: '基准测试', types: ['iOS', '安卓 APP'] }, { seedSampleData: false })

  /* 建库后另开一个连接批量灌数据：单事务插入，避免 N 次往返 */
  const raw = new Database(dbPath)
  const insertRequirement = raw.prepare(`INSERT INTO db_requirements
    (id, projectId, title, source, priority, status, category, tags, version, createTime, updateTime)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const insertBug = raw.prepare(`INSERT INTO db_bugs
    (id, projectId, title, severity, status, category, tags, version, fixVersion, createTime, updateTime)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  const insertVersion = raw.prepare(`INSERT INTO db_versions
    (id, projectId, version, channelType, status, notes, createTime, updateTime)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
  const insertBuild = raw.prepare(`INSERT INTO db_version_builds
    (id, projectId, versionId, kind, buildNumber, status, createTime, updateTime, releasedAt)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)

  const statuses = ['inbox', 'evaluating', 'planned', 'doing', 'verifying', 'done', 'dropped']
  const bugStatuses = ['open', 'in_progress', 'pending_verify', 'verified', 'cannot_repro', 'wontfix']
  const categories = ['功能', '优化', '体验', '技术债', '崩溃']
  const tags = ['前端', '后端', '性能', '文档', '回归', '移动端']
  raw.transaction(() => {
    for (let index = 0; index < TASKS; index += 1) {
      const created = iso(index * 3600_000)
      insertRequirement.run(
        `req-${index}`, project.id, `需求 ${index} 号`, '自测',
        `P${index % 4}`, statuses[index % statuses.length],
        categories[index % categories.length], JSON.stringify([tags[index % tags.length], tags[(index + 1) % tags.length]]),
        `0.${index % 30}.0`, created, created,
      )
      insertBug.run(
        `bug-${index}`, project.id, `BUG ${index} 号`, ['blocker', 'critical', 'major', 'minor'][index % 4],
        bugStatuses[index % bugStatuses.length], categories[index % categories.length],
        JSON.stringify([tags[index % tags.length]]), `0.${index % 30}.0`, `0.${(index + 1) % 30}.0`, created, created,
      )
    }
    for (let versionIndex = 0; versionIndex < VERSIONS; versionIndex += 1) {
      const versionId = `ver-${versionIndex}`
      const created = iso(versionIndex * 86400_000)
      insertVersion.run(
        versionId, project.id, `${versionIndex % 3}.${versionIndex}.0`, 'TestFlight',
        ['planning', 'developing', 'testing', 'released', 'deprecated'][versionIndex % 5],
        `版本 ${versionIndex} 说明`, created, created,
      )
      for (let buildIndex = 0; buildIndex < BUILDS_PER_VERSION; buildIndex += 1) {
        insertBuild.run(
          `build-${versionIndex}-${buildIndex}`, project.id, versionId,
          ['production', 'internal', 'beta'][buildIndex],
          String(buildIndex + 1),
          ['released', 'testing', 'planning'][buildIndex],
          created, created, buildIndex === 0 ? created : '',
        )
      }
    }
  })()
  if (DROP_INDEX) {
    /* 对照实验：去掉新加的项目索引，验证它们到底有没有帮上忙 */
    raw.exec('DROP INDEX IF EXISTS idx_requirements_version; DROP INDEX IF EXISTS idx_bugs_version; DROP INDEX IF EXISTS idx_requirements_rank; DROP INDEX IF EXISTS idx_bugs_rank;')
  }
  raw.close()
  return { app, projectId: project.id, dbPath }
}

function benchAgainst(app, projectId, label, taskCount = TASKS, versionCount = VERSIONS) {
  const first = { kind: 'requirements', sortKey: 'priority', sortDir: 'desc', limit: 30, offset: 0 }
  const last = { ...first, offset: Math.max(0, taskCount - 30) }
  const filtered = { ...first, search: '需求 12', tag: '性能', status: 'doing' }
  const bugFirst = { ...first, kind: 'bugs' }
  const versionFirst = { tab: 'all', sortKey: 'version', sortDir: 'desc', limit: 30, offset: 0 }
  const versionLast = { ...versionFirst, offset: Math.max(0, versionCount - 30) }

  console.log(`\n▌${label}`)
  const total = app.pageTasks(projectId, first).total
  const versionTotal = app.pageVersions(projectId, versionFirst).total
  console.log(`  数据量：需求 ${total} 条 · 版本 ${versionCount} 个（${versionTotal} 行含测试包）`)
  console.log(row('任务·首页（重要程度倒序）', measure(() => app.pageTasks(projectId, first))))
  console.log(row('任务·末页（深 offset）', measure(() => app.pageTasks(projectId, last))))
  console.log(row('任务·搜索+标签+状态筛选', measure(() => app.pageTasks(projectId, filtered))))
  console.log(row('任务·BUG 首页', measure(() => app.pageTasks(projectId, bugFirst))))
  console.log(row('版本·首页（版本号倒序）', measure(() => app.pageVersions(projectId, versionFirst))))
  console.log(row('版本·末页（深 offset）', measure(() => app.pageVersions(projectId, versionLast))))
  console.log(row('版本·筛选项聚合', measure(() => app.versionFilterOptions(projectId))))
  /* 改造前基线：全量读回内存（再交给前端排序/筛选/切片） */
  console.log(row('基线·全量读需求（改造前必经）', measure(() => app.listRequirements(projectId))))
  console.log(row('基线·全量读版本（改造前必经）', measure(() => app.listVersions(projectId))))
}

/* ── 跑合成数据 ── */
console.log('='.repeat(78))
console.log(`列表数据层基准  |  任务 ${TASKS} 条 / 版本 ${VERSIONS} 个 × ${BUILDS_PER_VERSION} 包  |  每项 ${ROUNDS} 次取 p50/p95`)
console.log('='.repeat(78))
const synthetic = buildSynthetic()
benchAgainst(synthetic.app, synthetic.projectId, `合成数据（${TASKS} 任务 / ${VERSIONS} 版本）`)

/* ── 跑真实库副本 ── */
const realDb = join(process.env.HOME, 'Library/Application Support/fishbone-desktop-client/fishbone.sqlite')
if (fs.existsSync(realDb)) {
  const copyPath = join(fs.mkdtempSync(join(tmpdir(), 'fishbone-bench-real-')), 'real.sqlite')
  fs.copyFileSync(realDb, copyPath)
  const real = new ProjectDatabase(copyPath)
  const projects = real.listProjects()
  const project = projects.find((item) => real.listRequirements(item.id).length > 0) ?? projects[0]
  if (project) {
    const realTasks = Math.max(1, real.listRequirements(project.id).length)
    const realVersions = Math.max(1, real.listVersions(project.id).length)
    benchAgainst(real, project.id, `真实库副本（${project.name}）`, realTasks, realVersions)
  } else {
    console.log('\n▌真实库副本：没有可用项目，跳过')
  }
} else {
  console.log('\n▌真实库副本：未找到本地库，跳过')
}

console.log('\n说明：改造前界面每次都先全量读回再在前端排序/切片，成本随数据量线性增长；')
console.log('      现在单页成本基本恒定，只有「末页深 offset」会随页码变慢（SQLite 需要跳过前面的行）。')
