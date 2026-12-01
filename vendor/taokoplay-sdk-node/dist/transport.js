import { TaokoPlayError } from "./errors.js";
/**
 * 基于 Node 全局 `fetch` 的默认传输。
 *
 * Electron 主进程可以直接使用：Node 18+ 的 fetch 走 undici，不依赖渲染进程。
 * 需要走系统代理时宿主可注入自定义 transport（例如 `electron.net`）。
 */
export class FetchTransport {
    /** 可选的自定义 fetch 实现，默认使用全局 fetch。 */
    fetchImpl;
    constructor(fetchImpl = fetch) {
        this.fetchImpl = fetchImpl;
    }
    async send(request) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), request.timeoutMs);
        timer.unref?.();
        try {
            const response = await this.fetchImpl(request.url, {
                method: request.method,
                headers: request.headers,
                body: new Uint8Array(request.body),
                signal: controller.signal,
                // 不跟随重定向：官方端点不应重定向，跟随会让明文握手体发到未知地址。
                redirect: "error"
            });
            const body = Buffer.from(await response.arrayBuffer());
            const headers = {};
            response.headers.forEach((value, key) => { headers[key.toLowerCase()] = value; });
            return { status: response.status, headers, body };
        }
        catch (error) {
            if (error instanceof Error && (error.name === "AbortError" || controller.signal.aborted)) {
                throw new TaokoPlayError("transport", "请求超时");
            }
            throw error;
        }
        finally {
            clearTimeout(timer);
        }
    }
}
/** 测试用内存传输：按序返回预设响应，记录收到的请求。 */
export class MemoryTransport {
    requests = [];
    queue;
    /** 可选的动态处理函数；设置后优先于预设队列。 */
    responder = null;
    constructor(responses = []) {
        this.queue = [...responses];
    }
    async send(request) {
        this.requests.push(request);
        if (this.responder)
            return this.responder(request);
        const next = this.queue.shift();
        if (!next)
            throw new TaokoPlayError("transport", "MemoryTransport 队列为空");
        return next;
    }
}
/**
 * 解析统一响应信封。
 * @param body 原始响应体。
 * @returns 解析结果。
 * @throws 不是合法 JSON 对象时抛 malformed_response。
 */
export function parseEnvelope(body) {
    let parsed;
    try {
        parsed = JSON.parse(body.toString("utf8"));
    }
    catch {
        throw new TaokoPlayError("malformed_response", "响应不是合法 JSON");
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new TaokoPlayError("malformed_response", "响应不是合法 JSON 对象");
    }
    const object = parsed;
    return {
        code: typeof object.code === "string" ? object.code : "unknown",
        message: typeof object.message === "string" ? object.message : "",
        data: object.data,
        time: typeof object.time === "number" ? object.time : undefined
    };
}
/**
 * 把服务端错误码映射成 SDK 错误。
 * @param envelope 已解析的信封。
 * @param status HTTP 状态码。
 * @param retryAfter Retry-After 头的秒数。
 * @param requestId 请求追踪 ID。
 * @returns 对应的 SDK 错误。
 */
export function envelopeToError(envelope, status, retryAfter, requestId) {
    switch (envelope.code) {
        case "invalid_client":
            return new TaokoPlayError("invalid_client", envelope.message || "Client ID 无效", { status, requestId });
        case "session_expired":
            return new TaokoPlayError("session_expired", envelope.message || "会话已过期", { status, requestId });
        case "session_unknown":
            return new TaokoPlayError("session_unknown", envelope.message || "会话不存在", { status, requestId });
        case "rate_limited":
            return new TaokoPlayError("rate_limited", envelope.message || "请求过于频繁", { retryAfter, status, requestId });
        case "service_unavailable":
            return new TaokoPlayError("server_unavailable", envelope.message || "服务暂不可用", { retryAfter, status, requestId });
        default:
            return new TaokoPlayError("business", envelope.message || envelope.code, { status, serverCode: envelope.code, requestId });
    }
}
/**
 * 读取 `Retry-After` 头（秒或 HTTP-date）；不把无效值当成等待建议。
 * @param headers 小写头名映射。
 * @returns 建议等待秒数；无效或缺失时为 undefined。
 */
export function readRetryAfter(headers) {
    const raw = headers["retry-after"]?.trim();
    if (!raw)
        return undefined;
    const seconds = Number(raw);
    if (Number.isFinite(seconds))
        return Math.max(0, seconds);
    const date = Date.parse(raw);
    if (Number.isFinite(date))
        return Math.max(0, (date - Date.now()) / 1000);
    return undefined;
}
