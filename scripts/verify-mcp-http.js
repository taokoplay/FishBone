'use strict'

/* 本地 HTTP 端点端到端断言：node scripts/verify-mcp-http.js（需先 build） */
const assert = require('node:assert/strict')
const { CORE_TOOL_NAMES } = require('../dist/main/mcp/mcp-tools.js')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { Client } = require('@modelcontextprotocol/sdk/client/index.js')
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js')
const electron = require('electron')

const appPath = path.resolve(__dirname, '..')
const token = 'fbk_verify-primary-token-0000000000'
const secondToken = 'fbk_verify-secondary-token-1111111111'
const coreToken = 'fbk_verify-core-token-2222222222'
const port = 47300 + (process.pid % 200)
const timeout = 20_000

function waitForEndpoint(child) {
  return new Promise((resolve, reject) => {
    let stderr = ''
    const timer = setTimeout(() => reject(new Error(`端点未在 ${timeout}ms 内启动：\n${stderr.slice(-2000)}`)), timeout)
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => {
      stderr += chunk
      const matched = /\[mcp\] HTTP 端点已启动 (\S+)/.exec(stderr)
      if (matched) {
        clearTimeout(timer)
        resolve({ url: matched[1], stderr: () => stderr })
      }
    })
    child.on('exit', (code) => {
      clearTimeout(timer)
      reject(new Error(`进程提前退出（${code}）：\n${stderr.slice(-2000)}`))
    })
  })
}

async function main() {
  await fs.access(path.join(appPath, 'dist/main/main.js'))
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-mcp-http-'))
  await fs.writeFile(path.join(profile, 'mcp.json'), JSON.stringify({
    enabled: true,
    allowWrite: false,
    http: {
      enabled: true,
      port,
      keys: [
        // 没有 profile 的是旧配置：必须按 full 处理，升级不能悄悄收走已接入的工具
        { id: 'k_primary', name: '主客户端', token, createdAt: '2026-12-02T00:00:00.000Z', lastUsedAt: null },
        { id: 'k_second', name: '第二客户端', token: secondToken, createdAt: '2026-12-02T00:00:00.000Z', lastUsedAt: null },
        { id: 'k_core', name: '核心档客户端', token: coreToken, profile: 'core', createdAt: '2026-12-02T00:00:00.000Z', lastUsedAt: null },
      ],
    },
  }), { mode: 0o600 })

  const env = { ...process.env, FISHBONE_USER_DATA: profile }
  delete env.ELECTRON_RUN_AS_NODE
  const child = spawn(electron, [appPath, `--user-data-dir=${profile}`, '--mcp-http'], { env, cwd: appPath, stdio: ['ignore', 'pipe', 'pipe'] })
  let client
  try {
    const { url } = await waitForEndpoint(child)
    assert.equal(url, `http://127.0.0.1:${port}/mcp`)

    // 未带令牌 / 令牌错误都必须 401，且不泄露任何项目数据
    const anonymous = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    assert.equal(anonymous.status, 401)
    const wrongToken = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer nope' }, body: '{}' })
    assert.equal(wrongToken.status, 401)
    // 无状态模式只接受 POST
    const wrongMethod = await fetch(url, { headers: { authorization: `Bearer ${token}` } })
    assert.equal(wrongMethod.status, 405)
    // 非本机 Origin 一律拒绝（挡 DNS 重绑定与浏览器跨站调用）
    const forgedOrigin = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: 'http://evil.example' },
      body: '{}',
    })
    assert.equal(forgedOrigin.status, 403)
    // 超大请求体直接 413，不进内存
    const oversized = await fetch(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ padding: 'x'.repeat(2 * 1024 * 1024 + 64) }),
    })
    assert.equal(oversized.status, 413)

    const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}` } } })
    client = new Client({ name: 'fishbone-http-verification', version: '1.0.0' })
    await client.connect(transport, { timeout })

    // 第二条凭证同样能通过鉴权：多客户端共用端点、各自可追溯
    const second = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${secondToken}` } } })
    const secondClient = new Client({ name: 'fishbone-http-verification-2', version: '1.0.0' })
    await secondClient.connect(second, { timeout })
    const secondTools = await secondClient.listTools({}, { timeout })
    await secondClient.close()

    const { tools } = await client.listTools({}, { timeout })
    const listedNames = tools.map((tool) => tool.name).sort()
    assert.deepEqual(secondTools.tools.map((tool) => tool.name).sort(), listedNames, '第二条凭证应看到同一套工具')
    assert.equal(listedNames.length, 49, '端点应暴露全部 49 个工具')
    for (const name of ['search_knowledge', 'knowledge_index_status', 'outline_document', 'get_skill_manifest']) assert.ok(listedNames.includes(name))
    assert.ok(tools.every((tool) => tool.description?.trim()), '每个工具都要有描述')

    // 核心档：tools/list 只给高频工具，档位外调用要返回明确出口而不是「未知工具」
    const coreTransport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${coreToken}` } } })
    const coreClient = new Client({ name: 'fishbone-http-verification-core', version: '1.0.0' })
    await coreClient.connect(coreTransport, { timeout })
    const coreTools = (await coreClient.listTools({}, { timeout })).tools.map((tool) => tool.name).sort()
    assert.deepEqual(coreTools, [...CORE_TOOL_NAMES].sort(), '核心档只暴露 CORE_TOOL_NAMES')
    const blocked = await coreClient.callTool({ name: 'create_document', arguments: {} }, undefined, { timeout })
    assert.equal(blocked.isError, true, '档位外工具应被拒绝')
    assert.match(blocked.content[0].text, /不在当前凭证的「核心」档/, '拒绝理由要说清怎么切档')
    const coreGuide = await coreClient.callTool({ name: 'get_task_field_guide', arguments: {} }, undefined, { timeout })
    assert.notEqual(coreGuide.isError, true, '核心档内工具照常可用')
    await coreClient.close()

    // Sequential requests should release their slots and never exhaust the 32-request limit.
    for (let i = 0; i < 40; i++) {
      const projects = await client.callTool({ name: 'list_projects', arguments: {} }, undefined, { timeout })
      assert.notEqual(projects.isError, true)
      assert.deepEqual(projects.structuredContent ?? JSON.parse(projects.content[0].text), [])
    }

    const guide = await client.callTool({ name: 'get_document_guide', arguments: { type: 'api' } }, undefined, { timeout })
    const text = guide.content.filter((item) => item.type === 'text').map((item) => item.text).join('\n')
    assert.match(text, /接口详情/)

    await client.close()
    client = undefined
    console.log(`MCP HTTP verified: bearer auth, 405 for non-POST, ${tools.length} tools（核心档 ${CORE_TOOL_NAMES.length} 个）, stateless requests over ${url}`)
  } finally {
    if (client) await client.close().catch(() => undefined)
    child.kill('SIGTERM')
    await new Promise((resolve) => child.once('exit', resolve))
    assert.equal(path.dirname(profile), path.resolve(os.tmpdir()))
    assert.ok(path.basename(profile).startsWith('fishbone-mcp-http-'))
    await fs.rm(profile, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
