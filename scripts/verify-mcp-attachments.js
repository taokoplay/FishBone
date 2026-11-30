const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { attachmentTools } = require('../dist/main/mcp/mcp-attachments.js')

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aHYQAAAAASUVORK5CYII='
const add = attachmentTools.find((tool) => tool.name === 'add_attachment')
const remove = attachmentTools.find((tool) => tool.name === 'remove_attachment')

async function main() {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-attachment-verify-'))
  try {
    const databasePath = path.join(userData, 'fishbone.sqlite')
    const db = new ProjectDatabase(databasePath)
    assert.equal(db.kind, 'sqlite', 'Run with the Electron Node ABI')
    const project = db.createProject({ name: '附件项目' })
    const other = db.createProject({ name: '其他项目' })
    const version = db.createVersionContainer(project.id, { version: '38.0.0' })
    const build = db.addVersionBuild({ versionId: version.id, kind: 'internal' })
    const req = db.createRequirement(project.id, { title: '需求', description: '说明', versionId: version.id, buildId: build.id })
    const bug = db.createBug(project.id, { title: 'BUG', reproSteps: '步骤', versionId: version.id, buildId: build.id })
    const idea = db.createInspiration({ projectId: project.id, content: '灵感', status: 'adopted', requirementId: req.id })
    const global = db.createInspiration({ content: '全局灵感' })
    const request = { kind: 'requirement', id: req.id, project: project.id, fileName: '截图.png', dataBase64: png }
    const addTo = (args) => add.run(db, { ...request, ...args }, userData)
    const attachmentsRoot = path.join(userData, 'attachments')

    await assert.rejects(addTo({ project: other.id }), /找不到对应记录/)
    await assert.rejects(addTo({ project: '不存在' }), /找不到项目/)
    await assert.rejects(addTo({ kind: 'bug' }), /找不到对应记录/)
    await assert.rejects(addTo({ kind: 'inspiration', id: global.id }), /找不到对应记录/)
    await assert.rejects(addTo({ fileName: '../截图.png' }), /合法文件名/)
    await assert.rejects(addTo({ fileName: '%2e%2e截图.png' }), /合法文件名/)
    await assert.rejects(addTo({ fileName: 'CON.png' }), /合法文件名/)
    await assert.rejects(addTo({ fileName: '脚本.svg' }), /不支持该附件类型/)
    await assert.rejects(addTo({ dataBase64: 'not base64' }), /标准 Base64/)
    await assert.rejects(addTo({ dataBase64: 'bWlzbWF0Y2g=' }), /文件头/)
    await assert.rejects(addTo({ dataBase64: 'A'.repeat(4 * Math.ceil(20 * 1024 * 1024 / 3) + 4) }), /20 MiB/)
    await assert.rejects(fs.access(attachmentsRoot), { code: 'ENOENT' })

    const db2 = new ProjectDatabase(databasePath)
    const [first, second] = await Promise.all([addTo({}), add.run(db2, request, userData)])
    assert.notEqual(first.attachment.id, second.attachment.id)
    assert.notEqual(first.attachment.name, second.attachment.name)
    assert.equal(first.attachment.path, undefined)
    const saved = db.listRequirements(project.id).find((item) => item.id === req.id)
    assert.deepEqual(new Set(saved.attachments.map((file) => file.id)), new Set([first.attachment.id, second.attachment.id]))
    assert.equal(saved.buildId, build.id)
    assert.equal(saved.description, req.description)
    const shared = saved.attachments.find((file) => file.id === first.attachment.id)
    const sharedPath = path.join(attachmentsRoot, shared.path)
    assert.equal((await fs.readFile(sharedPath)).toString('base64'), png)
    db.mutateAttachments('bug', project.id, bug.id, () => [shared])
    const addedBug = await addTo({ kind: 'bug', id: bug.id })
    const savedBug = db.listBugs(project.id).find((item) => item.id === bug.id)
    assert.equal(savedBug.buildId, build.id)
    assert.equal(savedBug.reproSteps, bug.reproSteps)
    assert.deepEqual(savedBug.attachments.map((file) => file.id), [shared.id, addedBug.attachment.id])

    assert.throws(() => remove.run(db, { kind: 'requirement', project: other.id, id: req.id, attachmentId: shared.id }, userData), /找不到对应记录/)
    assert.throws(() => remove.run(db, { kind: 'requirement', project: project.id, id: req.id, attachmentId: 'missing' }, userData), /没有该附件/)
    remove.run(db, { kind: 'requirement', project: project.id, id: req.id, attachmentId: shared.id }, userData)
    assert.deepEqual(db.listRequirements(project.id).find((item) => item.id === req.id).attachments.map((file) => file.id), [second.attachment.id])
    await fs.access(sharedPath)
    assert.equal(db.listBugs(project.id).find((item) => item.id === bug.id).attachments[0].id, shared.id)

    const ideaResult = await addTo({ kind: 'inspiration', id: idea.id })
    const savedIdea = db.listInspirations(project.id).find((item) => item.id === idea.id)
    assert.equal(savedIdea.requirementId, req.id)
    assert.equal(savedIdea.status, 'adopted')
    assert.ok(savedIdea.attachments[0].path.startsWith(`inspirations/${idea.id}/`))
    remove.run(db, { kind: 'inspiration', id: idea.id, project: project.id, attachmentId: ideaResult.attachment.id }, userData)
    await addTo({ kind: 'inspiration', id: global.id, project: '' })
    assert.equal(db.listInspirations().find((item) => item.id === global.id).attachments.length, 1)

    const linked = db.createRequirement(project.id, { title: '目录链接探针' })
    const outside = path.join(userData, 'outside')
    await fs.mkdir(outside)
    await fs.symlink(outside, path.join(attachmentsRoot, project.id, linked.id), 'junction')
    await assert.rejects(addTo({ id: linked.id }), /附件目录无效/)
    assert.deepEqual(await fs.readdir(outside), [])
    console.log('MCP attachment checks passed for SQLite ownership, validated uploads, concurrency, field preservation, and reference-only removal')
  } finally {
    if (path.dirname(userData) === os.tmpdir() && path.basename(userData).startsWith('fishbone-attachment-verify-')) {
      await fs.rm(userData, { force: true, recursive: true })
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
