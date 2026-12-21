#!/usr/bin/env node
/* 版本列表数据层分页校验：
   同一份数据、同一组查询，SQLite 的 pageVersions 必须与 shared 的纯函数参考实现逐行一致。
   覆盖：四个状态页 × 三种排序 × 升/降序 × 多种分页窗口 + 搜索 / 类型 / 设备 / 渠道筛选。
   未覆盖：按需求 / BUG 筛选（需要先造任务数据），后续接入界面时再补。 */
const assert = require('node:assert')
const fs = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')

const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { pageVersionRows } = require('../dist/shared/version-page.js')

const dbPath = join(fs.mkdtempSync(join(tmpdir(), 'fishbone-version-page-')), 'page.sqlite')
const app = new ProjectDatabase(dbPath)
assert.equal(app.kind, 'sqlite', `应为 sqlite，实际 ${app.kind}`)

/* 关闭示例数据：分页校验要的是自己造的确定数据集 */
const project = app.createProject({ name: '分页校验', types: ['iOS', '安卓 APP', 'Mac 桌面端'] }, { seedSampleData: false })
const pid = project.id

const day = (offset) => new Date(Date.UTC(2026, 0, 1 + offset)).toISOString()

/* ── 造数据：版本号故意取 0.10.0 / 0.6.0 这种「字面去点会排错」的组合 ── */
const createContainer = (version, { status, channel, devices, notes, releaseAt }) => {
  const created = app.createVersionContainer(pid, {
    version,
    channelType: channel,
    deviceTypes: devices,
    notes,
  })
  app.updateVersionContainer(created.id, { status, releaseAt })
  return created.id
}

const v060 = createContainer('0.6.0', { status: 'developing', channel: 'TestFlight', devices: ['iOS', '安卓 APP'], notes: '抽离公共表格' })
const v0100 = createContainer('0.10.0', { status: 'released', channel: 'App Store', devices: ['iOS'], notes: '数据层分页', releaseAt: day(40) })
const v051 = createContainer('0.5.1', { status: 'deprecated', channel: '', devices: [], notes: '旧版本' })
const v200 = createContainer('2.0.0', { status: 'planning', channel: 'TestFlight', devices: ['Mac 桌面端'], notes: '' })
const v123 = createContainer('1.2.3', { status: 'testing', channel: 'TestFlight', devices: ['iOS'], notes: '稳定性' })

app.addVersionBuild({ versionId: v0100, kind: 'production', buildNumber: '1', releasedAt: day(42) })
app.addVersionBuild({ versionId: v060, kind: 'internal', buildNumber: '1', status: 'testing', notes: '内测一' })
app.addVersionBuild({ versionId: v060, kind: 'beta', buildNumber: '2', status: 'released', releasedAt: day(20), channelType: 'TestFlight' })
app.addVersionBuild({ versionId: v051, kind: 'beta', buildNumber: '3', status: 'deprecated', notes: '废弃的公测包' })
app.addVersionBuild({ versionId: v200, kind: 'internal', buildNumber: '4', status: 'planning', notes: '还没开始' })
app.addVersionBuild({ versionId: v123, kind: 'beta', buildNumber: '5', status: 'testing', notes: '稳定性回归' })

/* 版本号排序的回归数据：Build 号与录入顺序（创建时间）故意不一致。
   真实案例：用心读书 v3.0.0 下 Build 14 比 Build 15 晚录入，按创建时间会把 14 排到 15 前面。
   另加两位数 9/10 与历史点分 Build 号，验证按 Build 号自然序而不是字符串序。 */
app.addVersionBuild({ versionId: v060, kind: 'beta', buildNumber: '15', status: 'testing' })
app.addVersionBuild({ versionId: v060, kind: 'beta', buildNumber: '14', status: 'testing' })
app.addVersionBuild({ versionId: v060, kind: 'internal', buildNumber: '9', status: 'released' })
app.addVersionBuild({ versionId: v060, kind: 'internal', buildNumber: '10', status: 'released' })
app.addVersionBuild({ versionId: v060, kind: 'beta', buildNumber: '1.2.13', status: 'released' })
app.addVersionBuild({ versionId: v060, kind: 'beta', buildNumber: '1.2.9', status: 'released' })

const containers = app.listVersions(pid)
const resolvers = {
  containerIdOfRequirement: () => undefined,
  containerIdOfBug: () => undefined,
}

let checked = 0
let firstDiff = null

function verify(query) {
  const actual = app.pageVersions(pid, query)
  const expected = pageVersionRows(containers, query, resolvers)
  const label = `tab=${query.tab} sort=${query.sortKey}/${query.sortDir} limit=${query.limit} offset=${query.offset}` +
    (query.search ? ` search=${query.search}` : '') +
    (query.type ? ` type=${query.type}` : '') +
    (query.device ? ` device=${query.device}` : '') +
    (query.channel ? ` channel=${query.channel}` : '')
  const actualKeys = actual.rows.map((row) => row.key)
  const expectedKeys = expected.rows.map((row) => row.key)
  try {
    assert.deepEqual(actualKeys, expectedKeys, `${label}\n  行不一致`)
    assert.equal(actual.total, expected.total, `${label}\n  total 不一致`)
    assert.deepEqual(actual.counts, expected.counts, `${label}\n  counts 不一致`)
  } catch (error) {
    if (!firstDiff) firstDiff = error.message
    throw error
  }
  checked += 1
  return actual
}

const tabs = ['all', 'open', 'released', 'deprecated']
const sorts = [['version', 'desc'], ['version', 'asc'], ['created', 'desc'], ['created', 'asc'], ['released', 'desc'], ['released', 'asc']]
const windows = [[30, 0], [2, 0], [2, 2], [2, 4], [3, 0], [1, 3]]

for (const tab of tabs) {
  for (const [sortKey, sortDir] of sorts) {
    for (const [limit, offset] of windows) {
      verify({ tab, sortKey, sortDir, limit, offset })
    }
  }
}

/* 筛选维度 */
const filters = [
  { search: '0.6' },
  { search: '内测' },
  { search: '稳定性' },
  { type: 'internal' },
  { type: 'beta' },
  { type: 'formal' },
  { device: 'iOS' },
  { device: '安卓 APP' },
  { device: '__empty__' },
  { channel: 'TestFlight' },
  { channel: 'App Store' },
  { search: '0.6', type: 'beta', channel: 'TestFlight' },
]
for (const filter of filters) {
  for (const tab of tabs) {
    for (const [sortKey, sortDir] of [['version', 'desc'], ['released', 'asc']]) {
      verify({ tab, sortKey, sortDir, limit: 30, offset: 0, ...filter })
      verify({ tab, sortKey, sortDir, limit: 2, offset: 1, ...filter })
    }
  }
}

/* 版本号排序：同一版本容器里的测试包子行必须按 Build 号自然序同向排列（不受录入时间影响） */
const buildOrderOf = (sortKey, sortDir) => app.pageVersions(pid, { tab: 'all', sortKey, sortDir, limit: 100, offset: 0 }).rows
  .filter((row) => row.kind === 'build' && row.container.id === v060)
  .map((row) => row.build.buildNumber)
assert.deepEqual(
  buildOrderOf('version', 'desc'),
  ['15', '14', '10', '9', '2', '1.2.13', '1.2.9', '1'],
  '版本号降序时测试包子行应按 Build 号自然序从大到小（15 在 14 上，10 在 9 上）',
)
assert.deepEqual(
  buildOrderOf('version', 'asc'),
  ['1', '1.2.9', '1.2.13', '2', '9', '10', '14', '15'],
  '版本号升序时测试包子行应按 Build 号自然序从小到大',
)
/* 其他排序保持原语义：测试包子行仍按创建时间倒序（录入越晚越靠前） */
assert.deepEqual(
  buildOrderOf('created', 'desc'),
  ['1.2.9', '1.2.13', '10', '9', '14', '15', '2', '1'],
  '按创建时间降序时测试包子行应保持创建时间倒序，不应改成 Build 号序',
)

/* 分页不重复、不丢行：同一查询逐页拼接应等于一次取全 */
for (const tab of tabs) {
  const full = app.pageVersions(pid, { tab, sortKey: 'version', sortDir: 'desc', limit: 100, offset: 0 })
  const paged = []
  for (let offset = 0; offset < full.total; offset += 2) {
    paged.push(...app.pageVersions(pid, { tab, sortKey: 'version', sortDir: 'desc', limit: 2, offset }).rows.map((row) => row.key))
  }
  assert.deepEqual(paged, full.rows.map((row) => row.key), `tab=${tab} 逐页拼接与一次取全不一致`)
  checked += 1
}

/* 聚合值（筛选项 / 设备列宽 / 版本下拉）与单容器读取：和 listVersions 的结果对照 */
const options = app.versionFilterOptions(pid)
const allDevices = new Set()
const allChannels = new Set()
let maxDevices = 0
let hasEmptyDevices = false
for (const container of containers) {
  maxDevices = Math.max(maxDevices, container.deviceTypes?.length ?? 0)
  if (!container.deviceTypes?.length) hasEmptyDevices = true
  for (const type of container.deviceTypes ?? []) allDevices.add(type)
  if (container.channelType) allChannels.add(container.channelType)
  for (const build of container.builds) {
    if (build.kind === 'internal') continue
    for (const type of build.deviceTypes ?? []) allDevices.add(type)
    if (build.channelType) allChannels.add(build.channelType)
  }
}
assert.deepEqual(options.devices, [...allDevices].sort(), 'devices 聚合不一致')
assert.deepEqual(options.channels, [...allChannels].sort(), 'channels 聚合不一致')
assert.equal(options.maxDeviceCount, maxDevices, 'maxDeviceCount 不一致')
assert.equal(options.hasEmptyDevice, hasEmptyDevices, 'hasEmptyDevice 不一致')
assert.deepEqual(options.versions.map((item) => item.id).sort(), containers.map((item) => item.id).sort(), 'versions 列表不一致')
for (const container of containers) {
  const single = app.getVersionContainer(container.id)
  assert.equal(single?.id, container.id, 'getVersionContainer 取不到')
  assert.deepEqual(single?.builds.map((build) => build.id), container.builds.map((build) => build.id), 'getVersionContainer 的 builds 顺序不一致')
}
console.log('[verify-version-page] 聚合值与单容器读取一致:', options.versions.length, '个版本 /', options.devices.length, '种设备 /', options.channels.length, '个渠道')

const sample = app.pageVersions(pid, { tab: 'all', sortKey: 'version', sortDir: 'desc', limit: 30, offset: 0 })
console.log('[verify-version-page] 通过断言:', checked)
console.log('[verify-version-page] 总行数:', sample.total, ' 状态页计数:', JSON.stringify(sample.counts))
console.log('[verify-version-page] 顺序:')
for (const row of sample.rows) {
  const label = row.kind === 'version' ? `v${row.container.version}` : `   └ ${row.build.buildNumber}（${row.build.kind}）`
  console.log('   ', row.kind === 'version' ? '版本行' : '测试包子行', label, '| status =', row.kind === 'version' ? row.container.status : row.build.status)
}
if (firstDiff) {
  console.error('[verify-version-page] 首个差异:', firstDiff)
  process.exit(1)
}
console.log('[verify-version-page] ✅ SQL 实现与参考实现逐行一致')
