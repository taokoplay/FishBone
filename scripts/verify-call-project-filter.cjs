/* Run with ELECTRON_RUN_AS_NODE=1 electron scripts/verify-call-project-filter.cjs after build. */
const assert = require('node:assert/strict')
const { mkdtempSync, rmSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { ActivityFeed } = require('../dist/main/activity-feed')

const profile = mkdtempSync(join(tmpdir(), 'fishbone-call-filter-'))
const feed = new ActivityFeed(profile, 'gui')

function addCall(projectId, client, updatedAt) {
  const id = feed.start({ domain: 'task', subject: 'task', action: 'read', projectId, client }, updatedAt)
  feed.finish(id, 'succeeded', undefined, updatedAt)
  return id
}

try {
  const projectId = '00000000-0000-4000-8000-000000000001'
  const otherProject = '00000000-0000-4000-8000-000000000002'
  const cutoff = Date.now() - 3600000
  const older = addCall(projectId, '测试凭证甲', cutoff - 1)
  const matching = addCall(projectId, '测试凭证甲', cutoff)
  const differentClient = addCall(projectId, '测试凭证乙', cutoff + 1)
  addCall(otherProject, '测试凭证甲', cutoff + 2)
  const unlinked = addCall(null, '测试凭证甲', cutoff + 3)
  const projectQuery = { projectId, client: '测试凭证甲', since: cutoff }
  const ids = options => feed.list(options).map(({ id }) => id)

  assert.deepEqual(ids({ limit: 1 }), [unlinked])
  assert.deepEqual(ids({ ...projectQuery, limit: 1 }), [matching])
  assert.deepEqual(ids(projectQuery), [matching])
  assert.deepEqual(ids({ projectId }), [differentClient, matching, older])
  assert.deepEqual(ids({ projectId: null }), [unlinked])
  console.log('PASS project, client and time filters apply before the call record limit')
} finally {
  feed.close()
  rmSync(profile, { recursive: true, force: true })
}
