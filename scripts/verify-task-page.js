#!/usr/bin/env node
/* 任务清单（需求 / BUG）数据层分页校验：
   同一份数据、同一组查询，SQLite 的 pageTasks 必须与 shared 的纯函数参考实现逐行一致。
   覆盖：两种任务 × 三种排序 × 升/降序 × 多种分页窗口 + 搜索 / 状态 / 版本 / 分类 / 标签筛选。
   未覆盖：关联灵感筛选（需要造灵感数据），后续补。 */
const assert = require('node:assert')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { pageTaskRows, taskFilterOptionsOf } = require('../dist/shared/task-page.js')

const dbPath = join(fs.mkdtempSync(join(tmpdir(), 'fishbone-task-page-')), 'page.sqlite')
const app = new ProjectDatabase(dbPath)
assert.equal(app.kind, 'sqlite', `应为 sqlite，实际 ${app.kind}`)

const project = app.createProject({ name: '任务分页校验' }, { seedSampleData: false })
const pid = project.id

const container = app.createVersionContainer(pid, { version: '0.6.0' })

app.createRequirement(pid, { title: '抽离公共表格', priority: 'P1', status: 'doing', category: '技术方案', tags: ['重构', '表格'] })
app.createRequirement(pid, { title: '排序下推到接口', priority: 'P0', status: 'planned', category: '技术方案', tags: ['重构'], versionId: container.id })
app.createRequirement(pid, { title: '没有优先级的需求', status: 'inbox' })
app.createRequirement(pid, { title: '中文优先级遗留', priority: '紧急', status: 'doing' })
app.createRequirement(pid, { title: '优先级被清空', priority: '', status: 'inbox' })
app.createRequirement(pid, { title: '未分配版本', priority: 'P3', status: 'done', category: '体验', tags: ['体验'] })

app.createBug(pid, { title: '列表不刷新', severity: 'major', status: 'open', category: '功能', tags: ['刷新'], fixVersion: '0.6.0' })
app.createBug(pid, { title: '启动崩溃', severity: 'blocker', status: 'in_progress', category: '崩溃' })
app.createBug(pid, { title: '没有严重程度的 BUG', status: 'open' })
app.createBug(pid, { title: '偶现白屏', severity: 'minor', status: 'verified', tags: ['体验'] })
app.createBug(pid, { title: '严重程度被清空', severity: '', status: 'open' })

let checked = 0

function verify(query) {
  const source = query.kind === 'requirements' ? app.listRequirements(pid) : app.listBugs(pid)
  const actual = app.pageTasks(pid, query)
  const expected = pageTaskRows(source, query)
  const label = `${query.kind} sort=${query.sortKey}/${query.sortDir} limit=${query.limit} offset=${query.offset}` +
    (query.search ? ` search=${query.search}` : '') +
    (query.status ? ` status=${query.status}` : '') +
    (query.version ? ` version=${query.version}` : '') +
    (query.category ? ` category=${query.category}` : '') +
    (query.tag ? ` tag=${query.tag}` : '')
  assert.deepEqual(actual.rows.map((row) => row.id), expected.rows.map((row) => row.id), `${label}\n  行不一致`)
  assert.equal(actual.total, expected.total, `${label}\n  total 不一致`)
  checked += 1
  return actual
}

const kinds = ['requirements', 'bugs']
const sorts = [['priority', 'desc'], ['priority', 'asc'], ['created', 'desc'], ['created', 'asc'], ['updated', 'desc'], ['updated', 'asc']]
const windows = [[30, 0], [2, 0], [2, 2], [1, 3]]

for (const kind of kinds) {
  for (const [sortKey, sortDir] of sorts) {
    for (const [limit, offset] of windows) {
      verify({ kind, sortKey, sortDir, limit, offset })
    }
  }
}

const filters = [
  { search: '表格' },
  { search: 'bug' },
  { status: 'doing' },
  { status: 'open' },
  { version: '0.6.0' },
  { category: '技术方案' },
  { category: '崩溃' },
  { tag: '重构' },
  { tag: '体验' },
  { search: '抽离', tag: '表格', status: 'doing' },
]
for (const kind of kinds) {
  for (const filter of filters) {
    verify({ kind, sortKey: 'priority', sortDir: 'desc', limit: 30, offset: 0, ...filter })
    verify({ kind, sortKey: 'updated', sortDir: 'desc', limit: 2, offset: 1, ...filter })
  }
}

/* 逐页拼接 = 一次取全 */
for (const kind of kinds) {
  const full = app.pageTasks(pid, { kind, sortKey: 'priority', sortDir: 'desc', limit: 100, offset: 0 })
  const paged = []
  for (let offset = 0; offset < full.total; offset += 2) {
    paged.push(...app.pageTasks(pid, { kind, sortKey: 'priority', sortDir: 'desc', limit: 2, offset }).rows.map((row) => row.id))
  }
  assert.deepEqual(paged, full.rows.map((row) => row.id), `${kind} 逐页拼接与一次取全不一致`)
  checked += 1
}

/* 筛选项现在由独立接口返回：与全量数据的聚合结果对照 */
for (const kind of kinds) {
  const source = kind === 'requirements' ? app.listRequirements(pid) : app.listBugs(pid)
  assert.deepEqual(app.taskFilterOptions(kind, pid), taskFilterOptionsOf(source), `${kind} 筛选项不一致`)
  checked += 1
}

const sample = app.pageTasks(pid, { kind: 'requirements', sortKey: 'priority', sortDir: 'desc', limit: 30, offset: 0 })
console.log('[verify-task-page] 通过断言:', checked)
console.log('[verify-task-page] 需求总数:', sample.total, '| 筛选项:', JSON.stringify(app.taskFilterOptions('requirements', pid)))
console.log('[verify-task-page] 顺序:')
for (const row of sample.rows) {
  console.log('   ', row.priority ?? row.severity ?? '(未填)', '|', row.title, '|', row.status)
}
console.log('[verify-task-page] ✅ SQL 实现与参考实现逐行一致')
