/* Run after building: node scripts/verify-mcp-stdio.js */
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js')
const electron = require('electron')

const appPath = path.resolve(__dirname, '..')
const timeout = 12_000
const requestOptions = { timeout }

function connect(profile) {
  // Windows 上 ELECTRON_RUN_AS_NODE 只要存在就算设置，必须删除而不是置空
  const env = { ...process.env, FISHBONE_USER_DATA: profile }
  delete env.ELECTRON_RUN_AS_NODE
  const transport = new StdioClientTransport({
    command: electron,
    args: [appPath, `--user-data-dir=${profile}`, '--mcp-stdio'],
    env,
    cwd: appPath,
    stderr: 'pipe',
  })
  const client = new Client({ name: 'fishbone-stdio-verification', version: '1.0.0' })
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

async function expectToolFailure(client, name, args, message) {
  const result = await client.callTool({ name, arguments: args }, undefined, requestOptions)
  assert.equal(result.isError, true, `${name} should fail`)
  assert.match(resultText(result), message, `${name} returned a different error`)
}

async function verifyToolList(client) {
  assert.equal(client.getServerVersion()?.name, 'fishbone')
  assert.ok(client.getServerCapabilities()?.tools)
  const { tools } = await client.listTools({}, requestOptions)
  const listed = new Map(tools.map((tool) => [tool.name, tool]))
  assert.equal(listed.size, tools.length, 'tool names must be unique')
  const required = {
    list_projects: [],
    create_project: ['name'],
    get_organization_rules: [],
    create_folder: ['path'],
    delete_document: ['path'],
    list_tasks: [],
    get_task: ['id'],
    create_task: ['kind', 'title'],
    update_task: ['id'],
    list_inspirations: [],
    get_inspiration: ['id'],
    create_inspiration: ['content'],
    list_versions: [],
    create_version: ['version'],
    add_version_build: ['versionId', 'kind'],
    list_version_scope: ['versionId'],
    generate_version_changelog: ['versionId'],
  }
  const writes = new Set(['create_project', 'create_task', 'update_task', 'create_inspiration', 'create_version', 'add_version_build', 'create_folder', 'delete_document'])
  for (const [name, requiredFields] of Object.entries(required)) {
    const tool = listed.get(name)
    assert.ok(tool, `${name} must be advertised`)
    assert.ok(tool.description?.trim(), `${name} must describe its purpose`)
    assert.equal(tool.inputSchema.type, 'object')
    assert.equal(tool.annotations?.readOnlyHint, !writes.has(name), `${name} advertises its write permission`)
    for (const field of requiredFields) {
      assert.ok(tool.inputSchema.required?.includes(field), `${name} must require ${field}`)
    }
  }
  return tools.length
}

async function main() {
  await fs.access(path.join(appPath, 'dist/main/main.js'))
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-mcp-stdio-'))
  const configPath = path.join(profile, 'mcp.json')
  const dbPath = path.join(profile, 'fishbone.sqlite')
  const sessions = []
  const setConfig = async (enabled, allowWrite) => {
    const stagedConfig = `${configPath}.next`
    await fs.writeFile(stagedConfig, JSON.stringify({ enabled, allowWrite }), { mode: 0o600 })
    await fs.rename(stagedConfig, configPath)
  }
  const launch = () => {
    const session = connect(profile)
    sessions.push(session)
    return session
  }

  try {
    await setConfig(false, true)
    const disabled = launch()
    await assert.rejects(disabled.ready, /connection closed/i)
    assert.match(disabled.diagnostics.stderr, /MCP 未在 FishBone 设置中启用/)
    await disabled.transport.close()

    await setConfig(true, false)
    const live = launch()
    await live.ready
    const { client } = live
    const toolCount = await verifyToolList(client)
    assert.deepEqual(await call(client, 'list_projects'), [])
    assert.ok((await call(client, 'get_organization_rules')).rulesText)
    const projectInput = { name: 'MCP stdio 验证项目', category: '验证分类', types: ['Web'] }
    await expectToolFailure(client, 'create_project', projectInput, /只读模式/)
    assert.deepEqual(await call(client, 'list_projects'), [])

    // Rewrite the live process's config to exercise permission checks on each call.
    await setConfig(true, true)

    // 目录与 handler 对齐：每个 advertised 工具都必须有实现（空参数应返回校验/业务错误，而不是“未知工具”）
    const catalog = await client.listTools({}, requestOptions)
    for (const tool of catalog.tools) {
      const result = await client.callTool({ name: tool.name, arguments: {} }, undefined, requestOptions)
      const body = resultText(result)
      assert.doesNotMatch(body, /未知工具|工具未实现/, `${tool.name} 缺少 handler`)
    }

    await expectToolFailure(client, 'create_project', { name: 42 }, /参数/)
    const project = await call(client, 'create_project', projectInput)
    assert.equal(project.created, true)
    assert.equal(project.name, projectInput.name)
    assert.equal(project.category, '验证分类')
    assert.deepEqual(project.types, ['Web'])
    assert.ok(project.id)
    const target = { project: project.id }
    /* list_projects 不再外泄本机绝对路径：Agent 只用项目 ID + 相对路径 */
    const listedProjects = await call(client, 'list_projects')
    const listedProject = listedProjects.find((item) => item.id === project.id)
    assert.ok(listedProject, 'newly created project must be listed')
    assert.ok(!('vaultRoot' in listedProject), 'list_projects must not expose vaultRoot')
    assert.ok(!('directory' in listedProject), 'list_projects must not expose directory')
    const emptyTasks = await call(client, 'list_tasks', target)
    assert.equal(emptyTasks.total, 0, 'MCP 新建项目不应自动写入示例任务')
    assert.equal((await call(client, 'list_versions', target)).versions.length, 0, 'MCP 新建项目不应自动写入示例版本')

    const inspiration = await call(client, 'create_inspiration', { ...target, content: '需要支持导出 #stdio' })
    assert.equal(inspiration.projectId, project.id)
    assert.ok(inspiration.tags.includes('stdio'))
    const inspirations = await call(client, 'list_inspirations', { ...target, tag: 'stdio', status: 'storage', limit: 1 })
    assert.deepEqual(inspirations.items.map((item) => item.id), [inspiration.id])

    const version = await call(client, 'create_version', { ...target, version: '8.1.2' })
    assert.equal(version.projectId, project.id)
    assert.equal(version.version, '8.1.2')
    const build = await call(client, 'add_version_build', { ...target, versionId: version.id, kind: 'internal' })
    assert.equal(build.versionId, version.id)
    const versions = await call(client, 'list_versions', target)
    assert.ok(versions.versions.find((item) => item.id === version.id)?.builds.some((item) => item.id === build.id))

    await expectToolFailure(client, 'create_task', {
      ...target, kind: 'requirement', title: '非法版本', version: '9.9.9',
    }, /没有版本/)
    await expectToolFailure(client, 'create_task', {
      ...target, kind: 'requirement', title: '非法灵感', inspirationIds: ['missing-id'],
    }, /不存在/)

    const requirement = await call(client, 'create_task', {
      ...target, kind: 'requirement', title: '支持导出 Markdown', priority: 'P1',
      buildId: build.id, inspirationIds: [inspiration.id],
    })
    assert.ok(requirement.id)
    const bug = await call(client, 'create_task', {
      ...target, kind: 'bug', title: '导出空文档时失败', severity: 'major', buildId: build.id,
    })
    assert.ok(bug.id)
    const updated = await call(client, 'update_task', { id: requirement.id, status: 'doing' })
    assert.equal(updated.status, 'doing')
    const { task } = await call(client, 'get_task', { id: requirement.id })
    assert.equal(task.buildId, build.id)
    assert.equal(task.versionId, version.id)
    assert.ok(task.inspirationIds.includes(inspiration.id))
    const tasks = await call(client, 'list_tasks', target)
    assert.ok(tasks.requirements.some((item) => item.id === requirement.id))
    assert.ok(tasks.bugs.some((item) => item.id === bug.id))
    const linkedInspiration = await call(client, 'get_inspiration', { id: inspiration.id })
    assert.equal(linkedInspiration.requirementId, requirement.id, 'linked inspiration must survive partial update')
    assert.equal(linkedInspiration.status, 'adopted')
    const scope = await call(client, 'list_version_scope', { ...target, versionId: version.id, buildId: build.id })
    assert.ok(scope.requirements.some((item) => item.id === requirement.id))
    assert.ok(scope.bugs.some((item) => item.id === bug.id))
    const draft = await call(client, 'generate_version_changelog', { ...target, versionId: version.id })
    assert.equal(draft.versionId, version.id)
    assert.deepEqual(draft.added, ['支持导出 Markdown'])
    assert.deepEqual(draft.fixed, ['导出空文档时失败'])
    assert.match(draft.notes, /支持导出 Markdown/)
    assert.match(draft.notes, /导出空文档时失败/)

    await setConfig(true, false)
    await expectToolFailure(client, 'update_task', { id: requirement.id, status: 'done' }, /只读模式/)
    assert.equal((await call(client, 'get_task', { id: requirement.id })).task.status, 'doing')
    await setConfig(false, true)
    await expectToolFailure(client, 'list_projects', {}, /MCP 服务已关闭/)
    await expectToolFailure(client, 'update_task', { id: requirement.id, status: 'done' }, /MCP 服务已关闭/)
    await setConfig(true, false)
    assert.ok((await call(client, 'list_projects')).some((item) => item.id === project.id))
    await live.transport.close()
    assert.deepEqual(live.protocolErrors, [], 'stdout must contain only valid MCP frames')

    assert.ok((await fs.stat(dbPath)).size > 0, 'the isolated SQLite file must exist')
    const reopened = launch()
    await reopened.ready
    assert.equal((await call(reopened.client, 'get_task', { id: requirement.id })).task.buildId, build.id)
    assert.equal((await call(reopened.client, 'list_tasks', target)).total, 2, '重启后不应自动补入示例任务')
    await reopened.transport.close()
    assert.deepEqual(reopened.protocolErrors, [], 'restarted server must also keep stdout clean')
    console.log(`MCP stdio verified using Electron (${toolCount} tools): startup and live permissions, project/task/inspiration/version calls, linked records, SQLite persistence.`)
  } catch (error) {
    for (const { diagnostics, protocolErrors } of sessions) {
      if (diagnostics.stderr.trim()) console.error(diagnostics.stderr.trim())
      if (protocolErrors.length) console.error('MCP client errors:', protocolErrors.join('\n'))
    }
    throw error
  } finally {
    await Promise.all(sessions.map(({ transport }) => transport.close()))
    // The only recursive deletion target is the absolute directory created by mkdtemp above.
    assert.equal(path.dirname(profile), path.resolve(os.tmpdir()))
    assert.ok(path.basename(profile).startsWith('fishbone-mcp-stdio-'))
    await fs.rm(profile, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
