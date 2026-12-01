import { TaokoPlayClient, SDK_VERSION } from "../client.js";
import { runIntegrityCheck } from "../integrity.js";
/** 从 Electron `app` 创建 SDK 客户端；`productName` 缺省用 `app.getName()`。 */
export function createClient(app, appKey, options = {}) {
    return new TaokoPlayClient({
        ...options,
        appKey,
        storageDirectory: app.getPath("userData"),
        productName: options.productName ?? app.getName(),
        appVersion: { version: app.getVersion() }
    });
}
/**
 * 启动时的完整性自检。
 *
 * 只在打包后（`app.isPackaged === true`）执行；开发模式直接返回 ok，避免拖慢热重载。
 * 结果只是信号，不阻断业务；宿主可把它写进本地诊断或随登录事件一起上报。
 * @param app Electron `app` 对象。
 * @param sdkDirectory SDK 文件所在目录；为空时跳过自哈希校验。
 * @returns 完整性报告；开发模式返回全 ok。
 */
export function startupIntegrityCheck(app, sdkDirectory) {
    if (app.isPackaged === false) {
        return { selfIntact: true, debuggerDetected: false, abnormalFlags: false, asarIntegrityEnforced: true, ok: true, reasons: [] };
    }
    return runIntegrityCheck(sdkDirectory);
}
/** 当前 SDK 版本。 */
export const version = SDK_VERSION;
export { TaokoPlayClient } from "../client.js";
export { runIntegrityCheck, loadIntegrityManifest, verifySelfIntegrity, detectDebugger, detectAbnormalFlags, detectAsarIntegrityEnforced } from "../integrity.js";
