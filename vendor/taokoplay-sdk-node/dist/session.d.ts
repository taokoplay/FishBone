import { TaokoPlayConfiguration, SDKLogger } from "./config.js";
import { HTTPTransport } from "./transport.js";
/**
 * 加密会话管理器。
 *
 * 所有请求经同一个 FIFO 闸门串行化：保证只握手一次、序号按发送顺序递增。
 * 会话失效（过期 / 服务端重启）对调用方透明：内部重建会话并**重放一次**。
 * 只重放一次是有意的 —— 无上限重放会把一次故障放大成请求风暴。
 */
export declare class SessionManager {
    private readonly configuration;
    private readonly transport;
    private readonly logger;
    private active;
    /** 当前代际；主动丢弃及不确定传输后推进，迟到握手不能复活旧会话。 */
    private generation;
    /** FIFO 所有权标记。 */
    private busy;
    /** 等待 FIFO 所有权的队列。 */
    private waiters;
    constructor(configuration: TaokoPlayConfiguration, transport: HTTPTransport, logger?: SDKLogger);
    /**
     * 发送一次业务请求并返回解密后的载荷。
     * @param path 接口路径，例如 `/api/open/v2/articles`。
     * @param payload 明文请求体（JSON 字节）。
     * @param preserveRetryMetadata 为 true 时保留 5xx 的 Retry-After（登录补传层需要）。
     * @returns 解密后的响应载荷（JSON 字节）。
     */
    send(path: string, payload: Buffer, preserveRetryMetadata?: boolean, maySend?: () => boolean): Promise<Buffer>;
    /** 主动丢弃当前会话（例如退出登录、或需要强制换密钥时）。 */
    discardSession(): void;
    /** 当前是否持有可用会话（仅用于诊断，不触发握手）。 */
    get hasActiveSession(): boolean;
    private sendInternal;
    /** 获取 FIFO 所有权。 */
    private acquire;
    /** 把所有权交给下一个等待者，没有等待项才标记空闲。 */
    private release;
    /** 取当前可用会话，必要时建立新会话。 */
    private currentSession;
    /** 执行一次加密请求。 */
    private perform;
    /** 建立会话：ECDH → 验签 → HKDF。 */
    private establishSession;
    /**
     * 解析响应：保留 HTTP 临时故障语义，不依赖代理错误正文为 JSON。
     * 成功响应仍严格解析；本方法不重放请求。
     */
    private parseResponse;
    /** 拼接接口地址。 */
    private endpointURL;
}
