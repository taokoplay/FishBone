import os from 'node:os'
import path from 'node:path'

/**
 * 与 Electron app.getPath 等价的最小平台路径实现。
 * MCP 的 Node 模式入口（ELECTRON_RUN_AS_NODE）没有 electron 模块，不能依赖 app；
 * 这些函数只用于能确定语义的目录，避免把 Electron 依赖带进入口链。
 */
export function homeDir(): string {
  return os.homedir()
}

/** 等价 app.getPath('appData') */
export function appDataDir(): string {
  if (process.platform === 'win32') {
    return process.env.APPDATA || path.join(homeDir(), 'AppData', 'Roaming')
  }
  if (process.platform === 'darwin') {
    return path.join(homeDir(), 'Library', 'Application Support')
  }
  return process.env.XDG_CONFIG_HOME || path.join(homeDir(), '.config')
}

/** 等价 app.getPath('temp') */
export function tempDir(): string {
  return os.tmpdir()
}

/** 默认 userData：Windows/macOS 是 appData/FishBone，Linux 是 ~/.config/FishBone */
export function defaultUserDataDir(): string {
  return path.join(appDataDir(), 'FishBone')
}
