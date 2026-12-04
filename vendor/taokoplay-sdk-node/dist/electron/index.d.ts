import { TaokoPlayClient, type TaokoPlayClientOptions } from "../client.js";
import { type IntegrityReport } from "../integrity.js";
/**
 * Electron 适配：把 Electron 主进程的 `app` 对象转换成 SDK 需要的选项，
 * 并在启动时执行一次完整性自检。
 *
 * 只能在 **Electron 主进程** 使用；渲染进程应通过 preload 暴露的 IPC 调用主进程，
 * 不要把 SDK 直接加载进渲染进程（密钥与设备身份会暴露给页面上下文）。
 */
/** Electron `app` 对象的最小接口；避免直接 import electron 类型。 */
export type ElectronAppLike = {
    getPath(name: string): string;
    getName(): string;
    getVersion(): string;
    isPackaged?: boolean;
    getAppPath?: () => string;
};
/** 从 Electron `app` 创建 SDK 客户端；`productName` 缺省用 `app.getName()`。 */
export declare function createClient(app: ElectronAppLike, appKey: string, options?: Omit<TaokoPlayClientOptions, "appKey" | "storageDirectory" | "appVersion" | "loginPersistence">): TaokoPlayClient;
/**
 * 启动时的完整性自检。
 *
 * 只在打包后（`app.isPackaged === true`）执行；开发模式直接返回 ok，避免拖慢热重载。
 * 结果只是信号，不阻断业务；宿主可把它写进本地诊断或随登录事件一起上报。
 * @param app Electron `app` 对象。
 * @param sdkDirectory SDK 文件所在目录；为空时跳过自哈希校验。
 * @returns 完整性报告；开发模式返回全 ok。
 */
export declare function startupIntegrityCheck(app: ElectronAppLike, sdkDirectory?: string): IntegrityReport;
/** 当前 SDK 版本。 */
export declare const version = "0.2.0";
export { TaokoPlayClient } from "../client.js";
export type { TaokoPlayClientOptions } from "../client.js";
export type { IntegrityReport, IntegrityFlag } from "../integrity.js";
export { runIntegrityCheck, loadIntegrityManifest, verifySelfIntegrity, detectDebugger, detectAbnormalFlags, detectAsarIntegrityEnforced } from "../integrity.js";
