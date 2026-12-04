'use strict'

/* 本地 HTTP 端点端到端断言：node scripts/verify-mcp-http.js（需先 build） */
const assert = require('node:assert/strict')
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
        { id: 'k_primary', name: '主客户端', token, createdAt: '2026-12-02T00:00:00.000Z', lastUsedAt: null },
        { id: 'k_second', name: '第二客户端', token: secondToken, createdAt: '2026-12-02T00:00:00.000Z', lastUsedAt: null },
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
    assert.equal(secondTools.tools.length, 44, '第二条凭证应看到同一套工具')
    await secondClient.close()

    const { tools } = await client.listTools({}, { timeout })
    assert.equal(tools.length, 44, '应暴露全部 44 个工具')
    assert.ok(tools.every((tool) => tool.description?.trim()), '每个工具都要有描述')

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
    console.log(`MCP HTTP verified: bearer auth, 405 for non-POST, ${tools.length} tools, stateless requests over ${url}`)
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
