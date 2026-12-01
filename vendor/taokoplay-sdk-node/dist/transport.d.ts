import { TaokoPlayError } from "./errors.js";
/** 传输层请求（与具体 HTTP 实现解耦，便于测试注入假实现）。 */
export type HTTPRequest = {
    method: "POST";
    /** 完整请求地址。 */
    url: string;
    /** 小写头名到值的映射。 */
    headers: Record<string, string>;
    /** 请求体字节。 */
    body: Buffer;
    /** 单次 HTTP 超时（毫秒）。 */
    timeoutMs: number;
};
/** 传输层响应。 */
export type HTTPResponse = {
    status: number;
    /** 小写头名到值的映射。 */
    headers: Record<string, string>;
    body: Buffer;
};
/** 传输抽象：生产用 Electron net / Node fetch，测试注入内存实现。 */
export interface HTTPTransport {
    /** 发送一次请求；网络层错误直接抛出，由上层规范化。 */
    send(request: HTTPRequest): Promise<HTTPResponse>;
}
/**
 * 基于 Node 全局 `fetch` 的默认传输。
 *
 * Electron 主进程可以直接使用：Node 18+ 的 fetch 走 undici，不依赖渲染进程。
 * 需要走系统代理时宿主可注入自定义 transport（例如 `electron.net`）。
 */
export declare class FetchTransport implements HTTPTransport {
    /** 可选的自定义 fetch 实现，默认使用全局 fetch。 */
    private readonly fetchImpl;
    constructor(fetchImpl?: typeof fetch);
    send(request: HTTPRequest): Promise<HTTPResponse>;
}
/** 测试用内存传输：按序返回预设响应，记录收到的请求。 */
export declare class MemoryTransport implements HTTPTransport {
    readonly requests: HTTPRequest[];
    private readonly queue;
    /** 可选的动态处理函数；设置后优先于预设队列。 */
    responder: ((request: HTTPRequest) => Promise<HTTPResponse> | HTTPResponse) | null;
    constructor(responses?: HTTPResponse[]);
    send(request: HTTPRequest): Promise<HTTPResponse>;
}
/** 响应信封 `{ data, code, message, time }`。 */
export type ResponseEnvelope = {
    code: string;
    message: string;
    data: unknown;
    time?: number;
};
/**
 * 解析统一响应信封。
 * @param body 原始响应体。
 * @returns 解析结果。
 * @throws 不是合法 JSON 对象时抛 malformed_response。
 */
export declare function parseEnvelope(body: Buffer): ResponseEnvelope;
/**
 * 把服务端错误码映射成 SDK 错误。
 * @param envelope 已解析的信封。
 * @param status HTTP 状态码。
 * @param retryAfter Retry-After 头的秒数。
 * @param requestId 请求追踪 ID。
 * @returns 对应的 SDK 错误。
 */
export declare function envelopeToError(envelope: ResponseEnvelope, status: number, retryAfter?: number, requestId?: string): TaokoPlayError;
/**
 * 读取 `Retry-After` 头（秒或 HTTP-date）；不把无效值当成等待建议。
 * @param headers 小写头名映射。
 * @returns 建议等待秒数；无效或缺失时为 undefined。
 */
export declare function readRetryAfter(headers: Record<string, string>): number | undefined;
