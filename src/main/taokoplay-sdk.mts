// .mts keeps the SDK import native when the rest of the main process is built as CommonJS.
import { INTEGRITY_MANIFEST_FILE, TaokoPlayClient, loadIntegrityManifest, runIntegrityCheck } from '@taokoplay/sdk-node'
import path from 'node:path'

export function createFishBoneClient(userData: string, version: string, appPath: string, packaged: boolean) {
  if (packaged) {
    const dist = path.join(appPath, 'node_modules', '@taokoplay', 'sdk-node', 'dist')
    const manifest = loadIntegrityManifest(path.join(dist, INTEGRITY_MANIFEST_FILE))
    if (!manifest || !Object.keys(manifest.files).length) console.warn('[taokoplay] 无可用的 SDK 完整性清单')
    const report = runIntegrityCheck(dist)
    if (!report.ok) console.warn('[taokoplay] 完整性检查', report.reasons)
  }
  return new TaokoPlayClient({
    appKey: 'tp_client_ab9e51560c864a0183246720c156fc0c',
    // 附带设备信息（平台、系统版本、App 版本、架构、机型），后台「客户端统计」按此统计机型与版本分布。
    // 不含主机名、序列号或 IP；服务端只按 Client ID 绑定产品保存这些自报字段。
    productName: 'FishBone', storageDirectory: userData, appVersion: { version },
  })
}
