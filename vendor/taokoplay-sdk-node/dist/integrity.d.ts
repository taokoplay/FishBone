import { TaokoPlayError } from "./errors.js";
/**
 * 桌面端完整性守卫（Electron）。
 *
 * **诚实边界**：没有任何客户端手段能「防止」破解 —— 攻击者拥有机器的完全控制权，
 * 任何本地校验最终都可以被 patch 掉。这里的目标是把攻击成本从「改一行 JS」
 * 提高到「必须逆向并持续维护 patch」，并且让服务端能观察到异常。
 *
 * 三层防线：
 * 1. **ASAR 完整性**（Electron fuses `EnableEmbeddedAsarIntegrityValidation`）：
 *    构建时把 ASAR 哈希写进可执行文件，运行时 Electron 校验；配合 `OnlyLoadAppFromAsar`
 *    禁止从外部目录加载代码。这是 Electron 官方机制，由宿主构建脚本配置，不是 SDK 运行时做的事。
 * 2. **运行时自检**（本模块）：启动时校验 SDK 自身文件哈希与构建时写入的清单；
 *    检测调试器/检查器附加；检测常见篡改（`--inspect`、`ELECTRON_RUN_AS_NODE` 异常值）。
 *    结果只作为「信号」交给宿主决定，不阻断业务。
 * 3. **服务端验签**（协议层）：握手验签保证中间人换不掉公钥；Client ID 可随时停用。
 */
/** 完整性检查结果。 */
export type IntegrityReport = {
    /** SDK 自身文件哈希是否与构建清单一致。 */
    selfIntact: boolean;
    /** 是否检测到调试器附加。 */
    debuggerDetected: boolean;
    /** 是否检测到异常的 Node/Electron 启动标志。 */
    abnormalFlags: boolean;
    /** ASAR 完整性 fuse 是否生效（只在 Electron 主进程内可检测）。 */
    asarIntegrityEnforced: boolean;
    /** 汇总：任一项异常即为 false。 */
    ok: boolean;
    /** 固定分类原因，不含路径或敏感值。 */
    reasons: IntegrityFlag[];
};
export type IntegrityFlag = "self_modified" | "debugger_attached" | "abnormal_launch_flags" | "asar_not_enforced";
/** 构建时生成的清单文件名；由 `scripts/write-integrity-manifest.mjs` 写入 dist。 */
export declare const INTEGRITY_MANIFEST_FILE = "integrity-manifest.json";
type IntegrityManifest = {
    version: 1;
    /** 相对路径 → sha256 hex。 */
    files: Record<string, string>;
};
/**
 * 读取构建清单；不存在时返回 null（开发模式）。
 * @param manifestPath 清单文件绝对路径。
 * @returns 解析后的清单或 null。
 */
export declare function loadIntegrityManifest(manifestPath: string): IntegrityManifest | null;
/**
 * 校验指定目录下的文件哈希是否与清单一致。
 * @param directory SDK 文件所在目录（通常是 `dist/`）。
 * @param manifest 构建清单。
 * @returns 全部一致返回 true。
 */
export declare function verifySelfIntegrity(directory: string, manifest: IntegrityManifest): boolean;
/**
 * 检测调试器。
 *
 * 原理：Inspector 协议下 `debugger` 语句会暂停；`--inspect` 启动时 `process.execArgv` 带标志。
 * 这些都是**信号**而不是证明：高级攻击者可以绕过。不要据此阻断业务。
 * @returns 检测到调试器返回 true。
 */
export declare function detectDebugger(): boolean;
/**
 * 检测异常启动标志：`ELECTRON_RUN_AS_NODE` 在正常打包应用里不应为真；
 * `--remote-debugging-port` 不应出现在 `process.argv`。
 * @returns 异常返回 true。
 */
export declare function detectAbnormalFlags(): boolean;
/**
 * 在 Electron 主进程内检测 ASAR 完整性 fuse 是否生效。
 * 非Electron 环境返回 false。
 * @returns fuse 生效返回 true。
 */
export declare function detectAsarIntegrityEnforced(): boolean;
/**
 * 执行一次完整自检并返回报告。
 * @param sdkDirectory SDK 文件所在目录；为空时跳过自哈希校验。
 * @returns 完整性报告。
 */
export declare function runIntegrityCheck(sdkDirectory?: string): IntegrityReport;
/**
 * 生成一次性反重放 nonce（base64url，22 字符）。
 * 宿主可在自定义握手或诊断上报里使用。
 */
export declare function generateIntegrityNonce(): string;
/**
 * 把完整性报告变成可上报的固定分类数组；不含路径、哈希或环境值。
 * @param report 完整性报告。
 * @returns 原因数组。
 */
export declare function integrityFlagsForReport(report: IntegrityReport): IntegrityFlag[];
/** 供宿主在非法状态下抛出的统一错误。 */
export declare function integrityError(report: IntegrityReport): TaokoPlayError;
export {};
