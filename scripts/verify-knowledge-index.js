'use strict'

// Run after build: ELECTRON_RUN_AS_NODE=1 electron scripts/verify-knowledge-index.js
// Each worker exits and releases *all* SQLite handles before opening the same private profile again.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { spawnSync } = require('node:child_process')

async function check(stage, profile) {
  const Sqlite = require('better-sqlite3')
  const { ProjectDatabase } = require('../dist/main/db/project-database.js')
  const { VaultService } = require('../dist/main/vault/vault-service.js')
  const { VaultPermissionService } = require('../dist/main/vault/vault-permissions.js')
  const { KnowledgeSearch, getKnowledgeSearch } = require('../dist/main/search/knowledge-search.js')
  const database = new ProjectDatabase(path.join(profile, 'fixture.sqlite'))
  assert.equal(database.kind, 'sqlite')
  const vault = new VaultService(database)
  const permissions = new VaultPermissionService(database)
  const svc = getKnowledgeSearch(database, vault, permissions, profile)
  const vaultDir = path.join(profile, 'vault')
  const filename = path.join(profile, 'search', 'index.sqlite')
  const names = ['说明.md','归档/二.md','子目录/三.md']
  if (stage === 'build') {
    const project = database.createProject({ name: '索引重启验收' }, { seedSampleData: false })
    await fs.writeFile(path.join(profile, 'id'), project.id)
    for (const [i, name] of names.entries()) {
      await fs.mkdir(path.dirname(path.join(vaultDir, name)), { recursive: true })
      await fs.writeFile(path.join(vaultDir, name), `# 资料 ${i}\n\n## 容量上限\n\n${i ? '蜂巢归档' : '星砂校准'}包含完整正文。\n`)
    }
    await vault.bind(project.id, vaultDir)
  }
  const id = await fs.readFile(path.join(profile, 'id'),'utf8')
  const from = (q, audience='mcp') => svc.search(id,q,{ audience, limit:10 })
  const originalOpen = fs.open
  let opened = []
  fs.open = async function(file,...rest) {
    if (String(file).endsWith('.md')) opened.push(String(file))
    return originalOpen.call(this,file,...rest)
  }
  try {
    const status = await svc.status(id)
    assert.equal(status.mode,'fts5')
    assert.equal(status.docs,3)
    assert.ok(status.chunks >= 3)
    const hit = (await from('星砂校准')).hits[0]
    assert.equal(hit.path,'说明.md'); assert.equal(hit.matchLine,5); assert.equal(hit.headingPath.at(-1),'容量上限')
    assert.ok(hit.snippet.includes('星砂校准'))
    const index = new Sqlite(filename, {readonly:true})
    assert.equal(index.prepare('SELECT count(*) FROM kb_fts WHERE kb_fts MATCH ?').pluck().get('星砂'),1)
    if (stage === 'build') {
      assert.equal(opened.length,3)
      const movedDir = `${vaultDir}-offline`
      await fs.rename(vaultDir, movedDir)
      try { await assert.rejects(from('星砂校准'), /无法访问/) }
      finally { await fs.rename(movedDir, vaultDir) }
      assert.equal((await from('星砂校准')).hits[0].path, '说明.md')
      await fs.writeFile(path.join(profile,'initial'),JSON.stringify(status))
      console.log('首次进程：读取 3 篇正文并写入完整段落索引')
    } else {
      assert.equal(opened.length,0,'重启并查询未改的内容不应重读 Markdown')
      assert.equal(status.lastIndexedAt,JSON.parse(await fs.readFile(path.join(profile,'initial'))).lastIndexedAt)
      console.log('新进程：复用 3 篇正文的磁盘索引，Markdown 正文读取 0 次')
      await vault.writeDocument(id,'说明.md','# 资料\n\n## 定位\n\n银杏指南已修订。')
      assert.equal((await from('星砂校准')).count,0)
      assert.equal((await from('银杏指南')).hits[0].matchLine,5)
      assert.equal(opened.length,1,'编辑一篇只能重读变更文件')
      const t = await fs.stat(path.join(vaultDir,'说明.md'))
      await fs.writeFile(path.join(vaultDir,'说明.md'),'# 资料\n\n## 定位\n\n珊瑚指南已修订。')
      await fs.utimes(path.join(vaultDir,'说明.md'),t.atime,t.mtime)
      await svc.status(id) // Force the external metadata reconciliation without waiting 60s.
      assert.ok((await from('珊瑚')).hits[0].snippet.includes('珊瑚'))
      assert.equal((await from('银杏')).count,0)
      await vault.moveDocument(id,'说明.md','换名.md')
      assert.equal((await from('珊瑚')).hits[0].path,'换名.md')
      await permissions.set(id,'归档','dir',{denyRead:true})
      assert.equal(index.prepare('SELECT count(*) FROM kb_files WHERE path=?').pluck().get('归档/二.md'),0)
      assert.ok((await from('蜂巢')).hits.every(h=>h.path!=='归档/二.md'))
      assert.ok((await from('蜂巢','desktop')).hits.some(h=>h.path==='归档/二.md'))
      assert.equal(index.prepare('SELECT count(*) FROM kb_files WHERE path=?').pluck().get('归档/二.md'),0)
      permissions.clear(id,'归档')
      assert.ok((await from('蜂巢')).hits.some(h=>h.path==='归档/二.md'))
      await vault.trashPath(id,'换名.md'); assert.equal((await from('珊瑚')).count,0)
      const fallbackDir = path.join(profile,'fallback'); await fs.mkdir(fallbackDir)
      await fs.writeFile(path.join(fallbackDir,'search'),'fixture blocks SQLite creation')
      const fallback = new KnowledgeSearch(database,vault,permissions,fallbackDir)
      const degraded = await fallback.search(id,'蜂巢',{audience:'mcp'})
      assert.equal(degraded.mode,'scan'); assert.ok(degraded.hits.length); fallback.close()
      const freshDir = path.join(profile,'second-vault'); await fs.mkdir(freshDir); await fs.writeFile(path.join(freshDir,'新库.md'),'# 月桂\n花岗岩标记')
      await vault.bind(id,freshDir); assert.equal((await from('蜂巢')).count,0); assert.equal((await from('花岗岩')).hits[0].path,'新库.md')
      vault.unbind(id); assert.equal(index.prepare('SELECT count(*) FROM kb_files WHERE project=?').pluck().get(id),0)
      console.log('编辑、同大小外部改写、改名、读锁清除与恢复、桌面权限、删除、换库、解绑、扫描降级通过')
    }
    index.close()
  } finally { fs.open=originalOpen; svc.close() }
}

async function main() {
  if (process.argv[2] === 'build' || process.argv[2] === 'reopen') return check(process.argv[2],process.argv[3])
  const base = await fs.mkdtemp(path.join(process.env.PI_SCRATCH_DIR || os.tmpdir(),'fishbone-content-index-'))
  try {
    for (const stage of ['build','reopen']) {
      const run = spawnSync(process.execPath,[__filename,stage,base],{stdio:'inherit',env:{...process.env,ELECTRON_RUN_AS_NODE:'1'}})
      assert.equal(run.status,0,`${stage} 验收失败`)
    }
  } finally { await fs.rm(base,{recursive:true,force:true,maxRetries:3}) }
}
main().catch(error=>{ console.error(error); process.exitCode=1 })
