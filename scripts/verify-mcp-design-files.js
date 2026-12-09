/* 知识库设计文件（.dbml / openapi.yaml）端到端断言：ELECTRON_RUN_AS_NODE=1 electron scripts/verify-mcp-design-files.js */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { VaultService } = require('../dist/main/vault/vault-service.js')
const { VaultPermissionService } = require('../dist/main/vault/vault-permissions.js')
const { createFishboneMcpServer, setMcpRuntime } = require('../dist/main/mcp/mcp-server.js')
const dbmlParse = require('@dbml/parse')
const { createDbmlCompiler, parseDbmlWith, serializeDbml, dbmlToMermaid } = require('../dist/shared/dbml-model.js')
const compiler = createDbmlCompiler(dbmlParse)
const { normalizeDbmlSchema } = require('../dist/main/knowledge-design/dbml-normalize.js')
const { introspectSqliteFile } = require('../dist/main/knowledge-design/sqlite-introspect.js')
const { endpointsToOpenApi } = require('../dist/main/knowledge-design/design-files.js')
const { apiDesignFromOpenApi } = require('../dist/shared/openapi-parse.js')

const text = (result) => result.content.filter((item) => item.type === 'text').map((item) => item.text).join('\n')
const payload = (result) => JSON.parse(text(result))
const parse = (source) => parseDbmlWith(compiler, source)

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-design-files-'))
  await fs.writeFile(path.join(root, 'mcp.json'), JSON.stringify({ enabled: true, allowWrite: true }), { mode: 0o600 })
  setMcpRuntime({ version: 'verify', userDataDir: root, exit: (code) => process.exit(code) })

  const projectDir = path.join(root, '项目')
  await fs.mkdir(projectDir, { recursive: true })
  const db = new ProjectDatabase(path.join(root, 'fishbone.sqlite'))
  const project = db.createProject({ name: '设计文件验证', directory: projectDir })
  const vault = new VaultService(db)
  const permissions = new VaultPermissionService(db)
  await vault.createInProject(project.id)
  await vault.createFolder(project.id, '数据库设计')

  const server = createFishboneMcpServer(db, vault, permissions)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'design-files-verification', version: '1.0.0' })
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  const call = (name, args) => client.callTool({ name, arguments: args })

  /* ── 1. normalizeDbmlSchema → serializeDbml → parse 闭环 ── */
  const normalized = normalizeDbmlSchema({
    name: 'shop', dialect: 'MySQL',
    tables: [
      {
        name: 'users', note: '用户主表', columns: [
          { name: 'id', type: 'BIGINT', primaryKey: true, increment: true, note: '主键' },
          { name: 'email', type: 'VARCHAR(255)', notNull: true, unique: true },
        ],
      },
      {
        name: 'orders', columns: [
          { name: 'id', type: 'BIGINT', primaryKey: true },
          { name: 'user_id', type: 'BIGINT', notNull: true },
        ],
        indexes: [{ name: 'idx_orders_user', columns: ['user_id'] }],
        foreignKeys: [{ column: 'user_id', refTable: 'users', refColumn: 'id', onDelete: 'cascade' }],
      },
    ],
    tableGroups: [{ name: '交易', tables: ['users', 'orders'] }],
  })
  const dbml = serializeDbml(normalized)
  assert.match(dbml, /TableGroup 交易/, '中文表组名不需要引号')
  const roundTrip = parse(dbml)
  assert.equal(roundTrip.tables.length, 2)
  assert.equal(roundTrip.refs.length, 1)
  assert.equal(roundTrip.refs[0].onDelete, 'cascade')
  assert.equal(roundTrip.tables.find((t) => t.name === 'orders').columns.find((c) => c.name === 'user_id').notNull, true, 'not null 不能丢')
  assert.equal(roundTrip.tables.find((t) => t.name === 'orders').group, '交易')
  /* 只给了 foreignKeys、note 没写指向：归一化时自动补 `→ 表.列`，视图才能渲染跳转链接 */
  assert.equal(roundTrip.tables.find((t) => t.name === 'orders').columns.find((c) => c.name === 'user_id').note, '→ users.id')

  /* 已有 `→` 的 note 不重复补；跨库引用带库前缀 */
  const annotated = normalizeDbmlSchema({
    tables: [
      { schema: 'main', name: 'users', columns: [{ name: 'id', type: 'text', primaryKey: true }] },
      {
        schema: 'cache', name: 'tokens', columns: [
          { name: 'user_id', type: 'text', notNull: true, note: '会话归属；→ main.users.id' },
          { name: 'device_id', type: 'text' },
        ],
        foreignKeys: [
          { column: 'user_id', refTable: 'main.users', refColumn: 'id' },
          { column: 'device_id', refTable: 'devices', refColumn: 'id' },
        ],
      },
      { schema: 'cache', name: 'devices', columns: [{ name: 'id', type: 'text', primaryKey: true }] },
    ],
  })
  const tokenColumns = annotated.tables.find((t) => t.name === 'tokens').columns
  assert.equal(tokenColumns.find((c) => c.name === 'user_id').note, '会话归属；→ main.users.id', '已有 → 不重复补')
  assert.equal(tokenColumns.find((c) => c.name === 'device_id').note, '→ devices.id', '同库引用不写库前缀')
  assert.deepEqual(annotated.refs.map((r) => `${r.from.schema}.${r.from.table}`), ['main.users', 'cache.devices'], 'refTable 带库前缀时拆开')
  assert.match(dbmlToMermaid(roundTrip), /users \|\|--o\{ orders : "user_id"/, 'ER 图父表 ||--o{ 子表')

  /* ── 1b. Ref 方向：父表字段是 pk/unique；两边都是时按书写顺序 ── */
  const dir1 = parse(`Table users { id int [pk] }\nTable orders { user_id int [not null] }\nRef: users.id < orders.user_id`)
  assert.deepEqual([dir1.refs[0].from.table, dir1.refs[0].to.table], ['users', 'orders'], '父 < 子：pk 侧是父')
  const dir2 = parse(`Table users { id int [pk] }\nTable orders { user_id int [not null] }\nRef: orders.user_id > users.id`)
  assert.deepEqual([dir2.refs[0].from.table, dir2.refs[0].to.table], ['users', 'orders'], '子 > 父：pk 侧仍是父')
  const dir3 = parse(`Table a { x int [pk] }\nTable b { y int [pk] }\nRef: a.x < b.y`)
  assert.deepEqual([dir3.refs[0].from.table, dir3.refs[0].to.table], ['a', 'b'], '两边都 pk：第一个为父')
  const dir4 = parse(`Table users { id int [pk] }\nTable profile { user_id int [pk] }\nRef: users.id < profile.user_id`)
  assert.deepEqual([dir4.refs[0].from.table, dir4.refs[0].to.table], ['users', 'profile'], '一对一：< 左侧是父')
  const dir5 = parse(`Table books { ident text [pk] }\nTable assets { asset_id text [pk] }\nRef: books.ident > assets.asset_id`)
  assert.deepEqual([dir5.refs[0].from.table, dir5.refs[0].to.table], ['assets', 'books'], '一对一：> 左侧是子')
  assert.match(dbmlToMermaid(dir4), /users \|\|--\|\| profile/, '两边都 pk → 一对一')
  assert.match(dbmlToMermaid(dir1), /users \|\|--o\{ orders : "user_id"/, '一对多')

  /* ── 2. 归一化错误信息面向 Agent ── */
  assert.throws(() => normalizeDbmlSchema({ tables: [{ name: 'a', columns: [{ name: 'id' }] }] }), /columns\[0\]\.id 缺少 type/)
  assert.throws(() => normalizeDbmlSchema({ tables: [{ name: 'a', columns: [{ name: 'id', type: 'int' }], foreignKeys: [{ column: 'x', refTable: 'nope', refColumn: 'id' }] }] }), /外键引用了不存在的表：public\.nope/)

  /* ── 3. sync_database_design(tables) → 写入 .dbml，路径进已有「数据库设计」分组 ── */
  const synced = payload(await call('sync_database_design', { project: project.id, tables: [
    { name: 'books', columns: [{ name: 'id', type: 'TEXT', primaryKey: true }, { name: 'title', type: 'TEXT', notNull: true }] },
    { name: 'pages', columns: [{ name: 'id', type: 'TEXT', primaryKey: true }, { name: 'book_id', type: 'TEXT', notNull: true }], foreignKeys: [{ column: 'book_id', refTable: 'books', refColumn: 'id', onDelete: 'cascade' }] },
  ], dialect: 'SQLite' }))
  assert.equal(synced.path, '数据库设计/schema.dbml', '默认应落到「数据库设计」分组')
  assert.equal(synced.tables, 2)
  assert.equal(synced.note, '已新建')
  const onDisk = await fs.readFile(path.join(projectDir, '知识库', '数据库设计', 'schema.dbml'), 'utf8')
  assert.match(onDisk, /Ref: books\.id < pages\.book_id \[delete: cascade\]/)

  /* ── 4. 再次同步同库：幂等覆盖，不新建第二份 ── */
  const again = payload(await call('sync_database_design', { project: project.id, dbml: `${onDisk.trim()}\n\nTable tags {\n  id TEXT [pk]\n}\n` }))
  assert.equal(again.path, '数据库设计/schema.dbml', '同名库必须复用已有文件')
  assert.equal(again.tables, 3)
  assert.equal(again.note, '已覆盖')
  const docs = payload(await call('list_documents', { project: project.id }))
  assert.equal(docs.documents.filter((doc) => doc.path.endsWith('.dbml')).length, 1, '一个库只能有一个 .dbml')

  /* ── 5. read_document 能读 .dbml；无效 DBML 被拒绝并带行号 ── */
  const read = payload(await call('read_document', { project: project.id, path: '数据库设计/schema.dbml' }))
  assert.match(read.content, /Table tags/)
  const broken = await call('sync_database_design', { project: project.id, dbml: 'Table db_books 书架表 {\n  id TEXT [pk]\n}\n' })
  assert.equal(broken.isError, true, '含空格的表名不加引号必须被拒绝')
  assert.match(text(broken), /DBML 无效/)

  /* ── 6. sync_api_design(endpoints) → OpenAPI 3.0 yaml，能被解析回来 ── */
  const api = payload(await call('sync_api_design', { project: project.id, title: '书店 API', baseUrl: 'https://api.example.com', endpoints: [
    { method: 'GET', path: '/books', summary: '书列表', tags: ['书籍'], params: [{ name: 'page', location: 'query', type: 'integer' }], responses: [{ status: 200, description: 'OK', fields: [{ name: 'items', type: 'array' }] }] },
    { method: 'POST', path: '/books', summary: '新建', tags: ['书籍'], body: { contentType: 'application/json', fields: [{ name: 'title', type: 'string', required: true }] }, responses: [{ status: 201 }] },
  ] }))
  assert.match(api.path, /openapi\.yaml$/)
  const yamlText = await fs.readFile(path.join(projectDir, '知识库', api.path), 'utf8')
  const { parse: parseYaml } = require('yaml')
  const doc = parseYaml(yamlText)
  assert.equal(doc.openapi, '3.0.3')
  assert.equal(doc.info.title, '书店 API')
  assert.equal(doc.servers[0].url, 'https://api.example.com')
  assert.equal(Object.keys(doc.paths['/books']).sort().join(','), 'get,post')
  const design = apiDesignFromOpenApi(doc)
  assert.equal(design.endpoints.length, 2)
  assert.equal(design.endpoints.find((e) => e.method === 'POST').body.fields[0].name, 'title')

  /* ── 7. sync_api_design(openapi 全文) → JSON 原样落盘 ── */
  const full = JSON.stringify({ openapi: '3.0.0', info: { title: 'Raw', version: '2' }, paths: { '/x': { get: { responses: { 200: { description: 'ok' } } } } } })
  const raw = payload(await call('sync_api_design', { project: project.id, name: 'raw', openapi: full }))
  assert.match(raw.path, /raw\.openapi\.json$/)
  assert.equal(JSON.parse(await fs.readFile(path.join(projectDir, '知识库', raw.path), 'utf8')).info.title, 'Raw')

  /* ── 8. 写锁：.dbml 受权限锁约束 ── */
  await permissions.set(project.id, '数据库设计/schema.dbml', 'file', { denyWrite: true })
  const locked = await call('sync_database_design', { project: project.id, tables: [{ name: 'x', columns: [{ name: 'id', type: 'TEXT', primaryKey: true }] }] })
  assert.equal(locked.isError, true, '写锁必须拒绝同步')
  await permissions.set(project.id, '数据库设计/schema.dbml', 'file', { denyWrite: false })

  /* ── 8b. 多库：同名表在不同 schema 不冲突；按 schema 推送时合并进已有文件 ── */
  const multi = parse(`Project shop {\n database_type: 'SQLite'\n}\nTable main.orders {\n id int [pk]\n customer_id int [not null]\n}\nTable main.customers {\n id int [pk]\n}\nRef: main.customers.id < main.orders.customer_id\nTable cache.orders {\n key text [pk]\n payload text\n}`)
  assert.equal(multi.schemas.map((x) => x.name).join(','), 'main,cache', '库按出现顺序')
  assert.equal(multi.tables.filter((t) => t.name === 'orders').length, 2, '不同库允许同名表')
  assert.deepEqual([multi.refs[0].from.schema, multi.refs[0].from.table, multi.refs[0].to.table], ['main', 'customers', 'orders'])
  const multiDbml = serializeDbml(multi)
  assert.match(multiDbml, /Table main\.orders/, '多库输出带前缀')
  assert.match(multiDbml, /Ref: main\.customers\.id < main\.orders\.customer_id/, 'Ref 带库名')
  assert.deepEqual(parse(multiDbml).schemas.map((x) => x.name), ['main', 'cache'], '序列化后可回读')
  const mermaidMulti = dbmlToMermaid(multi, { compact: true })
  assert.match(mermaidMulti, /main_customers \|\|--o\{ main_orders/, 'ER 节点 id 带库前缀')
  assert.ok(!/main_customers.*--.*cache_orders/.test(mermaidMulti), 'cache.orders 孤立')
  const onlyCache = dbmlToMermaid(multi, { compact: true, schema: 'cache' })
  assert.match(onlyCache, /^erDiagram\n  orders \{/m, '单库视图下节点只用表名、不带库前缀')
  assert.ok(!/main_/.test(onlyCache), '库筛选后不含 main 的表')
  assert.ok(!/cache_orders/.test(onlyCache), '单库视图不重复输出库前缀')
  const onlyMain = dbmlToMermaid(multi, { compact: true, schema: 'main' })
  assert.match(onlyMain, /customers \|\|--o\{ orders/, '单库视图内保留本库关系')

  // 按 schema 推送到已有 schema.dbml：合并而不是覆盖
  const merged = payload(await call('sync_database_design', { project: project.id, tables: [
    { schema: 'analytics', name: 'daily_stats', columns: [{ name: 'day', type: 'TEXT', primaryKey: true }, { name: 'seconds', type: 'INTEGER', notNull: true, default: 0 }] },
  ] }))
  assert.equal(merged.path, '数据库设计/schema.dbml', '按库推送沿用已有文件')
  const mergedDoc = parse(await fs.readFile(path.join(projectDir, '知识库', merged.path), 'utf8'))
  assert.ok(mergedDoc.tables.some((t) => t.schema === 'analytics' && t.name === 'daily_stats'), '新库已并入')
  assert.ok(mergedDoc.tables.some((t) => t.schema === 'public' && t.name === 'books'), '原库的表没丢')
  assert.deepEqual(mergedDoc.schemas.map((x) => x.name), ['public', 'analytics'])

  /* ── 9. SQLite 内省 → DBML（用刚建的 fishbone.sqlite） ── */
  const schema = introspectSqliteFile(path.join(root, 'fishbone.sqlite'))
  schema.name = 'fishbone'
  const fromSqlite = parse(serializeDbml(schema))
  assert.ok(fromSqlite.tables.length >= 5, '主库至少有 5 张表')
  assert.equal(fromSqlite.dialect, 'SQLite')
  const req = fromSqlite.tables.find((t) => t.name === 'db_requirements')
  assert.equal(req.columns.find((c) => c.primaryKey)?.name, 'id')

  /* ── 9b. tag 层级解析为分类树 ── */
  const { buildApiTagTree, apiTagPaths, apiTagCount } = require('../dist/shared/api-design.js')
  const tree = buildApiTagTree([
    { id: 'A', method: 'GET', path: '/a', tags: ['App/用户中心/我的资产'] },
    { id: 'B', method: 'POST', path: '/b', tags: ['App/用户中心/我的资产'] },
    { id: 'C', method: 'POST', path: '/c', tags: ['App/登录注册'] },
    { id: 'D', method: 'GET', path: '/d' },
    { id: 'E', method: 'GET', path: '/e', tags: ['App/登录注册'] },
  ])
  assert.deepEqual(tree.children.map((node) => node.name), ['App', '默认'], '顶层按出现顺序，无 tag 归「默认」')
  const app = tree.children[0]
  assert.equal(apiTagCount(app), 4, 'App 下共 4 个接口')
  assert.deepEqual(app.children.map((node) => node.name), ['用户中心', '登录注册'])
  const center = app.children[0]
  assert.deepEqual(center.children.map((node) => node.name), ['我的资产'])
  assert.deepEqual(center.children[0].endpoints.map((item) => item.id), ['A', 'B'], '同一路径的接口归到同一节点且保持顺序')
  assert.deepEqual(apiTagPaths(tree), ['App', 'App/用户中心', 'App/用户中心/我的资产', 'App/登录注册', '默认'], '折叠 key 用完整路径')
  assert.equal(tree.children[1].endpoints.length, 1, '无 tag 的接口挂在「默认」')

  /* ── 10. endpointsToOpenApi 无 responses 时补 200 ── */
  const minimal = endpointsToOpenApi({ endpoints: [{ id: 'GET /p', method: 'GET', path: '/p' }] }, { projectName: 'X' })
  assert.equal(minimal.paths['/p'].get.responses['200'].description, '成功')

  console.log(`设计文件验证通过：${normalized.tables.length} 表闭环、MCP 同步幂等、多库合并、DBML 标识符规则、接口分类树、OpenAPI 2 种落盘、写锁生效、SQLite 内省 ${fromSqlite.tables.length} 表`)
  await client.close()
  await fs.rm(root, { recursive: true, force: true })
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
