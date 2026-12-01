/**
 * SDK 统一错误类型。
 *
 * 设计出发点是「业务代码只处理它真正关心的分支」：网络抖动、会话失效这类问题
 * 由 SDK 内部按策略消化（重试、重建会话），抛给业务的一定是需要业务决策的情况。
 * 每个错误都带稳定的 `code`，便于宿主用 `instanceof` 或 `code` 分支。
 */
export class TaokoPlayError extends Error {
    /** 稳定机器码，宿主应按它分支；`message` 只用于展示。 */
    code;
    /** 服务端建议的等待秒数（仅 rateLimited / serverUnavailable 时存在）。 */
    retryAfter;
    /** 业务错误时的 HTTP 状态码。 */
    status;
    /** 业务错误时的服务端 `code`。 */
    serverCode;
    /** 请求追踪 ID，报错时建议连同 code 一起记录。 */
    requestId;
    constructor(code, message, options = {}) {
        super(message);
        this.name = "TaokoPlayError";
        this.code = code;
        this.retryAfter = options.retryAfter;
        this.status = options.status;
        this.serverCode = options.serverCode;
        this.requestId = options.requestId;
    }
    /** 是否是「重建会话后可以自动重试一次」的错误。 */
    get isSessionRecoverable() {
        return this.code === "session_expired" || this.code === "session_unknown";
    }
    /** 是否属于临时故障（网络、5xx、限流），登录事件补传可据此重试。 */
    get isTransient() {
        if (this.code === "transport" || this.code === "server_unavailable" || this.code === "rate_limited")
            return true;
        if (this.code === "session_unknown" || this.code === "session_expired")
            return true;
        return this.code === "business" && typeof this.status === "number" && this.status >= 500 && this.status <= 599;
    }
    /** 把任意未知错误规范化为 TaokoPlayError；已经是 TaokoPlayError 的原样返回。 */
    static fromUnknown(error) {
        return normalizeError(error);
    }
}
/**
 * 登录事件可靠性层的内部错误：保留 HTTP 临时故障的 `retryAfter`，
 * 但在抛给普通业务调用时由公开层映射回 `TaokoPlayError`。
 */
export class RetryableServiceError extends TaokoPlayError {
    constructor(message, retryAfter, requestId) {
        super("server_unavailable", message, { retryAfter, requestId });
        this.name = "RetryableServiceError";
    }
    /** 普通业务调用看到的公开错误：保留旧错误契约，冷却元信息由内部调度层消费。 */
    toPublicError() {
        return new TaokoPlayError("server_unavailable", this.message, { status: this.status, requestId: this.requestId });
    }
}
/**
 * 把任意未知错误规范化为 TaokoPlayError；已经是 TaokoPlayError 的原样返回。
 * @param error 任意抛出的值。
 * @returns 规范化后的错误。
 */
export function normalizeError(error) {
    if (error instanceof TaokoPlayError)
        return error;
    if (error instanceof Error) {
        if (error.name === "AbortError")
            return new TaokoPlayError("transport", "请求已取消");
        return new TaokoPlayError("transport", error.message);
    }
    return new TaokoPlayError("transport", String(error));
}
