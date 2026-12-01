import { createHash, randomBytes } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { TaokoPlayError } from "./errors.js";
/** ESM 下加载 Node 内置模块 / Electron 的同步 require；仅在非浏览器 Node 环境有效。 */
const nodeRequire = createRequire(import.meta.url);
/** 构建时生成的清单文件名；由 `scripts/write-integrity-manifest.mjs` 写入 dist。 */
export const INTEGRITY_MANIFEST_FILE = "integrity-manifest.json";
/**
 * 读取构建清单；不存在时返回 null（开发模式）。
 * @param manifestPath 清单文件绝对路径。
 * @returns 解析后的清单或 null。
 */
export function loadIntegrityManifest(manifestPath) {
    try {
        if (!existsSync(manifestPath))
            return null;
        const parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
        if (!parsed || typeof parsed !== "object")
            return null;
        const manifest = parsed;
        if (manifest.version !== 1 || !manifest.files || typeof manifest.files !== "object")
            return null;
        return manifest;
    }
    catch {
        return null;
    }
}
/**
 * 校验指定目录下的文件哈希是否与清单一致。
 * @param directory SDK 文件所在目录（通常是 `dist/`）。
 * @param manifest 构建清单。
 * @returns 全部一致返回 true。
 */
export function verifySelfIntegrity(directory, manifest) {
    for (const [relative, expected] of Object.entries(manifest.files)) {
        const path = `${directory}/${relative}`;
        try {
            if (!existsSync(path))
                return false;
            const actual = createHash("sha256").update(readFileSync(path)).digest("hex");
            if (actual !== expected)
                return false;
        }
        catch {
            return false;
        }
    }
    return true;
}
/**
 * 检测调试器。
 *
 * 原理：Inspector 协议下 `debugger` 语句会暂停；`--inspect` 启动时 `process.execArgv` 带标志。
 * 这些都是**信号**而不是证明：高级攻击者可以绕过。不要据此阻断业务。
 * @returns 检测到调试器返回 true。
 */
export function detectDebugger() {
    // 启动参数里的 inspect 标志。
    const args = process.execArgv ?? [];
    if (args.some((arg) => arg.startsWith("--inspect") || arg.startsWith("--debug")))
        return true;
    // 环境变量里的 inspect 配置。
    const inspectEnv = process.env["NODE_OPTIONS"] ?? "";
    if (/--inspect|--debug/.test(inspectEnv))
        return true;
    // ` inspector ` 模块已被加载且活跃（例如 `node --inspect` 后 attach）。
    try {
        // 延迟 require，避免非 Electron 环境顶层加载失败。
        const inspector = nodeRequire("node:inspector");
        if (typeof inspector.url === "function" && inspector.url())
            return true;
    }
    catch {
        // 无法加载 inspector 模块视为未检测到。
    }
    return false;
}
/**
 * 检测异常启动标志：`ELECTRON_RUN_AS_NODE` 在正常打包应用里不应为真；
 * `--remote-debugging-port` 不应出现在 `process.argv`。
 * @returns 异常返回 true。
 */
export function detectAbnormalFlags() {
    if (process.env["ELECTRON_RUN_AS_NODE"] === "1")
        return true;
    const argv = process.argv ?? [];
    if (argv.some((arg) => arg.startsWith("--remote-debugging-port") || arg.startsWith("--inspect-brk")))
        return true;
    return false;
}
/**
 * 在 Electron 主进程内检测 ASAR 完整性 fuse 是否生效。
 * 非Electron 环境返回 false。
 * @returns fuse 生效返回 true。
 */
export function detectAsarIntegrityEnforced() {
    try {
        const electron = nodeRequire("electron");
        // Electron 没有公开 API 读取 fuse 状态；这里用「应用是否从 asar 内运行」近似判断：
        // `app.getAppPath()` 在打包后指向 `.../app.asar`，开发模式指向源码目录。
        // 真正的 fuse 翻转由构建脚本（electron-builder / @electron/fuses）负责。
        const appPath = electron.app?.getAppPath?.();
        return typeof appPath === "string" && appPath.endsWith(".asar");
    }
    catch {
        return false;
    }
}
/**
 * 执行一次完整自检并返回报告。
 * @param sdkDirectory SDK 文件所在目录；为空时跳过自哈希校验。
 * @returns 完整性报告。
 */
export function runIntegrityCheck(sdkDirectory) {
    const reasons = [];
    let selfIntact = true;
    if (sdkDirectory) {
        const manifest = loadIntegrityManifest(`${sdkDirectory}/${INTEGRITY_MANIFEST_FILE}`);
        if (manifest && !verifySelfIntegrity(sdkDirectory, manifest)) {
            selfIntact = false;
            reasons.push("self_modified");
        }
    }
    const debuggerDetected = detectDebugger();
    if (debuggerDetected)
        reasons.push("debugger_attached");
    const abnormalFlags = detectAbnormalFlags();
    if (abnormalFlags)
        reasons.push("abnormal_launch_flags");
    const asarIntegrityEnforced = detectAsarIntegrityEnforced();
    if (!asarIntegrityEnforced)
        reasons.push("asar_not_enforced");
    return {
        selfIntact,
        debuggerDetected,
        abnormalFlags,
        asarIntegrityEnforced,
        ok: reasons.length === 0,
        reasons
    };
}
/**
 * 生成一次性反重放 nonce（base64url，22 字符）。
 * 宿主可在自定义握手或诊断上报里使用。
 */
export function generateIntegrityNonce() {
    return randomBytes(16).toString("base64url");
}
/**
 * 把完整性报告变成可上报的固定分类数组；不含路径、哈希或环境值。
 * @param report 完整性报告。
 * @returns 原因数组。
 */
export function integrityFlagsForReport(report) {
    return [...report.reasons];
}
/** 供宿主在非法状态下抛出的统一错误。 */
export function integrityError(report) {
    return new TaokoPlayError("unsupported", `完整性检查未通过：${report.reasons.join(",")}`);
}
