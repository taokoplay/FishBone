/* 拖入文件夹识别 + 导入：ELECTRON_RUN_AS_NODE=1 electron scripts/verify-project-import.js */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { VaultService } = require('../dist/main/vault/vault-service.js')
const { detectProjectFolder } = require('../dist/shared/project-detect.js')
const { inspectProjectFolder, importProjectFolder } = require('../dist/main/project-import.js')
const { projectManifestContents } = require('../dist/main/project-folder.js')

const E = (p, isDirectory = false) => ({ path: p, isDirectory })

async function main() {
  /* ── 1. detectProjectFolder 纯函数 ── */
  const ios = detectProjectFolder('/x/BoneUIKit', [E('Package.swift'), E('README.md'), E('Sources/', true), E('Sources/a.swift'), E('Tests/', true)], null)
  assert.deepEqual(ios.types, ['iOS', 'iPadOS'], 'Package.swift → iOS + iPadOS')
  assert.equal(ios.vault, null)
  assert.ok(ios.highlights.includes('Package.swift') && ios.highlights.includes('README.md'))

  const electron = detectProjectFolder('/x/FishBone', [E('package.json'), E('src/', true), E('src/main/', true), E('src/preload/', true), E('electron/', true)], null)
  assert.deepEqual(electron.types, ['Mac 桌面端', 'Windows 桌面端'], 'src/main → Electron 桌面端')
  assert.equal(electron.evidence[0], 'Electron 工程')

  const vaultFolder = detectProjectFolder('/x/漂亮书', [E('知识库/', true), E('知识库/.obsidian/', true), E('知识库/欢迎.md'), E('README.md')], null)
  assert.equal(vaultFolder.vault, '知识库', '识别子目录知识库')
  assert.equal(vaultFolder.types.length, 0, '没有代码特征不乱猜')

  const bare = detectProjectFolder('/x/FrameCraft', [E('README.md'), E('notes.txt')], null)
  assert.equal(bare.types.length, 0)
  assert.equal(bare.vault, null)
  assert.equal(bare.folderName, 'FrameCraft')

  /* manifest 校验 */
  const valid = detectProjectFolder('/x/A', [], { app: 'FishBone', schemaVersion: 1, id: 'abc', name: '原项目', types: ['iOS', '不存在的类型'] })
  assert.equal(valid.manifest.valid, true)
  assert.equal(valid.manifest.name, '原项目')
  assert.deepEqual(valid.types, ['iOS'], 'manifest 类型过滤非法值，且优先于推断')
  const wrongApp = detectProjectFolder('/x/A', [], { app: 'Other', id: 'abc' })
  assert.equal(wrongApp.manifest.valid, false)
  assert.match(wrongApp.manifest.reason, /app 字段/)
  const noId = detectProjectFolder('/x/A', [], { app: 'FishBone' })
  assert.equal(noId.manifest.valid, false)
  assert.match(noId.manifest.reason, /缺少 id/)
  const invalid = detectProjectFolder('/x/A', [], 'invalid')
  assert.equal(invalid.manifest.valid, false)
  assert.match(invalid.manifest.reason, /JSON/)

  /* ── 2. inspectProjectFolder + importProjectFolder 端到端 ── */
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fb-import-'))
  const db = new ProjectDatabase(':memory:')
  const vault = new VaultService(db)
  const writeManifest = async (directory, manifest) => {
    await fs.mkdir(path.join(directory, '.fishbone'), { recursive: true })
    await fs.writeFile(path.join(directory, '.fishbone', 'project.json'), projectManifestContents(manifest), 'utf8')
  }

  // 2a. 带 manifest 的目录：恢复原 id
  const restoreDir = path.join(root, '换机项目')
  await fs.mkdir(path.join(restoreDir, '知识库'), { recursive: true })
  await fs.writeFile(path.join(restoreDir, '知识库', '欢迎.md'), '# hi')
  await writeManifest(restoreDir, { id: 'orig-id-1234', name: '原名', types: ['iOS'] })
  const inspected = await inspectProjectFolder(restoreDir, db)
  assert.equal(inspected.ok, true)
  assert.equal(inspected.detected.manifest.valid, true)
  assert.equal(inspected.detected.vault, '知识库')
  assert.equal(inspected.idTaken, null)
  const imported = await importProjectFolder({ directory: restoreDir, bindVault: true }, db, vault, writeManifest)
  assert.equal(imported.ok, true, imported.error)
  assert.equal(imported.result.project.id, 'orig-id-1234', '沿用 manifest id')
  assert.equal(imported.result.project.name, '原名')
  assert.equal(imported.result.manifestWritten, false, 'manifest 有效不重写')
  assert.equal(imported.result.vaultBound, true)
  assert.ok(db.getProject('orig-id-1234').vaultRoot, '知识库已绑定')

  // 2b. 同目录再导：拒绝
  const dup = await importProjectFolder({ directory: restoreDir }, db, vault, writeManifest)
  assert.equal(dup.ok, false)
  assert.match(dup.error, /已是项目/)

  // 2c. manifest id 已被占用：作为新项目导入
  const copiedDir = path.join(root, '复制出来的项目')
  await fs.mkdir(copiedDir, { recursive: true })
  await writeManifest(copiedDir, { id: 'orig-id-1234', name: '复制件', types: [] })
  const inspected2 = await inspectProjectFolder(copiedDir, db)
  assert.deepEqual(inspected2.idTaken, { id: 'orig-id-1234', name: '原名' })
  const imported2 = await importProjectFolder({ directory: copiedDir }, db, vault, writeManifest)
  assert.equal(imported2.ok, true)
  assert.notEqual(imported2.result.project.id, 'orig-id-1234', 'id 冲突时分配新 id')
  assert.equal(imported2.result.manifestWritten, false, 'manifest 本身有效，不重写（id 冲突由数据库层处理）')

  // 2d. 裸代码目录：推断类型 + 写 manifest
  const codeDir = path.join(root, 'NewKit')
  await fs.mkdir(path.join(codeDir, 'Sources'), { recursive: true })
  await fs.writeFile(path.join(codeDir, 'Package.swift'), '// swift package')
  await fs.writeFile(path.join(codeDir, 'README.md'), '# NewKit')
  const inspected3 = await inspectProjectFolder(codeDir, db)
  assert.deepEqual(inspected3.detected.types, ['iOS', 'iPadOS'])
  const imported3 = await importProjectFolder({ directory: codeDir, types: ['SDK'] }, db, vault, writeManifest)
  assert.equal(imported3.ok, true)
  assert.equal(imported3.result.project.name, 'NewKit', '没 manifest 用文件夹名')
  assert.deepEqual(imported3.result.project.types, ['SDK'], '显式 types 覆盖推断')
  assert.equal(imported3.result.manifestWritten, true)
  const written = JSON.parse(await fs.readFile(path.join(codeDir, '.fishbone', 'project.json'), 'utf8'))
  assert.equal(written.id, imported3.result.project.id)
  assert.equal(written.app, 'FishBone')

  // 2e. 无效 manifest：重新写入
  const badDir = path.join(root, '坏配置')
  await fs.mkdir(path.join(badDir, '.fishbone'), { recursive: true })
  await fs.writeFile(path.join(badDir, '.fishbone', 'project.json'), '{ not json')
  const inspected4 = await inspectProjectFolder(badDir, db)
  assert.match(inspected4.detected.manifest.reason, /JSON/)
  const imported4 = await importProjectFolder({ directory: badDir }, db, vault, writeManifest)
  assert.equal(imported4.ok, true)
  assert.equal(imported4.result.manifestWritten, true)

  // 2f. 非目录
  const notDir = await inspectProjectFolder(path.join(root, '不存在'), db)
  assert.equal(notDir.ok, false)

  console.log('项目导入验证通过：类型推断、知识库识别、manifest 校验（有效 / 错 app / 缺 id / 坏 JSON）、id 沿用与冲突、目录重复拒绝')
  await fs.rm(root, { recursive: true, force: true })
}

main().catch((error) => { console.error(error); process.exit(1) })
