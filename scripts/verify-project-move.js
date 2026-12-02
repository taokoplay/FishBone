'use strict'

const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { VaultPermissionService } = require('../dist/main/vault/vault-permissions.js')
const { moveProjectFolder } = require('../dist/main/project-folder.js')

const root = fs.mkdtempSync('/tmp/fb-project-move-')
const source = path.join(root, 'old', 'Demo')
const targetBase = path.join(root, 'new')

async function main() {
  fs.mkdirSync(source, { recursive: true })
  fs.writeFileSync(path.join(source, 'readme.md'), '# demo')
  const vault = path.join(source, '知识库')
  fs.mkdirSync(vault, { recursive: true })
  fs.writeFileSync(path.join(vault, 'doc.md'), '# doc')

  const db = new ProjectDatabase(path.join(root, 'db.sqlite'))
  const project = db.createProject({ name: 'Demo', directory: source }, { seedSampleData: false })
  db.setVaultRoot(project.id, vault)
  const permissions = new VaultPermissionService(db)
  await permissions.set(project.id, 'doc.md', 'file', { denyRead: true })

  const moved = await moveProjectFolder(db.getProject(project.id), targetBase, db, permissions)
  const target = path.join(targetBase, 'Demo')
  assert.equal(moved.directory, target, '项目目录应更新到目标位置')
  assert.equal(moved.vaultRoot, path.join(target, '知识库'), '项目内 Vault 根应一起迁移')
  assert.ok(fs.existsSync(path.join(target, 'readme.md')), '普通文件应随项目移动')
  assert.ok(fs.existsSync(path.join(target, '知识库', 'doc.md')), 'Vault 文档应随项目移动')
  assert.ok(!fs.existsSync(source), '旧目录应被移除')
  const row = db.listVaultPermissions(project.id).find((item) => item.path === 'doc.md')
  assert.equal(row.vaultRoot, moved.vaultRoot, '权限记录的 Vault 快照应同步迁移')
  assert.equal(row.denyRead, true, '权限本身不应丢失')

  // 目标已有同名文件夹时拒绝，源目录保持不动
  const source2 = path.join(root, 'old2', 'Other')
  fs.mkdirSync(source2, { recursive: true })
  const other = db.createProject({ name: 'Other', directory: source2 }, { seedSampleData: false })
  fs.mkdirSync(path.join(targetBase, 'Other'))
  await assert.rejects(
    () => moveProjectFolder(db.getProject(other.id), targetBase, db, permissions),
    /已存在同名文件夹/,
  )
  assert.ok(fs.existsSync(source2), '冲突时不应移动源目录')

  // 不能移动到自己的子目录
  await assert.rejects(
    () => moveProjectFolder(db.getProject(project.id), path.join(target, 'nested'), db, permissions),
    /自己的子目录/,
  )
  await assert.rejects(
    () => moveProjectFolder(db.getProject(project.id), path.join(target, '..nested'), db, permissions),
    /自己的子目录/,
  )

  // 目标就是当前目录时幂等
  const same = await moveProjectFolder(db.getProject(project.id), targetBase, db, permissions)
  assert.equal(same.directory, target)

  // 默认存储目录可写性判断（新建项目前 needsChoice 的依据）
  const { canCreateDirectory } = require('../dist/main/project-folder.js')
  assert.equal(await canCreateDirectory(path.join(root, 'a', 'b', 'c')), true, '不存在的多级路径应由可写祖先判定为可创建')
  const blocked = path.join(root, 'readonly')
  fs.mkdirSync(blocked)
  fs.chmodSync(blocked, 0o500)
  try {
    assert.equal(await canCreateDirectory(path.join(blocked, 'nested')), false, '只读目录下不应判定为可创建')
  } finally {
    fs.chmodSync(blocked, 0o700)
  }
  fs.writeFileSync(path.join(root, 'plain.txt'), 'x')
  assert.equal(await canCreateDirectory(path.join(root, 'plain.txt')), false, '目标是文件时不能当作可创建目录')

  console.log('Project move verified: files+vault moved, vaultRoot/permissions rebased, conflict/subdirectory rejected, same path idempotent.')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
}).finally(() => {
  try { fs.rmSync(root, { recursive: true, force: true }) } catch { /* ignore */ }
})
