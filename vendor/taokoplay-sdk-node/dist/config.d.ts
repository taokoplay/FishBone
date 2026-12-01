import { TaokoPlayError, type TaokoPlayErrorCode } from "./errors.js";
/** 默认生产站点。 */
export declare const DEFAULT_BASE_URL = "https://www.taokoplay.com";
/**
 * SDK 配置。
 *
 * 普通接入只需要 `appKey`；完整配置保留给测试、私有部署和高级信任根配置。
 */
export declare class TaokoPlayConfiguration {
    /** 服务端地址；只接受 HTTP(S) 根地址，不能含凭据、业务路径、查询或片段。 */
    readonly baseURL: string;
    /** 每个产品独立的公开 Client ID（后台「开放接口」页生成）。 */
    readonly clientId: string;
    /** 服务端长期签名公钥（32 字节 Ed25519 原始格式）。 */
    readonly serverSigningPublicKey: Buffer;
    /** 单次 HTTP 请求超时（毫秒），范围 (0, 300000]。 */
    readonly requestTimeoutMs: number;
    /** 会话重建等内部重试的最大次数（0 或 1）。 */
    readonly maxSessionRecoveryAttempts: number;
    /** 是否自动附带设备与版本信息（`client_info`）。 */
    readonly attachesDeviceInfo: boolean;
    /** 日志级别，默认关闭。 */
    readonly logLevel: TaokoPlayLogLevel;
    /** 自定义日志出口；为空时不输出任何日志。 */
    readonly logHandler: TaokoPlayLogHandler | undefined;
    /**
     * 使用公开 App Key 创建配置。
     * @param appKey 后台「开放接口」生成的公开 App Key。
     * @param baseURL 服务端地址，默认生产站点；本地联调可传 `http://127.0.0.1:4321`。
     * @param options 可选项：超时、日志、是否附带设备信息。
     */
    constructor(appKey: string, baseURL?: string, options?: TaokoPlayConfigurationOptions);
    /** 校验配置；成本极低，每次请求前都会调用。 */
    validate(): void;
    /** 是否指向官方生产域名。 */
    get targetsProductionServer(): boolean;
    /** 当前配置的指纹，用于登录队列作用域隔离。 */
    fingerprint(): string;
}
export type TaokoPlayConfigurationOptions = {
    /** 单次 HTTP 请求超时（毫秒）。 */
    requestTimeoutMs?: number;
    /** 会话重建次数，只允许 0 或 1。 */
    maxSessionRecoveryAttempts?: number;
    /** 是否自动附带 `client_info`。 */
    attachesDeviceInfo?: boolean;
    /** 日志级别。 */
    logLevel?: TaokoPlayLogLevel;
    /** 自定义日志出口。 */
    logHandler?: TaokoPlayLogHandler;
    /** 自定义信任根（私有部署）。 */
    serverSigningPublicKey?: Buffer;
};
export type TaokoPlayLogLevel = "off" | "error" | "debug";
/** 结构化日志条目；已脱敏，不含 URL、正文、标识或密钥。 */
export type TaokoPlayLogEntry = {
    timestamp: string;
    level: "error" | "debug";
    event: TaokoPlayLogEvent;
    endpoint?: TaokoPlayLogEndpoint;
    statusCode?: number;
    durationMs?: number;
    errorCategory?: TaokoPlayErrorCode;
    description: string;
};
export type TaokoPlayLogEvent = "requestCompleted" | "sessionEstablished" | "sessionReused" | "sessionRecovery" | "sessionFailed" | "sessionDiscarded" | "operationFailed";
export type TaokoPlayLogEndpoint = "session" | "articles" | "products" | "messages" | "login" | "integrity";
export type TaokoPlayLogHandler = (entry: TaokoPlayLogEntry) => void;
/** 日志出口：默认关闭时所有方法都是空操作。 */
export declare class SDKLogger {
    readonly level: TaokoPlayLogLevel;
    private readonly handler?;
    constructor(level?: TaokoPlayLogLevel, handler?: TaokoPlayLogHandler);
    get enabled(): boolean;
    debug(event: TaokoPlayLogEvent, endpoint: TaokoPlayLogEndpoint, description: string, extra?: Partial<TaokoPlayLogEntry>): void;
    error(event: TaokoPlayLogEvent, endpoint: TaokoPlayLogEndpoint, description: string, error?: TaokoPlayError, extra?: Partial<TaokoPlayLogEntry>): void;
    private emit;
}
