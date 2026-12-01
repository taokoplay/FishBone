/**
 * 设备诊断信息。
 *
 * 设计目标：**业务代码里不出现设备字段**。留言、登录上报时由 SDK 自动带上，
 * 且字段名与服务端白名单逐字对齐（platform / os_version / app_version / build_number /
 * device_model / device_family / architecture）。所有值都是「客户端自报」，
 * 不作为设备真实性或身份认证依据。
 */
export type ClientInfo = {
    platform?: string;
    os_version?: string;
    app_version?: string;
    build_number?: string;
    device_model?: string;
    device_family?: string;
    architecture?: string;
    network_type?: string;
    tunnel_hint?: string;
};
/** 服务端允许的 `client_info` 字段白名单；未列出的字段一律不发。 */
export declare const CLIENT_INFO_FIELDS: readonly ["platform", "os_version", "app_version", "build_number", "device_model", "device_family", "architecture", "network_type", "tunnel_hint"];
/** 单个字段去除首尾空白后的长度上限（与服务端一致）。 */
export declare const CLIENT_INFO_MAX_LENGTH = 64;
/** 宿主注入的应用版本信息；缺省时从 `package.json` 或 `app.getVersion()` 读取。 */
export type AppVersionInfo = {
    /** 用户可见版本号，例如 `1.2.0`。 */
    version?: string;
    /** 内部构建号。 */
    build?: string;
};
/**
 * 采集当前设备的诊断信息。
 *
 * 取值都在服务端 64 字符上限内；空值直接省略，不发送空字符串。
 * @param appVersion 宿主提供的版本信息；为空时尝试读取 `package.json`。
 * @param family 设备类型，桌面端通常为 `desktop`。
 * @returns 可直接放入请求体的 `client_info` 对象；全部为空时返回 `{}`。
 */
export declare function collectClientInfo(appVersion?: AppVersionInfo, family?: string): ClientInfo;
/**
 * 把 Node `os.platform()` 映射成服务端后台展示用的平台名。
 * @returns `macOS` / `Windows` / `Linux`；其它返回 undefined。
 */
export declare function platformName(): string | undefined;
/**
 * 读取设备型号：macOS 走 `system_profiler` 太慢且需要子进程，这里直接用 `uname` 等价信息；
 * Windows 读取环境变量；Linux 用 `/etc/os-release` 的 ID。取不到时返回 `unknown`。
 * @returns 设备型号字符串。
 */
export declare function deviceModel(): string;
/**
 * 设备身份提供者：在宿主数据目录生成并持久化一个随机 UUID。
 *
 * 这是应用自己的随机身份，不是硬件指纹；同一台设备上不同产品/用户目录互不关联。
 * 服务端只保存加盐哈希，不保存原始值。
 */
export declare class DeviceIdentifier {
    private readonly file;
    private cached;
    /**
     * @param storageDirectory 宿主数据目录（Electron 用 `app.getPath("userData")`）。
     * @param productName 产品名，用于隔离不同产品的设备身份文件。
     */
    constructor(storageDirectory: string, productName: string);
    /**
     * 返回稳定的设备标识；首次调用时生成并写入磁盘。
     * @returns 8–128 字符的设备标识。
     * @throws 磁盘不可写时抛 `device_identity_unavailable`，不生成临时 ID 冒充新设备。
     */
    current(): string;
    /** 仅供测试：重置内存缓存，下次 `current()` 重新读盘。 */
    resetCache(): void;
}
