/**
 * SDK 统一错误类型。
 *
 * 设计出发点是「业务代码只处理它真正关心的分支」：网络抖动、会话失效这类问题
 * 由 SDK 内部按策略消化（重试、重建会话），抛给业务的一定是需要业务决策的情况。
 * 每个错误都带稳定的 `code`，便于宿主用 `instanceof` 或 `code` 分支。
 */
export declare class TaokoPlayError extends Error {
    /** 稳定机器码，宿主应按它分支；`message` 只用于展示。 */
    readonly code: TaokoPlayErrorCode;
    /** 服务端建议的等待秒数（仅 rateLimited / serverUnavailable 时存在）。 */
    readonly retryAfter: number | undefined;
    /** 业务错误时的 HTTP 状态码。 */
    readonly status: number | undefined;
    /** 业务错误时的服务端 `code`。 */
    readonly serverCode: string | undefined;
    /** 请求追踪 ID，报错时建议连同 code 一起记录。 */
    readonly requestId: string | undefined;
    constructor(code: TaokoPlayErrorCode, message: string, options?: TaokoPlayErrorOptions);
    /** 是否是「重建会话后可以自动重试一次」的错误。 */
    get isSessionRecoverable(): boolean;
    /** 是否属于临时故障（网络、5xx、限流），登录事件补传可据此重试。 */
    get isTransient(): boolean;
    /** 把任意未知错误规范化为 TaokoPlayError；已经是 TaokoPlayError 的原样返回。 */
    static fromUnknown(error: unknown): TaokoPlayError;
}
export type TaokoPlayErrorCode = 
/** 配置不合法（例如 appKey 为空、baseURL 带 path）。 */
"invalid_configuration"
/** Client ID 被服务端拒绝（已停用或不存在）。 */
 | "invalid_client"
/** 服务端返回的临时公钥格式非法。 */
 | "invalid_server_public_key"
/** **握手验签失败**：服务端身份不可信（可能是中间人），必须中止而不是降级。 */
 | "handshake_verification_failed"
/** 响应结构不符合协议。 */
 | "malformed_response"
/** 本地加解密出错（密钥长度、派生异常等）。 */
 | "crypto_failure"
/** 载荷解密失败：密钥不符、密文被改或 AAD 不匹配。 */
 | "decryption_failed"
/** 会话已过期；SDK 内部自动重建，业务通常看不到这个错误。 */
 | "session_expired"
/** 会话不存在（例如服务端重启）；SDK 内部自动重建。 */
 | "session_unknown"
/** 触发限流。 */
 | "rate_limited"
/** 服务端暂时不可用。 */
 | "server_unavailable"
/** 业务错误：服务端返回了非成功的 code。 */
 | "business"
/** 传输层失败（超时、断网、非 JSON 响应）。 */
 | "transport"
/** 登录事件持久化存储不可用。 */
 | "storage_unavailable"
/** 登录事件账本损坏或与当前作用域不匹配。 */
 | "corrupt_store"
/** 登录事件队列容量已满。 */
 | "capacity_exceeded"
/** 服务端 ACK 与本地事件不匹配。 */
 | "invalid_acknowledgement"
/** 隐私清理后迟到的调用。 */
 | "cleared"
/** 服务端冷却中，本轮不再发送。 */
 | "cooldown"
/** 整轮预算耗尽。 */
 | "deadline"
/** 当前平台不支持该能力。 */
 | "unsupported";
export type TaokoPlayErrorOptions = {
    retryAfter?: number | undefined;
    status?: number | undefined;
    serverCode?: string | undefined;
    requestId?: string | undefined;
};
/**
 * 登录事件可靠性层的内部错误：保留 HTTP 临时故障的 `retryAfter`，
 * 但在抛给普通业务调用时由公开层映射回 `TaokoPlayError`。
 */
export declare class RetryableServiceError extends TaokoPlayError {
    constructor(message: string, retryAfter?: number, requestId?: string);
    /** 普通业务调用看到的公开错误：保留旧错误契约，冷却元信息由内部调度层消费。 */
    toPublicError(): TaokoPlayError;
}
/**
 * 把任意未知错误规范化为 TaokoPlayError；已经是 TaokoPlayError 的原样返回。
 * @param error 任意抛出的值。
 * @returns 规范化后的错误。
 */
export declare function normalizeError(error: unknown): TaokoPlayError;
