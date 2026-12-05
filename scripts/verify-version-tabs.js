#!/usr/bin/env node
/* 版本迭代 tab 计数（dist/shared/version-tab-scope.js）
   规则：版本行 + 内测/公测行各算一行，两层各按自己的状态归页；
   tab 上的数字必须等于该状态页真正渲染的行数，否则就是「统计数量对不上列表」。 */
const assert = require('node:assert')
const {
  statusMatchesTab,
  buildInTab,
  testBuildsInTab,
  groupsInTab,
  countTabRows,
  pageWindow,
  listEntriesInTab,
} = require('../dist/shared/version-tab-scope.js')

let seq = 0
const mkBuild = (kind, status) => ({
  id: `b${++seq}`,
  projectId: 'p',
  versionId: 'v',
  kind,
  buildNumber: String(seq),
  status,
  releasedAt: '',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})
const mkVersion = (id, version, status, builds) => ({
  id,
  projectId: 'p',
  version,
  status,
  builds,
  requirementCount: 0,
  bugCount: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const allVisible = () => true

/* 典型形态：已发布版本下还挂着开发中的内测包（用心读书导入后的真实形状） */
const releasedVersion = mkVersion('v1', '2.6.3', 'released', [
  mkBuild('internal', 'developing'),
  mkBuild('internal', 'developing'),
  mkBuild('production', 'released'),
])
const openVersion = mkVersion('v2', '3.0.0', 'developing', [
  mkBuild('internal', 'developing'),
  mkBuild('internal', 'planning'),
  mkBuild('beta', 'testing'),
])
const deprecatedVersion = mkVersion('v3', '1.0.0', 'deprecated', [
  mkBuild('internal', undefined),
])
const containers = [releasedVersion, openVersion, deprecatedVersion]

/** 按组件同样的渲染规则数一遍行数：版本行（仅当自己命中状态页）+ 命中的测试包行 */
function renderedRows(tab, isVisible = allVisible) {
  return groupsInTab(containers, tab, isVisible).reduce((total, container) => (
    total
    + (statusMatchesTab(container.status, tab) ? 1 : 0)
    + testBuildsInTab(container, tab, isVisible).length
  ), 0)
}

/* 1. 「全部」把测试包行算进来：3 个版本 + 6 个内测/公测包（正式包不重复计） */
assert.equal(countTabRows(containers, 'all', allVisible), 9, '全部应把内测/公测行一起算')
assert.equal(renderedRows('all'), 9, '全部 tab 的渲染行数要和计数一致')

/* 2. 「进行中」两层各按自己的状态：已发布版本下的开发中包也算进行中 */
assert.equal(countTabRows(containers, 'open', allVisible), 6, '进行中 = 1 个开发中版本 + 5 个进行中测试包')
assert.equal(renderedRows('open'), 6, '进行中 tab 的渲染行数要和计数一致')
const openGroupIds = groupsInTab(containers, 'open', allVisible).map((item) => item.id)
assert.deepEqual(openGroupIds, ['v1', 'v2'], '进行中应带出「已发布版本 + 进行中测试包」这一组，否则计数里的包行无处可显示')

/* 3. 「已发布」只算 released 行，开发中的包不算进来 */
assert.equal(countTabRows(containers, 'released', allVisible), 1, '已发布只算 released 行')
assert.equal(renderedRows('released'), 1, '已发布 tab 的渲染行数要和计数一致')

/* 4. 「已废弃」：没有状态的旧包不冒充任何状态页，只在「全部」出现 */
assert.equal(countTabRows(containers, 'deprecated', allVisible), 1, '已废弃只算 deprecated 行')
assert.equal(renderedRows('deprecated'), 1, '已废弃 tab 的渲染行数要和计数一致')
assert.equal(buildInTab({ kind: 'internal', status: undefined }, 'all'), true, '无状态旧包应出现在全部')
assert.equal(buildInTab({ kind: 'internal', status: undefined }, 'open'), false, '无状态旧包不应计入进行中')
assert.equal(buildInTab({ kind: 'production', status: 'released' }, 'all'), false, '正式包由版本行代表，不重复计')

/* 5. 每个状态页的行数 + 无状态包 = 全部：同一行不会被两个状态页重复统计 */
const perTab = ['open', 'released', 'deprecated'].reduce((total, tab) => total + countTabRows(containers, tab, allVisible), 0)
assert.equal(perTab + 1, countTabRows(containers, 'all', allVisible), '同一行不应被两个状态页重复统计')

/* 6. 类型 / 关键词筛选（isBuildVisible=false 的包）不计数，也不渲染 */
const internalOnly = (container, build) => build.kind === 'internal'
assert.equal(countTabRows(containers, 'all', internalOnly), 8, '类型筛选后计数应跟着少')
assert.equal(renderedRows('all', internalOnly), 8, '类型筛选后渲染行数仍要和计数一致')
assert.equal(countTabRows(containers, 'open', internalOnly), 5, '类型筛选中「进行中」应只数内测包')
assert.equal(renderedRows('open', internalOnly), 5, '类型筛选中「进行中」渲染行数仍要和计数一致')

/* 7. 全部包都被筛掉时，计数只剩版本行 */
const noneVisible = () => false
assert.deepEqual(
  ['all', 'open', 'released', 'deprecated'].map((tab) => countTabRows(containers, tab, noneVisible)),
  [3, 1, 1, 1],
  '测试包全被筛掉时只剩版本行',
)

/* 8. 空项目：四个状态页都是 0，不能出现 -0 / NaN */
assert.deepEqual(
  ['all', 'open', 'released', 'deprecated'].map((tab) => countTabRows([], tab, allVisible)),
  [0, 0, 0, 0],
  '空项目四个状态页都应为 0',
)


/* 9. 分页：用心读书全部 265 行、每页 50 行 → 6 页，末页只渲染剩余 15 行 */
assert.deepEqual(pageWindow(265, 50, 1), { totalPages: 6, currentPage: 1, start: 0, end: 50 }, '第一页应切 0..50')
assert.deepEqual(pageWindow(265, 50, 2), { totalPages: 6, currentPage: 2, start: 50, end: 100 }, '第二页应切 50..100')
assert.deepEqual(pageWindow(265, 50, 6), { totalPages: 6, currentPage: 6, start: 250, end: 265 }, '末页只切剩余行')
assert.deepEqual(pageWindow(100, 50, 2), { totalPages: 2, currentPage: 2, start: 50, end: 100 }, '整除时不应多出一页')

/* 10. 分页边界：越界页码 / 非法每页行数 / 空列表都要收敛，不能出现空页或重复行 */
assert.deepEqual(pageWindow(265, 50, 0), { totalPages: 6, currentPage: 1, start: 0, end: 50 }, '页码 0 应收敛到第 1 页')
assert.deepEqual(pageWindow(265, 50, 99), { totalPages: 6, currentPage: 6, start: 250, end: 265 }, '页码越界应收敛到末页')
assert.deepEqual(pageWindow(0, 50, 3), { totalPages: 1, currentPage: 1, start: 0, end: 0 }, '空列表只有 1 页且不切行')
assert.deepEqual(pageWindow(10, 0, 1), { totalPages: 10, currentPage: 1, start: 0, end: 1 }, '每页行数非法时按 1 行兜底')
assert.deepEqual(pageWindow(265, 50, 1.9), { totalPages: 6, currentPage: 1, start: 0, end: 50 }, '页码取整不应跳页')


/* 11. 渲染序列 = 计数：分页切的是同一份序列，逐页拼起来必须恰好等于完整序列（不重不漏） */
for (const tab of ['all', 'open', 'released', 'deprecated']) {
  const entries = listEntriesInTab(containers, tab, allVisible)
  assert.equal(entries.length, countTabRows(containers, tab, allVisible), `${tab}：序列行数应等于 tab 计数`)
  const size = 4
  const pages = []
  for (let page = 1; page <= Math.ceil(entries.length / size) || page === 1; page += 1) {
    const { start, end } = pageWindow(entries.length, size, page)
    pages.push(...entries.slice(start, end))
  }
  assert.deepEqual(pages.map((entry) => entry.key), entries.map((entry) => entry.key), `${tab}：逐页拼接应覆盖全序列且不重复`)
  /* 版本行必须排在自己的测试包行之前，分页切断分组时也不会出现包子行跑到组头上面 */
  const firstBuildIndex = entries.findIndex((entry) => entry.kind === 'build')
  const lastVersionIndex = entries.reduce((last, entry, index) => (entry.kind === 'version' ? index : last), -1)
  if (firstBuildIndex >= 0) {
    const containerId = entries[firstBuildIndex].container.id
    const versionIndex = entries.findIndex((entry) => entry.kind === 'version' && entry.container.id === containerId)
    assert(versionIndex === -1 || versionIndex < firstBuildIndex, `${tab}：版本行应在自己的测试包行之前`)
    assert(lastVersionIndex >= 0, `${tab}：应至少有一个版本行`)
  }
}

console.log('verify-version-tabs: 11 组断言全部通过（tab 计数 = 该状态页渲染行数，含内测/公测行；分页窗口与渲染序列收敛一致）')
