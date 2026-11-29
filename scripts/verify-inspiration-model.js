#!/usr/bin/env node
/* 灵感模块冒烟（全局池语义）：
   全局种子 → CRUD → 关联项目 → 转需求回填 → 删项目退回未关联 → resetAll */
const assert = require('node:assert')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')

const dbPath = '/tmp/ins-smoke/inspiration.sqlite'
require('node:fs').rmSync('/tmp/ins-smoke', { recursive: true, force: true })
require('node:fs').mkdirSync('/tmp/ins-smoke', { recursive: true })

const app = new ProjectDatabase(dbPath)
console.log('[smoke] storage =', app.kind)
assert.equal(app.kind, 'sqlite', '应为 sqlite')

// ── 1. 新项目不再自动种项目内灵感，但首次建库会补一条全局示例 ──
const project = app.createProject({ name: '灵感冒烟' })
const all = app.listInspirations()
assert.equal(all.length, 1, `首次建库应有 1 条全局灵感，实际 ${all.length}`)
assert.equal(all[0].projectId, '', '全局灵感 projectId 应为空串（未关联）')
assert.equal(app.listInspirations(project.id).length, 0, '项目内不应有灵感')

// ── 2. CRUD（全局池） ──
const ins = app.createInspiration({
  content: '评估通过的点子一键进入收集箱。',
  source: '随手记',
  tags: ['想法管理', '工作流'],
})
assert.equal(ins.content, '评估通过的点子一键进入收集箱。', 'content 应保存')
assert.equal(ins.projectId, '', '缺省未关联')
assert.equal(app.listInspirations().length, 2, '全局池应有 2 条')

const updated = app.updateInspiration(ins.id, {
  content: '评估通过的点子一键进入收集箱。',
  source: '随手记',
  status: 'storage',
  tags: ['工作流'],
  projectId: project.id,
})
assert.equal(updated.status, 'storage', '状态可更新')
assert.equal(updated.projectId, project.id, '可关联项目')
assert.deepEqual(updated.tags, ['工作流'], '标签可更新')
assert(updated.updatedAt >= ins.updatedAt, 'updateTime 应推进')
assert.equal(app.listInspirations(project.id).length, 1, '按项目过滤命中')
assert.equal(app.updateInspiration('missing-id', { content: 'x' }), null, '更新不存在返回 null')

// ── 3. 转需求回填（模拟渲染层 convert 流程） ──
const req = app.createRequirement(project.id, {
  title: '灵感转需求验证',
  description: updated.content,
  source: updated.source,
  status: 'inbox',
})
app.updateInspiration(updated.id, {
  content: updated.content, source: updated.source,
  status: 'adopted', tags: updated.tags, projectId: project.id, requirementId: req.id,
})
const linked = app.listInspirations().find((row) => row.id === ins.id)
assert.equal(linked.status, 'adopted', '关联需求后状态 adopted')
assert.equal(linked.requirementId, req.id, '需求 id 已回填溯源')

// ── 4. 删除项目：灵感保留并退回未关联 ──
app.deleteProject(project.id)
assert.equal(app.listProjects().length, 0, '项目已删除')
const kept = app.listInspirations().find((row) => row.id === ins.id)
assert(kept, '灵感随项目删除仍保留')
assert.equal(kept.projectId, '', '灵感退回未关联状态')
assert.equal(kept.requirementId, req.id, '溯源引用保留（项目数据已随项目删除）')

// ── 5. resetAll 清空 ──
app.resetAll()
assert.equal(app.listProjects().length, 0, 'resetAll 后无项目')
assert.equal(app.listInspirations().length, 0, 'resetAll 清空灵感池')

console.log('[smoke] ALL PASS ✓')
