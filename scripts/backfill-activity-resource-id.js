/* 一次性回填活动记录的原始 resourceId（HMAC 反查），让历史调用记录也能点击打开目标。
   运行：ELECTRON_RUN_AS_NODE=1 electron scripts/backfill-activity-resource-id.js */
const { createHmac } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Database = require('better-sqlite3')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')

const userData = path.join(os.homedir(), 'Library/Application Support/FishBone')
const feed = new Database(path.join(userData, 'activity.sqlite'))
feed.pragma('busy_timeout = 3000')
const secret = feed.prepare('SELECT secret FROM feed_meta').get().secret
const db = new ProjectDatabase(path.join(userData, 'fishbone.sqlite'))

function walkMarkdown(root) {
  const out = []
  const visit = (dir) => {
    let entries
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name === '.obsidian' || entry.name === '.trash' || entry.name.startsWith('.')) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) visit(full)
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        out.push(path.relative(root, full).split(path.sep).join('/'))
      }
    }
  }
  visit(root)
  return out
}

const projects = db.listProjects()
const taskIds = new Map()
const versionIds = new Map()
const documentPaths = new Map()
for (const project of projects) {
  taskIds.set(project.id, [
    ...db.listRequirements(project.id).map((row) => row.id),
    ...db.listBugs(project.id).map((row) => row.id),
  ])
  versionIds.set(project.id, db.listVersions(project.id).map((row) => row.id))
  if (project.vaultRoot) documentPaths.set(project.id, walkMarkdown(project.vaultRoot))
}
const inspirationIds = db.listInspirations().map((row) => row.id)
const projectIds = projects.map((row) => row.id)

function hmac(projectId, subject, key) {
  return createHmac('sha256', secret).update(JSON.stringify([projectId ?? null, subject, key])).digest('hex')
}

const rows = feed.prepare("SELECT id, projectId, subject, resourceKey FROM operations WHERE resourceId IS NULL AND resourceKey IS NOT NULL").all()
const update = feed.prepare('UPDATE operations SET resourceId = ? WHERE id = ? AND resourceId IS NULL')
const counts = { task: 0, inspiration: 0, version: 0, document: 0, project: 0, skipped: 0 }
feed.transaction(() => {
  for (const row of rows) {
    const candidates =
      row.subject === 'task' ? taskIds.get(row.projectId) ?? []
        : row.subject === 'inspiration' ? inspirationIds
          : row.subject === 'version' ? versionIds.get(row.projectId) ?? []
            : row.subject === 'document' ? documentPaths.get(row.projectId) ?? []
              : row.subject === 'project' ? projectIds
                : []
    let matched = false
    for (const key of candidates) {
      if (hmac(row.projectId, row.subject, key) === row.resourceKey) {
        update.run(key, row.id)
        counts[row.subject] += 1
        matched = true
        break
      }
    }
    if (!matched) counts.skipped += 1
  }
})()
console.log('backfilled', counts)
feed.close()
db.close?.()
