/* 知识库 MCP 权限锁端到端验证：先 pnpm build，再 node/electron 运行本脚本 */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')
const electron = require('electron')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { VaultService } = require('../dist/main/vault/vault-service.js')
const { VaultPermissionService } = require('../dist/main/vault/vault-permissions.js')

const appPath = path.resolve(__dirname, '..')
const requestOptions = { timeout: 12_000 }
const HIDDEN = /找不到该文档/
const WRITE_LOCKED = /禁止写入/

function connect(profile) {
  const env = { ...process.env, FISHBONE_USER_DATA: profile }
  delete env.ELECTRON_RUN_AS_NODE
  const transport = new StdioClientTransport({
    command: electron,
    args: [appPath, `--user-data-dir=${profile}`, '--mcp-stdio'],
    env,
    cwd: appPath,
    stderr: 'pipe',
  })
  const client = new Client({ name: 'fishbone-vault-permissions-verification', version: '1.0.0' })
  const protocolErrors = []
  client.onerror = (error) => protocolErrors.push(error.message)
  const diagnostics = { stderr: '' }
  transport.stderr.setEncoding('utf8').on('data', (chunk) => {
    diagnostics.stderr = (diagnostics.stderr + chunk).slice(-12_000)
  })
  return { client, transport, diagnostics, protocolErrors, ready: client.connect(transport, requestOptions) }
}

function resultText(result) {
  return result.content.filter((item) => item.type === 'text').map((item) => item.text).join('\n')
}

async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args }, undefined, requestOptions)
  assert.notEqual(result.isError, true, `${name} unexpectedly failed: ${resultText(result)}`)
  return result.structuredContent ?? JSON.parse(resultText(result))
}

async function expectFailure(client, name, args, pattern) {
  const result = await client.callTool({ name, arguments: args }, undefined, requestOptions)
  assert.equal(result.isError, true, `${name} should fail for ${JSON.stringify(args)}`)
  assert.match(resultText(result), pattern, `${name} returned an unexpected error`)
  return resultText(result)
}

const paths = (payload) => payload.documents.map((entry) => entry.path)
const documentAt = (payload, target) => payload.documents.find((entry) => entry.path === target)

async function main() {
  await fs.access(path.join(appPath, 'dist/main/main.js'))
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-vault-permissions-'))
  const vaultDir = path.join(profile, 'vault')
  for (const dir of ['01 需求', '02 设计', 'assets', '03 归档']) {
    await fs.mkdir(path.join(vaultDir, dir), { recursive: true })
  }
  await fs.writeFile(path.join(vaultDir, '01 需求/a.md'), '# A\n\n秘密内容 alpha\n', 'utf8')
  await fs.writeFile(path.join(vaultDir, '01 需求/b.md'), '# B\n\nbeta\n', 'utf8')
  await fs.writeFile(path.join(vaultDir, '02 设计/c.md'), '# C\n\ncharlie\n', 'utf8')
  await fs.writeFile(path.join(vaultDir, '02 设计/d.md'), '# D\n\ndelta\n', 'utf8')
  await fs.writeFile(path.join(vaultDir, 'assets/p.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))

  const dbPath = path.join(profile, 'fishbone.sqlite')
  const database = new ProjectDatabase(dbPath)
  const project = database.createProject({ name: '权限验证项目' })
  const vault = new VaultService(database)
  await vault.bind(project.id, vaultDir)
  const permissions = new VaultPermissionService(database)

  const configPath = path.join(profile, 'mcp.json')
  await fs.writeFile(configPath, JSON.stringify({ enabled: true, allowWrite: true }), { mode: 0o600 })

  const sessions = []
  const launch = () => {
    const session = connect(profile)
    sessions.push(session)
    return session
  }

  const { client } = launch()
  await (sessions[0].ready)
  const target = { project: project.id }

  try {
    /* ── 1. 无锁基线 ── */
    let listed = await call(client, 'list_documents', target)
    assert.equal(listed.documents.length, 5, 'all files visible without locks')
    assert.equal(documentAt(listed, '01 需求/a.md').writable, true, 'unlocked files are writable')
    assert.ok(listed.folders.includes('02 设计'))
    assert.match((await call(client, 'read_document', { ...target, path: '01 需求/a.md' })).content, /alpha/)

    /* ── 1.5 目录授权钩子：Vault 每次解析根目录前都会触发（MAS 按需恢复 bookmark 的接入点） ── */
    const { setVaultDirectoryAccessHook } = require('../dist/main/vault/vault-service.js')
    const hookedRoots = []
    setVaultDirectoryAccessHook((dir) => hookedRoots.push(dir))
    await vault.listDocuments(project.id)
    assert.ok(hookedRoots.includes(path.resolve(vaultDir)), 'vault access hook must fire with the vault root before disk access')
    setVaultDirectoryAccessHook(null)

    /* ── 2. 文件读锁：隐藏、搜不到、读取按不存在处理、写仍可用（只写） ── */
    await permissions.set(project.id, '01 需求/a.md', 'file', { denyRead: true })
    listed = await call(client, 'list_documents', target)
    assert.ok(!paths(listed).includes('01 需求/a.md'), 'read-locked file is hidden')
    const searched = await call(client, 'search_documents', { ...target, query: 'alpha' })
    assert.equal(searched.count, 0, 'read-locked content is not searchable')
    await expectFailure(client, 'read_document', { ...target, path: '01 需求/a.md' }, HIDDEN)
    await call(client, 'write_document', { ...target, path: '01 需求/a.md', content: '# A\n\n盲写成功\n' })
    assert.match(await fs.readFile(path.join(vaultDir, '01 需求/a.md'), 'utf8'), /盲写成功/, 'write-only state still writes')

    /* ── 3. 文件写锁：可见但 writable=false，读正常，写入/追加/移动被拒 ── */
    await permissions.set(project.id, '01 需求/b.md', 'file', { denyWrite: true })
    listed = await call(client, 'list_documents', target)
    assert.equal(documentAt(listed, '01 需求/b.md').writable, false, 'write-locked file is marked unwritable')
    assert.match((await call(client, 'read_document', { ...target, path: '01 需求/b.md' })).content, /beta/)
    await expectFailure(client, 'write_document', { ...target, path: '01 需求/b.md', content: 'x' }, WRITE_LOCKED)
    await expectFailure(client, 'append_to_document', { ...target, path: '01 需求/b.md', content: 'x' }, WRITE_LOCKED)
    await expectFailure(client, 'move_document', { ...target, from: '01 需求/b.md', to: '03 归档/b.md' }, /无法移动/)

    /* ── 4. 双锁 ── */
    await permissions.set(project.id, '02 设计/c.md', 'file', { denyRead: true, denyWrite: true })
    await expectFailure(client, 'read_document', { ...target, path: '02 设计/c.md' }, HIDDEN)
    await expectFailure(client, 'write_document', { ...target, path: '02 设计/c.md', content: 'x' }, WRITE_LOCKED)

    /* ── 5. 文件夹读锁：整个子树隐藏，目录不出现 ── */
    await permissions.set(project.id, '02 设计', 'dir', { denyRead: true })
    listed = await call(client, 'list_documents', target)
    assert.ok(!listed.folders.includes('02 设计'), 'read-locked folder is hidden')
    assert.ok(!paths(listed).some((entry) => entry.startsWith('02 设计/')), 'read-locked folder hides its subtree')
    const rules = await call(client, 'get_organization_rules', target)
    assert.ok(!rules.currentFolders.includes('02 设计'), 'rules hide read-locked folders')
    assert.match(rules.note, /权限不可见/, 'rules note explains hidden groups')

    /* ── 6. 文件夹写锁：目录内可读，新建 / 移入被拒 ── */
    await permissions.set(project.id, '01 需求', 'dir', { denyWrite: true })
    await expectFailure(client, 'create_document', { ...target, path: '01 需求/new.md', content: 'x' }, /无法在其中新建/)
    await expectFailure(client, 'move_document', { ...target, from: 'assets/p.png', to: '01 需求/p.png' }, /无法移动到该分组/)

    /* ── 7. 路径变体不能绕过：./、重复斜杠、大小写 ── */
    await expectFailure(client, 'read_document', { ...target, path: './01 需求/a.md' }, HIDDEN)
    await expectFailure(client, 'read_document', { ...target, path: '01 需求//a.md' }, HIDDEN)
    await expectFailure(client, 'read_document', { ...target, path: '01 需求/A.MD' }, HIDDEN)
    await expectFailure(client, 'read_document', { ...target, path: '01 需求\\a.md' }, HIDDEN)
    await expectFailure(client, 'write_document', { ...target, path: '01 需求/B.md', content: 'x' }, WRITE_LOCKED)

    /* 绝对路径/盘符路径不能绕过相对路径锁 */
    await expectFailure(client, 'read_document', { ...target, path: path.join(vaultDir, '01 需求/a.md') }, /相对知识库根目录/)
    await expectFailure(client, 'read_document', { ...target, path: 'C:\\Vault\\01 需求\\a.md' }, /相对知识库根目录/)
    await expectFailure(client, 'read_document', { ...target, path: 'C:foo' }, /相对知识库根目录/)
    await expectFailure(client, 'create_folder', { ...target, path: '/etc' }, /相对知识库根目录/)

    /* ── 8. 移动后权限随文件迁移 ── */
    await permissions.set(project.id, 'assets/p.png', 'file', { denyRead: true })
    await expectFailure(client, 'read_document', { ...target, path: 'assets/p.png' }, HIDDEN)
    const moved = await call(client, 'move_document', { ...target, from: 'assets/p.png', to: '03 归档/p.png' })
    assert.equal(moved.to, '03 归档/p.png')
    await expectFailure(client, 'read_document', { ...target, path: '03 归档/p.png' }, HIDDEN)
    assert.ok(permissions.list(project.id).some((row) => row.path === '03 归档/p.png'), 'lock follows the moved file')
    assert.ok(!permissions.list(project.id).some((row) => row.path === 'assets/p.png'), 'old lock path is gone')

    /* ── 9. 重启后限制仍在 ── */
    await sessions[0].transport.close()
    const restarted = launch()
    await restarted.ready
    listed = await call(restarted.client, 'list_documents', target)
    assert.ok(!paths(listed).includes('01 需求/a.md'), 'locks persist across process restart')
    await expectFailure(restarted.client, 'read_document', { ...target, path: '03 归档/p.png' }, HIDDEN)

    /* ── 10. 清除后恢复 ── */
    permissions.clear(project.id, '01 需求/a.md')
    permissions.clear(project.id, '01 需求/b.md')
    permissions.clear(project.id, '01 需求')
    permissions.clear(project.id, '02 设计/c.md')
    permissions.clear(project.id, '02 设计')
    permissions.clear(project.id, '03 归档/p.png')
    listed = await call(restarted.client, 'list_documents', target)
    assert.equal(listed.documents.length, 5, 'clearing locks restores visibility')
    assert.ok(paths(listed).includes('01 需求/a.md'))
    assert.equal(documentAt(listed, '01 需求/b.md').writable, true)
    await call(restarted.client, 'write_document', { ...target, path: '01 需求/b.md', content: '# B\n\n恢复写入\n' })

    /* ── 10.5 新建空文件夹（含多级路径与写锁拒绝） ── */
    const createdFolder = await call(restarted.client, 'create_folder', { ...target, path: '04 新建/子目录' })
    assert.equal(createdFolder.created, '04 新建/子目录', 'create_folder 应返回规范化路径')
    listed = await call(restarted.client, 'list_documents', target)
    assert.ok(listed.folders.includes('04 新建/子目录'), '新建文件夹应出现在知识库目录中')
    const insideFolder = await call(restarted.client, 'create_document', {
      ...target, path: '04 新建/子目录/说明.md', content: '# 说明\n',
    })
    assert.equal(insideFolder.created, '04 新建/子目录/说明.md')
    await permissions.set(project.id, '04 新建', 'dir', { denyWrite: true })
    await expectFailure(restarted.client, 'create_folder', { ...target, path: '04 新建/另一个' }, /无法在其中新建文件夹/)
    await permissions.clear(project.id, '04 新建')

    /* ── 10.6 删除：写锁 / 读锁 / 文件夹内含受限子项都拒绝；正常项移入 .trash 可恢复 ── */
    await permissions.set(project.id, '02 设计/d.md', 'file', { denyWrite: true })
    await expectFailure(restarted.client, 'delete_document', { ...target, path: '02 设计/d.md' }, /无法删除/)
    await permissions.clear(project.id, '02 设计/d.md')

    await permissions.set(project.id, '02 设计/d.md', 'file', { denyRead: true })
    await expectFailure(restarted.client, 'delete_document', { ...target, path: '02 设计/d.md' }, HIDDEN)
    await permissions.clear(project.id, '02 设计/d.md')

    const deletedFile = await call(restarted.client, 'delete_document', { ...target, path: '02 设计/d.md' })
    assert.equal(deletedFile.deleted, '02 设计/d.md')
    assert.equal(deletedFile.kind, 'file')
    assert.match(deletedFile.movedTo, /^\.trash\//)
    assert.equal(await fs.stat(path.join(vaultDir, '02 设计/d.md')).then(() => true).catch(() => false), false, 'deleted file leaves the vault')
    assert.equal(await fs.stat(path.join(vaultDir, ...deletedFile.movedTo.split('/'))).then(() => true).catch(() => false), true, 'deleted file waits in .trash')
    assert.ok(!paths(await call(restarted.client, 'list_documents', target)).includes('02 设计/d.md'), 'deleted file disappears from the listing')

    await permissions.set(project.id, '02 设计/c.md', 'file', { denyRead: true })
    await expectFailure(restarted.client, 'delete_document', { ...target, path: '02 设计' }, /受 MCP 限制/)
    await permissions.clear(project.id, '02 设计/c.md')

    const deletedFolder = await call(restarted.client, 'delete_document', { ...target, path: '02 设计' })
    assert.equal(deletedFolder.kind, 'folder')
    assert.match(deletedFolder.movedTo, /^\.trash\//)
    assert.ok(!(await call(restarted.client, 'list_documents', target)).folders.includes('02 设计'), 'deleted folder disappears from the tree')

    await restarted.transport.close()
    assert.deepEqual(restarted.protocolErrors, [], 'MCP stdout must stay clean')

    /* ── 11. 失效记录：旧 Vault 根不生效 ── */
    await permissions.set(project.id, '01 需求/b.md', 'file', { denyRead: true })
    database.setVaultRoot(project.id, path.join(profile, 'moved-vault'))
    const stale = permissions.list(project.id)
    assert.ok(stale.every((row) => row.vaultRoot === vaultDir), 'records keep their root snapshot')
    const movedProject = database.getProject(project.id)
    assert.equal(require('../dist/shared/vault-permissions.js').resolveVaultAccess(
      stale, movedProject.vaultRoot, '01 需求/b.md',
    ).denyRead, false, 'records do not apply to a different root')
    assert.equal(require('../dist/shared/vault-permissions.js').resolveVaultAccess(
      stale, vaultDir, '01 需求/b.md',
    ).denyRead, true, 'records apply to their own root')

    /* ── 12. Windows 路径：盘符大小写、/ 与 \ 混用、UNC ── */
    const perm = require('../dist/shared/vault-permissions.js')
    assert.equal(perm.isSameVaultRoot('C:\\Vault', 'c:/vault/'), true, 'Windows 盘符大小写/分隔符应视为同一根')
    assert.equal(perm.isSameVaultRoot('\\\\server\\share', '//SERVER/share'), true, 'UNC 路径大小写不敏感')
    assert.equal(perm.isSameVaultRoot('/Users/A/Vault', '/users/a/vault'), false, 'POSIX 路径保持大小写敏感')
    const winRows = [{
      projectId: 'p', path: '01 需求', kind: 'dir', denyRead: true, denyWrite: false,
      vaultRoot: 'C:\\Vault', updateTime: '',
    }]
    assert.equal(perm.resolveVaultAccess(winRows, 'c:/vault/', '01 需求/文件.md').denyRead, true, 'Windows 根下文件夹锁应继承')
    assert.equal(perm.resolveVaultAccess(winRows, 'C:\\Vault', '01 需求/文件.md').readFrom, '01 需求')

    console.log('Vault permissions verified: hidden reads, write locks, folder inheritance, path variants, Windows roots, move remap, folder creation, delete to .trash, persistence, clear, stale roots.')
  } catch (error) {
    for (const { diagnostics, protocolErrors } of sessions) {
      if (diagnostics.stderr.trim()) console.error(diagnostics.stderr.trim())
      if (protocolErrors.length) console.error('MCP client errors:', protocolErrors.join('\n'))
    }
    throw error
  } finally {
    await Promise.all(sessions.map(({ transport }) => transport.close()))
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
