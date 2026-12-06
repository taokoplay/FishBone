#!/usr/bin/env node
'use strict'

const assert = require('node:assert/strict')
const { fork } = require('node:child_process')
const { createHash } = require('node:crypto')
const { once } = require('node:events')
const { constants, readFileSync } = require('node:fs')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { PROVENANCES, scoreRanking, summarizeSet, selfTest } = require('./search-eval-metrics.cjs')

const appDir = path.resolve(__dirname, '..')
const defaultDir = path.resolve(appDir, '../04-development/评测')
const manifestFile = '检索语料.json'
const snapshotDir = '语料快照'
const setFiles = { golden: '检索-golden.jsonl', supplemental: '检索-补充.jsonl' }
const baselineTool = 'search_documents'
const limit = 30
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const text = (value) => typeof value === 'string' && value.trim().length > 0
const utf8 = (bytes) => new TextDecoder('utf-8', { fatal: true }).decode(bytes)
const help = `node scripts/eval-search.js [--indexed] [--eval-dir <目录>] [--out <文件>] [--warmup N] [--repeat N]
node scripts/eval-search.js --self-test | --permissions
ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/eval-search.js [同上选项]
默认输入为工作区的 04-development/评测，预热 1 轮，计时 3 轮。结果写入 stdout 或 --out 指定文件。\n`

function options(argv) {
  const opts = { dir: defaultDir, warmup: 1, repeat: 3, out: null }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    if (flag === '--indexed') { opts.indexed = true; continue }
    assert.ok(['--eval-dir', '--out', '--warmup', '--repeat'].includes(flag), `未知参数 ${flag}`)
    const value = argv[++i]
    assert.ok(value && !value.startsWith('--'), `${flag} 缺少参数`)
    if (flag === '--eval-dir') opts.dir = path.resolve(value)
    else if (flag === '--out') opts.out = path.resolve(value)
    else {
      const n = Number(value)
      assert.ok(/^\d+$/.test(value) && Number.isSafeInteger(n) && n >= (flag === '--warmup' ? 0 : 1), `${flag} 的次数无效`)
      opts[flag.slice(2)] = n
    }
  }
  return opts
}

function checkRelative(value, where) {
  assert.ok(text(value) && !/[\\\x00-\x1f]/.test(value) && !/^[A-Za-z]:/.test(value), `${where} 必须是工作区相对路径`)
  for (const part of value.split('/')) {
    assert.ok(part && part !== '.' && part !== '..', `${where} 路径无效 ${value}`)
    if (process.platform === 'win32') {
      assert.ok(!/[:*?"<>|]|[. ]$|^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(part), `${where} 的 Windows 路径无效 ${value}`)
    }
  }
}

// Used for identities only. Array.sort() here orders strings by UTF-16 code units, independently of locale.
function hashEntries(entries) {
  return sha256(JSON.stringify([...entries.keys()].sort().map((key) => [key, entries.get(key)])))
}

async function readRegular(filename) {
  const expected = await fs.lstat(filename)
  assert.ok(expected.isFile(), `需要普通文件 ${filename}`)
  const handle = await fs.open(filename, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const actual = await handle.stat()
    assert.ok(actual.isFile() && actual.dev === expected.dev && actual.ino === expected.ino, `读取时文件已变化 ${filename}`)
    return await handle.readFile()
  } finally { await handle.close() }
}

function parseJson(raw, where) {
  try { return JSON.parse(raw) } catch (error) { throw new Error(`${where} 的 JSON 无效 (${error.message})`) }
}

async function readSets(dir) {
  const ids = new Map()
  const sets = {}
  for (const [set, file] of Object.entries(setFiles)) {
    const bytes = await readRegular(path.join(dir, file))
    const questions = []
    for (const [i, line] of utf8(bytes).split(/\r\n|\r|\n/).entries()) {
      if (!line.trim()) continue
      const where = `${file}:${i + 1}`
      const row = parseJson(line, where)
      assert.ok(row && (text(row.id) || Number.isSafeInteger(row.id)), `${where} 缺少有效 id`)
      const key = String(row.id).trim()
      assert.ok(!ids.has(key), `${where} id 重复 ${row.id} (${ids.get(key)})`)
      ids.set(key, where)
      const { id, query, type, provenance, source, expected } = row
      assert.ok(text(query) && ['lexical', 'semantic', 'mixed'].includes(type), `${where} 的问题或类型无效`)
      assert.ok(PROVENANCES.includes(provenance) && (set === 'supplemental') === (provenance === 'scenario'), `${where} 的来源与集合不一致`)
      assert.ok(source && text(source.path) && Number.isSafeInteger(source.line) && source.line >= 1 && text(source.quote), `${where} source 需要 path/line/quote`)
      assert.ok(Array.isArray(expected) && expected.length, `${where} expected 需要至少一个答案`)
      for (const entry of expected) {
        checkRelative(entry?.path, `${where} expected.path`)
        assert.ok(text(entry.section), `${where} expected.section 需要 ATX 标题`)
      }
      // Source locations are evidence references. Only manifest members are opened as corpus documents.
      questions.push({ set, id, query, type, provenance, source, expected })
    }
    sets[set] = { file, sha256: sha256(bytes), questions }
  }
  return sets
}

function headingTitles(markdown, collectMarkdownHeadings) {
  const titles = new Set()
  const lines = markdown.split(/\r\n|\r|\n/)
  const frontmatterEnd = lines[0]?.trimEnd() === '---'
    ? lines.findIndex((line, i) => i > 0 && /^(?:---|\.\.\.)[ \t]*$/.test(line)) : -1
  let fence = ''
  let inComment = false
  for (const line of lines.slice(frontmatterEnd + 1)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = ''
      continue
    }
    if (inComment || /^ {0,3}<!--/.test(line)) {
      inComment = !line.includes('-->')
      continue
    }
    if (marker && (marker[1][0] === '~' || !marker[2].includes('`'))) { fence = marker[1]; continue }
    const heading = /^ {0,3}(#{1,6})[ \t]+(.+)$/.exec(line)
    if (!heading) continue
    const literal = heading[2].replace(/[ \t]+#+[ \t]*$/, '').trim()
    if (!literal) continue
    titles.add(literal)
    titles.add(line.trim())
    // Also accept the heading text displayed by FishBone (e.g. inline code and links).
    titles.add(collectMarkdownHeadings(line.trim())[0].text)
  }
  return titles
}

async function stageCorpus(dir, vaultDir, wanted, collectMarkdownHeadings) {
  const raw = await readRegular(path.join(dir, manifestFile))
  const manifest = parseJson(utf8(raw), manifestFile)
  assert.ok(manifest?.version === 1 && Array.isArray(manifest.documents), `${manifestFile} 需要 version:1 和 documents 数组`)
  const hashes = new Map()
  for (const entry of manifest.documents) {
    checkRelative(entry?.path, manifestFile)
    assert.ok(!hashes.has(entry.path), `${manifestFile} 路径重复 ${entry.path}`)
    assert.ok(typeof entry.sha256 === 'string' && /^[0-9a-f]{64}$/i.test(entry.sha256), `无效 SHA-256 ${entry.path}`)
    hashes.set(entry.path, entry.sha256.toLowerCase())
  }
  for (const name of wanted) assert.ok(hashes.has(name), `expected.path 不在清单 ${name}`)

  const root = path.join(dir, snapshotDir)
  assert.ok((await fs.lstat(root)).isDirectory(), `需要展开的快照目录 ${root}`)
  const missing = new Set(hashes.keys())
  const headings = new Map()
  let totalBytes = 0
  async function walk(prefix) {
    for (const entry of await fs.readdir(path.join(root, prefix), { withFileTypes: true })) {
      const name = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) { await walk(name); continue }
      assert.ok(entry.isFile() && missing.has(name), `快照包含未列出或非普通的文件 ${name}`)
      const bytes = await readRegular(path.join(root, name))
      assert.equal(sha256(bytes), hashes.get(name), `SHA-256 不符 ${name}`)
      const destination = path.join(vaultDir, name)
      await fs.mkdir(path.dirname(destination), { recursive: true })
      await fs.writeFile(destination, bytes, { flag: 'wx', mode: 0o600 })
      totalBytes += bytes.length
      if (wanted.has(name)) headings.set(name, headingTitles(utf8(bytes), collectMarkdownHeadings))
      missing.delete(name)
    }
  }
  await walk('')
  assert.equal(missing.size, 0, `快照缺失清单文件 ${[...missing].join(', ')}`)
  return {
    headings,
    info: { version: 1, manifestFile, manifestSha256: sha256(raw), sha256: hashEntries(hashes),
      hashMethod: 'SHA-256 of UTF-8 JSON.stringify([[path, lowercase sha256], ...]) sorted by path (UTF-16 code units)',
      documentCount: hashes.size, totalBytes },
  }
}

function loadSources() {
  const ts = require('typescript')
  const hashes = new Map()
  // Make .ts enumerable for extensionless imports, including Node versions with a built-in .ts loader.
  Object.defineProperty(require.extensions, '.ts', { configurable: true, enumerable: true, writable: true,
    value(mod, filename) {
      const bytes = readFileSync(filename)
      hashes.set(path.relative(appDir, filename).split(path.sep).join('/'), sha256(bytes))
      const { outputText } = ts.transpileModule(bytes.toString('utf8'), { fileName: filename, compilerOptions: {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
      } })
      mod._compile(outputText, filename)
    },
  })
  return hashes
}

async function measureSet(client, project, dataset, searchable, { warmup, repeat, indexed }) {
  const tool = indexed ? 'search_knowledge' : baselineTool
  const passages = new Map()
  const rankings = new Map()
  const questions = dataset.questions.map((q) => ({ ...q, latencyMs: [] }))
  for (let round = -warmup; round < repeat; round++) {
    for (const q of questions) {
      const request = { name: tool, arguments: { project, query: q.query, ...(indexed ? { limit } : {}) } }
      const start = process.hrtime.bigint()
      const result = await client.callTool(request)
      const durationMs = Number(process.hrtime.bigint() - start) / 1e6
      const message = () => result.content.filter((item) => item.type === 'text').map((item) => item.text).join('\n')
      if (result.isError) throw new Error(`${tool} (${q.id}) ${message()}`)
      const payload = result.structuredContent ?? parseJson(message(), `${tool} (${q.id})`)
      assert.ok(Array.isArray(payload.hits) && payload.count === payload.hits.length && payload.count <= limit, `${q.id} 的 hits/count 无效`)
      const paths = payload.hits.map((hit) => hit.path)
      if (indexed) {
        assert.equal(payload.mode, 'fts5', `${q.id} 未命中持久化检索路径`)
        const sections = payload.hits.map(({path,headingPath,lineRange,matchLine,snippet,revision}) => ({path,headingPath,lineRange,matchLine,snippet,revision}))
        if (passages.has(q.id)) assert.deepEqual(sections, passages.get(q.id), `${q.id} 段落排序发生变化`)
        else passages.set(q.id, sections)
      }
      for (const name of paths) assert.ok(searchable.has(name), `${q.id} 返回了快照以外的路径 ${name}`)
      if (rankings.has(q.id)) assert.deepEqual(paths, rankings.get(q.id), `${q.id} 第 ${round + 1} 轮返回顺序不稳定`)
      else rankings.set(q.id, paths)
      if (round >= 0) q.latencyMs.push(durationMs)
    }
  }
  return questions.map((q) => {
    const paths = rankings.get(q.id)
    return { ...q, top10: paths.slice(0, 10), ...(indexed ? { topPassages: passages.get(q.id).slice(0, 10) } : {}), returnedCount: paths.length, ...scoreRanking(paths, q.expected) }
  })
}

async function evaluate(opts, profile) {
  const sourceHashes = loadSources()
  const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js')
  const { ProjectDatabase } = require('../src/main/db/project-database.ts')
  const { VaultService } = require('../src/main/vault/vault-service.ts')
  const { VaultPermissionService } = require('../src/main/vault/vault-permissions.ts')
  const { createFishboneMcpServer, setMcpRuntime } = require('../src/main/mcp/mcp-server.ts')
  const { collectMarkdownHeadings } = require('../src/shared/markdown-outline.ts')
  const { version } = require('../package.json')
  setMcpRuntime({ version, userDataDir: profile, exit: (code) => { throw new Error(`MCP exit ${code}`) } })
  await fs.writeFile(path.join(profile, 'mcp.json'), JSON.stringify({ enabled: true, allowWrite: false, http: { enabled: false } }), { mode: 0o600 })
  const database = new ProjectDatabase(path.join(profile, 'fishbone.sqlite'))
  assert.equal(database.kind, 'sqlite', '基线必须使用 SQLite，请核对 better-sqlite3 与运行时 ABI')
  const vault = new VaultService(database)
  const permissions = new VaultPermissionService(database)
  const server = createFishboneMcpServer(database, vault, permissions)
  const client = new Client({ name: 'fishbone-search-eval', version })
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  try {
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
    if (opts.permissionsOnly) {
      const legacy = await require('./verify-knowledge-search.js')({ client, database, vault, permissions, profile })
      const indexed = await require('./verify-knowledge-mcp.js')({ client, database, vault, permissions, profile })
      return { legacy, indexed }
    }
    const datasets = await readSets(opts.dir)
    const wanted = new Set(Object.values(datasets).flatMap((s) => s.questions.flatMap((q) => q.expected.map((e) => e.path))))
    const tool = opts.indexed ? 'search_knowledge' : baselineTool
    const vaultDir = path.join(profile, 'vault')
    await fs.mkdir(vaultDir)
    const corpus = await stageCorpus(opts.dir, vaultDir, wanted, collectMarkdownHeadings)
    const project = database.createProject({ name: 'Phase 0 检索评测' }, { seedSampleData: false })
    await vault.bind(project.id, vaultDir)
    const searchable = new Set((await vault.listDocuments(project.id)).filter((e) => e.ext === '.md').map((e) => e.path))
    for (const dataset of Object.values(datasets)) {
      for (const q of dataset.questions) {
        for (const e of q.expected) {
          assert.ok(searchable.has(e.path), `${q.id} 的文档对 search_documents 不可达 ${e.path}`)
          assert.ok(corpus.headings.get(e.path)?.has(e.section), `${q.id} 找不到 ATX 标题 ${e.path} / ${e.section}`)
        }
      }
    }
    let indexStatus
    if (opts.indexed) {
      const result = await client.callTool({ name: 'knowledge_index_status', arguments: { project: project.id } })
      assert.ok(!result.isError)
      indexStatus = result.structuredContent ?? JSON.parse(result.content.find((c) => c.type === 'text').text)
    }
    const sets = {}
    const questions = []
    for (const [name, dataset] of Object.entries(datasets)) {
      const rows = await measureSet(client, project.id, dataset, searchable, opts)
      sets[name] = { file: dataset.file, sha256: dataset.sha256, ...summarizeSet(rows) }
      questions.push(...rows)
    }
    return {
      schemaVersion: 1,
      engine: { name: tool, version, server: client.getServerVersion(), source: 'src/main/mcp/mcp-server.ts',
        matching: opts.indexed ? 'FTS5 Markdown sections + BM25' : 'case-insensitive literal substring in Markdown content', loadedTsSha256: hashEntries(sourceHashes),
        transport: 'InMemoryTransport', databaseKind: database.kind, resultLimit: limit },
      environment: { platform: process.platform, arch: process.arch, osRelease: os.release(), node: process.versions.node,
        electron: process.versions.electron ?? null, modulesABI: process.versions.modules, icu: process.versions.icu, cldr: process.versions.cldr,
        collation: 'VaultService.listDocuments: a.path.localeCompare(b.path)', collator: new Intl.Collator().resolvedOptions(),
        LANG: process.env.LANG ?? null, LC_ALL: process.env.LC_ALL ?? null, LC_COLLATE: process.env.LC_COLLATE ?? null },
      corpus: { ...corpus.info, searchableMarkdownCount: searchable.size, ...(indexStatus ? { indexStatus } : {}) },
      protocol: { warmup: opts.warmup, repeat: opts.repeat,
        order: 'golden then supplemental, each set in serial JSONL-order passes',
        timing: 'process.hrtime.bigint around await client.callTool, including SDK and server work. Hit extraction and scoring follow the timed call.',
        latency: 'milliseconds, pooled measured calls only, nearest rank ceil(p * sample count)',
        relevance: 'binary distinct expected paths, first occurrence earns gain at original rank, macro mean per question',
        stability: 'equality of full returned path sequences including warmup', comparisonsPerQuestion: opts.warmup + opts.repeat - 1 },
      sets, diagnosticAll: summarizeSet(questions), questions,
    }
  } finally {
    try { await client.close() } finally { await server.close() }
  }
}

function executable() {
  if (process.versions.electron) return process.execPath
  try {
    // Requiring the JS entry point alone does not load the native binding.
    const Sqlite = require('better-sqlite3')
    new Sqlite(':memory:').close()
    return process.execPath
  } catch { return require('electron') }
}

// ProjectDatabase and the MCP activity feed keep native handles for the process lifetime.
// Wait for the worker to exit before removing its private directory, including on Windows.
async function isolatedRun(opts) {
  const execPath = executable()
  const scratch = await fs.realpath(process.env.PI_SCRATCH_DIR || os.tmpdir())
  const rel = path.relative(opts.dir, scratch).split(path.sep).join('/')
  assert.ok(rel !== snapshotDir && !rel.startsWith(`${snapshotDir}/`), '临时 profile 必须位于语料快照之外')
  const root = await fs.mkdtemp(path.join(scratch, 'fishbone-search-eval-'))
  try {
    const child = fork(__filename, ['--mcp-worker'], { cwd: root, execPath, execArgv: [],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', FISHBONE_USER_DATA: path.join(root, 'profile') },
      stdio: ['ignore', 2, 2, 'ipc'] })
    const stop = () => child.kill('SIGTERM')
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
    try {
      let report
      child.once('message', (value) => { report = value })
      const done = once(child, 'close')
      child.send({ dir: opts.dir, warmup: opts.warmup, repeat: opts.repeat, indexed: Boolean(opts.indexed), permissionsOnly: Boolean(opts.permissionsOnly) })
      const [code, signal] = await done
      assert.ok(code === 0 && report, `评测进程退出 (${signal ?? code})`)
      return report
    } finally {
      process.off('SIGINT', stop)
      process.off('SIGTERM', stop)
    }
  } finally {
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3 })
  }
}

async function writeReport(dir, out, report) {
  const parent = await fs.realpath(path.dirname(out))
  const dest = path.join(parent, path.basename(out))
  const rel = path.relative(dir, dest).split(path.sep).join('/').toLowerCase()
  const inputs = [manifestFile, ...Object.values(setFiles), '检索语料.tar.gz', snapshotDir]
  assert.ok(!inputs.includes(rel) && !rel.startsWith(`${snapshotDir}/`), '--out 不能指向评测输入')
  const existing = await fs.lstat(dest).catch((err) => {
    if (err.code !== 'ENOENT') throw err
    return null
  })
  if (!existing) return fs.writeFile(dest, report, { flag: 'wx', mode: 0o600 })
  assert.ok(existing.isFile() && existing.nlink === 1 && !/\.(?:md|db|sqlite3?)(?:-(?:wal|shm|journal))?$/i.test(dest), '--out 需要独立的报告文件')
  const handle = await fs.open(dest, constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const actual = await handle.stat()
    assert.ok(actual.dev === existing.dev && actual.ino === existing.ino && actual.nlink === 1, '--out 已变化')
    await handle.truncate(0)
    await handle.writeFile(report)
  } finally { await handle.close() }
}

async function main(argv) {
  if (argv.length === 1 && argv[0] === '--mcp-worker' && process.send) {
    try {
      const [opts] = await once(process, 'message')
      const profile = path.resolve('profile')
      await fs.mkdir(profile, { mode: 0o700 })
      const report = await evaluate(opts, profile)
      await new Promise((resolve, reject) => process.send(report, (err) => err ? reject(err) : resolve()))
    } finally { if (process.connected) process.disconnect() }
    return
  }
  if (argv.length === 1 && ['--help', '-h'].includes(argv[0])) return process.stdout.write(help)
  if (argv.length === 1 && argv[0] === '--self-test') {
    selfTest()
    return process.stdout.write('{"selfTest":"passed"}\n')
  }
  if (argv.length === 1 && argv[0] === '--permissions') {
    const results = await isolatedRun({ dir: defaultDir, permissionsOnly: true })
    return process.stdout.write(JSON.stringify(results, null, 2) + '\n')
  }
  const opts = options(argv)
  assert.ok((await fs.lstat(opts.dir)).isDirectory(), `需要评测目录 ${opts.dir}`)
  opts.dir = await fs.realpath(opts.dir)
  const report = JSON.stringify(await isolatedRun(opts), null, 2) + '\n'
  if (opts.out) await writeReport(opts.dir, opts.out, report)
  else process.stdout.write(report)
}

if (require.main === module) main(process.argv.slice(2)).catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
