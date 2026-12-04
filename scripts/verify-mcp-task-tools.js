/* MCP 新增能力冒烟：项目创建 + 任务清单字段校验/CRUD + WAL 双进程前提 */
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Database = require('../node_modules/better-sqlite3')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const {
  normalizeTaskKind, parseTaskPatch, validateProjectTypes, matchesTaskFilters,
} = require('../dist/main/tasks/task-fields.js')
const { ORGANIZATION_RULES, ORGANIZATION_RULES_TEXT, KNOWLEDGE_DEFAULT_GROUPS } = require('../dist/main/mcp/mcp-rules.js')
const { TASK_FIELD_NOTES, TASK_FIELD_GUIDE_TEXT, BUG_COLLECT_TEMPLATE, REQUIREMENT_COLLECT_TEMPLATE } = require('../dist/main/mcp/mcp-task-guide.js')

const ok = (result) => {
  assert.equal(result.ok, true, `应解析成功：${JSON.stringify(result)}`)
  return result.patch
}
const bad = (result, re, note) => {
  assert.equal(result.ok, false, `${note} 应被拒绝`)
  assert(re.test(result.error), `${note} 的报错应匹配 ${re}，实际：${result.error}`)
}

/* ── 1. 字段校验与归一化（tasks/task-fields，与 TaskEditor 枚举一致） ── */
assert.equal(normalizeTaskKind('需求'), 'requirements')
assert.equal(normalizeTaskKind('requirements'), 'requirements')
assert.equal(normalizeTaskKind('BUG'), 'bugs')
assert.equal(normalizeTaskKind('缺陷'), 'bugs')
assert.equal(normalizeTaskKind('version'), null)

assert.equal(ok(parseTaskPatch({ title: 'x', priority: '紧急' }, 'requirements', { partial: false })).priority, 'P0', '旧值 紧急→P0')
assert.equal(ok(parseTaskPatch({ title: 'x', priority: '高' }, 'requirements', { partial: false })).priority, 'P1', '旧值 高→P1')
assert.equal(ok(parseTaskPatch({ title: 'x', priority: 'P3' }, 'requirements', { partial: false })).priority, 'P3')
bad(parseTaskPatch({ title: 'x', priority: 'P9' }, 'requirements', { partial: false }), /P0-P3/, '非法优先级')
bad(parseTaskPatch({ title: 'x', priority: 'P1' }, 'bugs', { partial: false }), /severity/, 'BUG 传 priority 应提示改用 severity')
assert.equal(ok(parseTaskPatch({ title: 'x', severity: '致命' }, 'bugs', { partial: false })).severity, 'blocker', '别名 致命→blocker')
bad(parseTaskPatch({ title: 'x', severity: 'major' }, 'requirements', { partial: false }), /priority/, '需求传 severity 应提示改用 priority')
assert.equal(ok(parseTaskPatch({ title: 'x', status: '进行中' }, 'requirements', { partial: false })).status, 'doing')
assert.equal(ok(parseTaskPatch({ title: 'x', status: '待验证' }, 'bugs', { partial: false })).status, 'pending_verify', 'BUG 的 待验证→pending_verify')
bad(parseTaskPatch({ title: 'x', status: '待修复' }, 'requirements', { partial: false }), /status/, '需求不接受 BUG 状态')
const bugField = ok(parseTaskPatch({ title: 'x', reproSteps: '步骤', reproRate: '必现 100%' }, 'bugs', { partial: false }))
assert.equal(bugField.reproRate, 'always', '中文复现概率→always')
bad(parseTaskPatch({ title: 'x', reproSteps: '步骤' }, 'requirements', { partial: false }), /仅 BUG/, '需求的 BUG 专属字段应被拒')
bad(parseTaskPatch({ title: '   ' }, 'requirements', { partial: false }), /title/, '空标题应被拒')
assert.equal(ok(parseTaskPatch({ status: '已完成' }, 'requirements', { partial: true })).status, 'done', 'partial 模式可省 title')
assert.equal(ok(parseTaskPatch({ title: 'x', version: ' v0.2.0 ' }, 'requirements', { partial: false })).version, '0.2.0', '版本号去 v 前缀')
bad(validateProjectTypes(['iOS', '小程序']), /不支持/, '非法项目类型')
const typesCheck = validateProjectTypes(['iOS', 'Web'])
assert.equal(typesCheck.ok, true, '合法项目类型应通过')
assert.deepEqual(typesCheck.types, ['iOS', 'Web'])

bad(parseTaskPatch({ title: 42 }, 'requirements', { partial: false }), /字符串/, '非字符串标题')
bad(parseTaskPatch({ tags: ['ios', 1] }, 'requirements', { partial: true }), /字符串数组/, '非法标签数组')
bad(parseTaskPatch({ buildId: {} }, 'requirements', { partial: true }), /buildId/, '非字符串测试包 ID')
bad(parseTaskPatch({ version: '0.2.0', versionId: 'v-id' }, 'requirements', { partial: true }), /只能提供一个/, '冲突版本参数')
bad(parseTaskPatch({ inspirationIds: ['i1'] }, 'bugs', { partial: true }), /仅需求/, 'BUG 关联灵感')
assert.deepEqual(ok(parseTaskPatch({ versionId: null, buildId: null, inspirationIds: [] }, 'requirements', { partial: true })), { versionId: null, buildId: null, inspirationIds: [] })
assert.deepEqual(ok(parseTaskPatch({ tags: [' 即时 ', '即时', ''] }, 'requirements', { partial: true })).tags, ['即时'])

/* ── 2. 项目创建与守卫（MCP create_project 调用的 DB 方法） ── */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-mcp-task-'))
const dbPath = path.join(tmp, 'task-tools.sqlite')

const app = new ProjectDatabase(dbPath)
assert.equal(app.kind, 'sqlite', '应为 sqlite 存储')
const p = app.createProject({ name: 'MCP 冒烟项目', description: 'MCP 新能力验证', types: ['iOS', 'Web'] })
assert.ok(p.id, '项目应有 id')
assert.equal(app.listRequirements(p.id).length, 3, 'UI 新建项目默认带 3 条示例需求')
assert.equal(app.listBugs(p.id).length, 2, 'UI 新建项目默认带 2 条示例 BUG')
assert.equal(app.listVersions(p.id).length, 1, 'UI 新建项目默认带 1 个示例版本')
const clean = app.createProject({ name: 'MCP 无示例项目' }, { seedSampleData: false })
assert.equal(app.listRequirements(clean.id).length, 0, 'MCP 建项目不应带示例需求')
assert.equal(app.listBugs(clean.id).length, 0, 'MCP 建项目不应带示例 BUG')
assert.equal(app.listVersions(clean.id).length, 0, 'MCP 建项目不应带示例版本')
assert.deepEqual(p.types, ['iOS', 'Web'])
const occupiedDirectory = path.join(tmp, 'already-used')
app.createProject({ name: '占用目录的项目', directory: occupiedDirectory })
assert.throws(() => app.createProject({ name: '冲突项目', directory: occupiedDirectory }), /使用/, '目录占用应被拒')

/* WAL：MCP stdio 进程与 GUI 进程共写的前提 */
const probe = new Database(dbPath)
assert.equal(probe.pragma('journal_mode', { simple: true }), 'wal', '应启用 WAL 日志模式')
probe.close()

/* ── 3. 任务 CRUD（按 MCP 层的调用方式：字段归一化 + merge 后全量更新） ── */
const req = app.createRequirement(p.id, { title: '新需求', priority: 'P1', status: 'inbox', tags: ['mcp', '冒烟'], source: '用户访谈' })
assert.equal(req.status, 'inbox', '需求默认收集箱（避免 DB 层 legacy backlog）')
assert.deepEqual(req.tags, ['mcp', '冒烟'])

// 部分更新：仅 status 变化，其余字段经 merge 保留（DB updateRequirement 是全量覆盖）
const reqPatch = ok(parseTaskPatch({ status: 'doing' }, 'requirements', { partial: true }))
const reqMerged = {
  title: reqPatch.title !== undefined ? reqPatch.title : req.title,
  source: reqPatch.source !== undefined ? reqPatch.source : req.source,
  contact: reqPatch.contact !== undefined ? reqPatch.contact : req.contact,
  description: reqPatch.description !== undefined ? reqPatch.description : req.description,
  priority: reqPatch.priority !== undefined ? reqPatch.priority : req.priority,
  status: reqPatch.status !== undefined ? reqPatch.status : req.status,
  category: reqPatch.category !== undefined ? reqPatch.category : req.category,
  tags: reqPatch.tags !== undefined ? reqPatch.tags : req.tags,
  versionId: reqPatch.version !== undefined ? reqPatch.version : req.versionId,
  projectTypes: reqPatch.projectTypes !== undefined ? reqPatch.projectTypes : req.projectTypes,
  acceptance: reqPatch.acceptance !== undefined ? reqPatch.acceptance : req.acceptance,
}
const reqUpdated = app.updateRequirement(req.id, reqMerged)
assert.equal(reqUpdated.status, 'doing', '状态应更新为 doing')
assert.equal(reqUpdated.title, '新需求', '未触及的 title 应保留')
assert.equal(reqUpdated.priority, 'P1', '未触及的 priority 应保留')
assert.deepEqual(reqUpdated.tags, ['mcp', '冒烟'], '未触及的 tags 应保留')

// 版本关联：version 文本 → 容器 id → 快照回填；空串退回未分配池
// （字段裁剪重构后种子数据只含 0.1.0，这里显式建一个 0.2.0 容器）
const v020 = app.createVersionContainer(p.id, { version: 'v0.2.0' })
assert.equal(v020.version, '0.2.0', '容器版本号应归一化去 v 前缀')
const attachment = { id: 'a1', name: 'screenshot.png', kind: 'image', size: 4, path: 'requirements/a1.png' }
const build = app.addVersionBuild({ versionId: v020.id, kind: 'internal', buildNumber: '13', releasedAt: '2026-01-02T00:00:00.000Z' })
const other = app.createVersionContainer(p.id, { version: '0.3.0' })
const withVersion = app.createRequirement(p.id, { title: '带版本需求', priority: 'P2', status: 'inbox', versionId: v020.id, buildId: build.id, attachments: [attachment] })
assert.equal(withVersion.version, '0.2.0', 'versionId 应回填版本快照')
assert.equal(withVersion.buildId, build.id, '创建应保留指定测试包')
assert.deepEqual(app.updateRequirement(withVersion.id, { ...withVersion, buildId: undefined, status: 'done' }).attachments, [attachment])
assert.equal(app.updateRequirement(withVersion.id, { ...withVersion, buildId: undefined }).buildId, build.id, '未变更版本应保留测试包')
const detached = app.updateRequirement(withVersion.id, { ...withVersion, buildId: null })
assert.equal(detached.versionId, v020.id, '单独解除测试包应保留版本归属')
assert.equal(detached.buildId ?? null, null)
app.updateRequirement(withVersion.id, withVersion)
const moved = app.updateRequirement(withVersion.id, { ...withVersion, versionId: other.id, buildId: undefined })
assert.equal(moved.version, '0.3.0')
assert.equal(moved.buildId ?? null, null, '变更版本时应解除旧测试包关联')
const cleared = app.updateRequirement(withVersion.id, { ...reqMerged, title: '带版本需求', versionId: undefined })
assert.equal(cleared.versionId ?? null, null, 'versionId 置空应退回未分配池')
assert.equal(cleared.buildId ?? null, null, '清空版本时应解除测试包关联')
const inspiration = app.createInspiration({ content: '灵感正文', source: '回访', requirementId: withVersion.id, status: 'adopted' })
assert(matchesTaskFilters(cleared, 'requirements', { query: '带版本', hasInspiration: true, versionId: null }, 1))
assert(!matchesTaskFilters(cleared, 'requirements', { hasInspiration: false }, 1))
assert(!matchesTaskFilters(cleared, 'requirements', { buildId: build.id }, 1))
assert(matchesTaskFilters(withVersion, 'requirements', { buildId: build.id, status: '收集箱', version: 'v0.2.0' }, 0))
app.deleteRequirement(withVersion.id)
const unlinked = app.listInspirations().find((item) => item.id === inspiration.id)
assert.equal(unlinked.requirementId ?? null, null, '删除需求需解除灵感关联')
assert.equal(unlinked.status, 'adopted')
assert.equal(unlinked.source, '回访')
assert.throws(() => app.withTaskWrite(() => {
  app.createRequirement(p.id, { title: '事务回滚用需求' })
  app.updateInspiration(inspiration.id, { ...unlinked, status: 'storage' })
  throw new Error('模拟关联写入失败')
}), /模拟关联写入失败/)
assert(!app.listRequirements(p.id).some((item) => item.title === '事务回滚用需求'))
assert.equal(app.listInspirations().find((item) => item.id === inspiration.id).status, 'adopted')

// BUG：默认 open/major + 专属字段与中文状态归一化
const bug = app.createBug(p.id, { title: '冒烟 BUG', severity: 'critical', status: 'open', reproSteps: '1. 打开 2. 点击', reproRate: 'always', environment: 'macOS 15' })
assert.equal(bug.severity, 'critical')
assert.equal(bug.reproRate, 'always')
const bugPatch = ok(parseTaskPatch({ status: '待验证', fixVersion: '0.2.1' }, 'bugs', { partial: true }))
assert.equal(bugPatch.status, 'pending_verify')
const bugMerged = {
  title: bug.title, source: bug.source, contact: bug.contact, description: bug.description,
  status: bugPatch.status !== undefined ? bugPatch.status : bug.status,
  category: bug.category, tags: bug.tags, versionId: bug.versionId, projectTypes: bug.projectTypes, acceptance: bug.acceptance,
  severity: bugPatch.severity !== undefined ? bugPatch.severity : bug.severity,
  fixVersion: bugPatch.fixVersion !== undefined ? bugPatch.fixVersion : bug.fixVersion,
  reproRate: bugPatch.reproRate !== undefined ? bugPatch.reproRate : bug.reproRate,
  environment: bugPatch.environment !== undefined ? bugPatch.environment : bug.environment,
  reproSteps: bugPatch.reproSteps !== undefined ? bugPatch.reproSteps : bug.reproSteps,
  expected: bug.expected, actual: bug.actual, closeReason: bug.closeReason,
}
const bugUpdated = app.updateBug(bug.id, bugMerged)
assert.equal(bugUpdated.status, 'pending_verify', 'BUG 状态应归一化为 pending_verify')
assert.equal(bugUpdated.fixVersion, '0.2.1', 'fixVersion 应写入')
assert.equal(bugUpdated.reproSteps, '1. 打开 2. 点击', '未触及的复现步骤应保留')

// 删除
app.deleteRequirement(req.id)
app.deleteBug(bug.id)
assert(!app.listRequirements(p.id).some((row) => row.id === req.id), '需求应已删除')
assert(!app.listBugs(p.id).some((row) => row.id === bug.id), 'BUG 应已删除')

console.log('[smoke] MCP 项目/任务清单 ALL PASS ✓')

/* ── 知识库整理规则（mcp-rules） ── */
assert.equal(KNOWLEDGE_DEFAULT_GROUPS.length, 7, '默认七类分组')
assert(/现有分组/.test(ORGANIZATION_RULES_TEXT) && /新建分组/.test(ORGANIZATION_RULES_TEXT), '规则全文应包含 放置决策 与 新建分组')
assert(ORGANIZATION_RULES.placementSteps.length >= 4, '放置决策至少 4 步')
assert.match(ORGANIZATION_RULES.placementSteps[0], /先确认用户要写知识库文档/, '先确认用户的写入目标')
assert(ORGANIZATION_RULES.placementSteps[1].includes('list_documents'), '确认需要写文档后应先查看现有分组')
assert(ORGANIZATION_RULES.newGroupPolicy.some((item) => item.includes('3 篇')), '新建分组应有数量门槛')
assert(ORGANIZATION_RULES.donts.some((item) => item.includes('根目录')), '应有禁止裸放根目录的规则')
assert(/先调用 list_documents/.test(ORGANIZATION_RULES_TEXT.split('收拢（批量整理）')[1] ?? ''), '收拢执行方式应先了解现状')

/* ── 需求/BUG 字段采集指南（mcp-task-guide） ── */
const guideFields = TASK_FIELD_NOTES.map((note) => note.field)
for (const required of ['title', 'description', 'status', 'category', 'tags', 'projectTypes', 'severity', 'environment', 'reproSteps', 'expected', 'actual', 'reproRate', 'acceptance', 'versionId', 'fixVersion']) {
  assert(guideFields.includes(required), `字段指南应覆盖 ${required}`)
}
assert(!/修复于/.test(TASK_FIELD_GUIDE_TEXT), '不应残留已移除的「修复于」标记引用')
const statusNote = TASK_FIELD_NOTES.find((note) => note.field === 'status')
assert(/inbox/.test(statusNote.format) && /pending_verify/.test(statusNote.format), 'status 注释应覆盖两类枚举')
const typeNote = TASK_FIELD_NOTES.find((note) => note.field === 'projectTypes')
assert(/iOS/.test(typeNote.what), 'projectTypes 注释应列出类型全集')
const envNote = TASK_FIELD_NOTES.find((note) => note.field === 'environment')
assert(/逐行/.test(envNote.format) && /不要把环境写进/.test(envNote.what), 'environment 应说明逐行键值且不混入复现步骤')
const stepNote = TASK_FIELD_NOTES.find((note) => note.field === 'reproSteps')
assert(/一行一步/.test(stepNote.format), 'reproSteps 应说明编号一行一步')
assert(BUG_COLLECT_TEMPLATE.includes('reproSteps') && BUG_COLLECT_TEMPLATE.includes('environment') && BUG_COLLECT_TEMPLATE.includes('expected'), 'BUG 模板应含 步骤/环境/期望')
assert(REQUIREMENT_COLLECT_TEMPLATE.includes('## 背景') && REQUIREMENT_COLLECT_TEMPLATE.includes('acceptance'), '需求模板应含 背景与验收')
assert(/不要全部塞进 description/.test(TASK_FIELD_GUIDE_TEXT), '指南应强调不要全塞 description')
assert(/不要全部塞进 description/.test(TASK_FIELD_GUIDE_TEXT), '指南应强调不要全塞 description')
const contactNote = TASK_FIELD_NOTES.find((note) => note.field === 'contact')
assert(/QQ 号/.test(contactNote.what) && /昵称\+QQ号/.test(contactNote.what), '联系方式应优先可联系账号，昵称用「昵称+账号」')
