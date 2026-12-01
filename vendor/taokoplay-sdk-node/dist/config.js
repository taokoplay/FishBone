import { isLoopbackServer, isProductionServer } from "./protocol.js";
import { TaokoPlayError } from "./errors.js";
/** 生产环境的服务端签名公钥（32 字节 Ed25519 原始公钥，base64）。 */
const PRODUCTION_SIGNING_PUBLIC_KEY = "Xc02I2l0MYTALDp9cooVkI6BQ8gfQlTkg23WNtBkiIs=";
/** 本地开发用公钥，与服务端 `DEV_SIGNING_PRIVATE_KEY_BASE64` 成对（base64url）。 */
const DEVELOPMENT_SIGNING_PUBLIC_KEY = "4CbDBeriPkNFDKeV-28fwGcGbdOtmvs1jcglFMJxbAY";
/** 默认生产站点。 */
export const DEFAULT_BASE_URL = "https://www.taokoplay.com";
/**
 * SDK 配置。
 *
 * 普通接入只需要 `appKey`；完整配置保留给测试、私有部署和高级信任根配置。
 */
export class TaokoPlayConfiguration {
    /** 服务端地址；只接受 HTTP(S) 根地址，不能含凭据、业务路径、查询或片段。 */
    baseURL;
    /** 每个产品独立的公开 Client ID（后台「开放接口」页生成）。 */
    clientId;
    /** 服务端长期签名公钥（32 字节 Ed25519 原始格式）。 */
    serverSigningPublicKey;
    /** 单次 HTTP 请求超时（毫秒），范围 (0, 300000]。 */
    requestTimeoutMs;
    /** 会话重建等内部重试的最大次数（0 或 1）。 */
    maxSessionRecoveryAttempts;
    /** 是否自动附带设备与版本信息（`client_info`）。 */
    attachesDeviceInfo;
    /** 日志级别，默认关闭。 */
    logLevel;
    /** 自定义日志出口；为空时不输出任何日志。 */
    logHandler;
    /**
     * 使用公开 App Key 创建配置。
     * @param appKey 后台「开放接口」生成的公开 App Key。
     * @param baseURL 服务端地址，默认生产站点；本地联调可传 `http://127.0.0.1:4321`。
     * @param options 可选项：超时、日志、是否附带设备信息。
     */
    constructor(appKey, baseURL = DEFAULT_BASE_URL, options = {}) {
        if (typeof appKey !== "string" || appKey.trim().length === 0) {
            throw new TaokoPlayError("invalid_configuration", "appKey 不能为空");
        }
        this.clientId = appKey.trim();
        this.baseURL = normalizeBaseURL(baseURL);
        this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
        this.maxSessionRecoveryAttempts = options.maxSessionRecoveryAttempts ?? 1;
        this.attachesDeviceInfo = options.attachesDeviceInfo ?? true;
        this.logLevel = options.logLevel ?? "off";
        this.logHandler = options.logHandler ?? undefined;
        this.serverSigningPublicKey = options.serverSigningPublicKey
            ?? defaultSigningPublicKey(this.baseURL);
        this.validate();
    }
    /** 校验配置；成本极低，每次请求前都会调用。 */
    validate() {
        if (!this.clientId)
            throw new TaokoPlayError("invalid_configuration", "clientId 不能为空");
        if (!Number.isFinite(this.requestTimeoutMs) || this.requestTimeoutMs <= 0 || this.requestTimeoutMs > 300_000) {
            throw new TaokoPlayError("invalid_configuration", "requestTimeoutMs 必须在 (0, 300000] 毫秒内");
        }
        if (this.maxSessionRecoveryAttempts !== 0 && this.maxSessionRecoveryAttempts !== 1) {
            throw new TaokoPlayError("invalid_configuration", "maxSessionRecoveryAttempts 只允许 0 或 1");
        }
        if (this.serverSigningPublicKey.length !== 32) {
            throw new TaokoPlayError("invalid_configuration", "serverSigningPublicKey 必须是 32 字节");
        }
    }
    /** 是否指向官方生产域名。 */
    get targetsProductionServer() {
        return isProductionServer(this.baseURL);
    }
    /** 当前配置的指纹，用于登录队列作用域隔离。 */
    fingerprint() {
        return `${this.baseURL}|${this.clientId}|${this.serverSigningPublicKey.toString("base64")}`;
    }
}
/** 日志出口：默认关闭时所有方法都是空操作。 */
export class SDKLogger {
    level;
    handler;
    constructor(level = "off", handler) {
        this.level = level;
        this.handler = handler;
    }
    get enabled() {
        return this.level !== "off";
    }
    debug(event, endpoint, description, extra) {
        if (this.level !== "debug")
            return;
        this.emit("debug", event, endpoint, description, extra);
    }
    error(event, endpoint, description, error, extra) {
        if (this.level === "off")
            return;
        this.emit("error", event, endpoint, description, { ...extra, statusCode: error?.status, errorCategory: error?.code });
    }
    emit(level, event, endpoint, description, extra) {
        if (!this.handler)
            return;
        const entry = {
            timestamp: new Date().toISOString(),
            level,
            event,
            endpoint,
            description,
            ...extra
        };
        try {
            this.handler(entry);
        }
        catch {
            // 日志出口抛错不能影响业务。
        }
    }
}
/**
 * 规范化并校验 baseURL：只接受 HTTP(S) 根地址，不能含凭据、业务路径、查询或片段。
 * 非回环地址必须 HTTPS；回环地址允许 HTTP 以便本地联调。
 */
function normalizeBaseURL(input) {
    let url;
    try {
        url = new URL(input);
    }
    catch {
        throw new TaokoPlayError("invalid_configuration", `baseURL 不是合法地址：${input}`);
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        throw new TaokoPlayError("invalid_configuration", "baseURL 只支持 http(s)");
    }
    if (url.username || url.password) {
        throw new TaokoPlayError("invalid_configuration", "baseURL 不能包含用户名或密码");
    }
    if ((url.pathname !== "/" && url.pathname !== "") || url.search || url.hash) {
        throw new TaokoPlayError("invalid_configuration", "baseURL 只能是根地址，不能包含路径、查询或片段");
    }
    if (url.protocol === "http:") {
        if (isProductionServer(url.origin)) {
            throw new TaokoPlayError("invalid_configuration", "官方域名禁止明文 HTTP");
        }
        if (!isLoopbackServer(url.origin)) {
            throw new TaokoPlayError("invalid_configuration", "非回环地址必须使用 HTTPS");
        }
    }
    return url.origin;
}
/**
 * 按服务端地址选择内置的握手验签公钥。
 * @param baseURL 已规范化的服务端地址。
 * @returns 生产地址使用发布内置公钥，其它地址使用本地开发公钥。
 */
function defaultSigningPublicKey(baseURL) {
    const encoded = isProductionServer(baseURL) ? PRODUCTION_SIGNING_PUBLIC_KEY : DEVELOPMENT_SIGNING_PUBLIC_KEY;
    const decoded = Buffer.from(encoded, isProductionServer(baseURL) ? "base64" : "base64url");
    if (decoded.length !== 32) {
        throw new TaokoPlayError("invalid_configuration", "内置公钥长度异常");
    }
    return decoded;
}
