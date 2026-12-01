import path from 'node:path'
import { ProjectDatabase } from '../db/project-database'
import { VaultService } from '../vault/vault-service'
import { VaultPermissionService } from '../vault/vault-permissions'
import { defaultUserDataDir } from '../platform-paths'
import { setMcpRuntime, startMcpStdioServer } from './mcp-server'

/**
 * Windows 专用 MCP 入口：GUI 进程拿不到 stdin，客户端必须以
 * ELECTRON_RUN_AS_NODE=1 的方式把本文件当作 Node 脚本拉起。
 * 这里不能引用 electron 模块（打包后的 asar 里没有它），stdout 只留给 MCP 帧。
 */
console.log = console.error.bind(console)

const userDataDir = process.env.FISHBONE_USER_DATA || defaultUserDataDir()
const version = (() => {
  try {
    const metadata = require(path.join(__dirname, '../../../package.json')) as { version?: unknown }
    return typeof metadata.version === 'string' ? metadata.version : '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

setMcpRuntime({ version, userDataDir, exit: (code) => process.exit(code) })

process.on('uncaughtException', (error) => {
  process.stderr.write(`[mcp] ${(error as Error)?.stack ?? error}\n`)
  process.exit(1)
})

const database = new ProjectDatabase(path.join(userDataDir, 'fishbone.sqlite'))
const vault = new VaultService(database)
const permissions = new VaultPermissionService(database)

startMcpStdioServer(database, vault, permissions).catch((error: unknown) => {
  process.stderr.write(`[mcp] 启动失败：${(error as Error)?.message ?? error}\n`)
  process.exit(1)
})
