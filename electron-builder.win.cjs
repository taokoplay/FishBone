const { build } = require('./package.json')

/**
 * Windows 包专用配置。
 * Windows 的 Electron 是 GUI 进程，拿不到 MCP 客户端通过管道传入的 stdin（Electron #4218 / #5776），
 * 所以客户端要用 ELECTRON_RUN_AS_NODE=1 + mcp-entry.js 的方式拉起 MCP。
 * 这需要 runAsNode fuse 打开；mac / linux / MAS 保持关闭。
 */
module.exports = {
  ...build,
  electronFuses: {
    ...build.electronFuses,
    runAsNode: true,
  },
}
