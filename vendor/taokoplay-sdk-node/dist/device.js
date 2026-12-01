import { arch, release } from "node:os";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { TaokoPlayError } from "./errors.js";
/** 服务端允许的 `client_info` 字段白名单；未列出的字段一律不发。 */
export const CLIENT_INFO_FIELDS = [
    "platform", "os_version", "app_version", "build_number", "device_model", "device_family", "architecture",
    "network_type", "tunnel_hint"
];
/** 单个字段去除首尾空白后的长度上限（与服务端一致）。 */
export const CLIENT_INFO_MAX_LENGTH = 64;
/**
 * 采集当前设备的诊断信息。
 *
 * 取值都在服务端 64 字符上限内；空值直接省略，不发送空字符串。
 * @param appVersion 宿主提供的版本信息；为空时尝试读取 `package.json`。
 * @param family 设备类型，桌面端通常为 `desktop`。
 * @returns 可直接放入请求体的 `client_info` 对象；全部为空时返回 `{}`。
 */
export function collectClientInfo(appVersion, family = "desktop") {
    const info = {};
    const osName = platformName();
    if (osName)
        info.platform = osName;
    const version = release();
    if (version)
        info.os_version = truncate(version);
    if (appVersion?.version)
        info.app_version = truncate(appVersion.version);
    if (appVersion?.build)
        info.build_number = truncate(String(appVersion.build));
    info.device_family = family;
    const cpu = arch();
    if (cpu)
        info.architecture = cpu;
    info.device_model = deviceModel();
    return info;
}
/**
 * 把 Node `os.platform()` 映射成服务端后台展示用的平台名。
 * @returns `macOS` / `Windows` / `Linux`；其它返回 undefined。
 */
export function platformName() {
    const raw = process.platform;
    if (raw === "darwin")
        return "macOS";
    if (raw === "win32")
        return "Windows";
    if (raw === "linux")
        return "Linux";
    return undefined;
}
/**
 * 读取设备型号：macOS 走 `system_profiler` 太慢且需要子进程，这里直接用 `uname` 等价信息；
 * Windows 读取环境变量；Linux 用 `/etc/os-release` 的 ID。取不到时返回 `unknown`。
 * @returns 设备型号字符串。
 */
export function deviceModel() {
    const raw = process.platform;
    if (raw === "darwin") {
        // `process.arch` 已经在 architecture 字段里；macOS 的硬件标识用 `sysctl` 需要子进程，
        // 桌面端不必精确到机型，用「Mac」即可，后台排查时按平台 + 系统版本过滤。
        return "Mac";
    }
    if (raw === "win32") {
        const model = process.env["PROCESSOR_IDENTIFIER"] ?? "";
        return model ? truncate(model) : "Windows PC";
    }
    return "Linux PC";
}
/** 去掉首尾空白并截断到 64 字符。 */
function truncate(value) {
    const trimmed = value.trim();
    return trimmed.length > CLIENT_INFO_MAX_LENGTH ? trimmed.slice(0, CLIENT_INFO_MAX_LENGTH) : trimmed;
}
/**
 * 设备身份提供者：在宿主数据目录生成并持久化一个随机 UUID。
 *
 * 这是应用自己的随机身份，不是硬件指纹；同一台设备上不同产品/用户目录互不关联。
 * 服务端只保存加盐哈希，不保存原始值。
 */
export class DeviceIdentifier {
    file;
    cached = null;
    /**
     * @param storageDirectory 宿主数据目录（Electron 用 `app.getPath("userData")`）。
     * @param productName 产品名，用于隔离不同产品的设备身份文件。
     */
    constructor(storageDirectory, productName) {
        const safeName = productName.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "default";
        this.file = join(storageDirectory, "taokoplay", `${safeName}.device-id`);
    }
    /**
     * 返回稳定的设备标识；首次调用时生成并写入磁盘。
     * @returns 8–128 字符的设备标识。
     * @throws 磁盘不可写时抛 `device_identity_unavailable`，不生成临时 ID 冒充新设备。
     */
    current() {
        if (this.cached)
            return this.cached;
        try {
            if (existsSync(this.file)) {
                const existing = readFileSync(this.file, "utf8").trim();
                if (existing.length >= 8 && existing.length <= 128) {
                    this.cached = existing;
                    return existing;
                }
            }
            const generated = randomUUID();
            const directory = dirname(this.file);
            mkdirSync(directory, { recursive: true });
            // 先写临时文件再 rename，保证不会读到半截内容。
            const temporary = `${this.file}.${process.pid}.tmp`;
            writeFileSync(temporary, generated, { encoding: "utf8", mode: 0o600 });
            renameSync(temporary, this.file);
            this.cached = generated;
            return generated;
        }
        catch {
            throw new TaokoPlayError("storage_unavailable", "设备身份存储不可用");
        }
    }
    /** 仅供测试：重置内存缓存，下次 `current()` 重新读盘。 */
    resetCache() {
        this.cached = null;
    }
}
