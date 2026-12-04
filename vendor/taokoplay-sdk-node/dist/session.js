import { ClientKeyPair, deriveSessionKeys, open, seal, verifyHandshake } from "./crypto.js";
import { SDKLogger } from "./config.js";
import { TaokoPlayError, RetryableServiceError } from "./errors.js";
import { V2_RENEW_BEFORE_MS, V2_SESSION_TTL_MS, buildHandshakeSignaturePayload, buildRequestAad, buildResponseAad, generateNonce, parseServerPublicKey } from "./protocol.js";
import { envelopeToError, parseEnvelope, readRetryAfter } from "./transport.js";
/**
 * 加密会话管理器。
 *
 * 所有请求经同一个 FIFO 闸门串行化：保证只握手一次、序号按发送顺序递增。
 * 会话失效（过期 / 服务端重启）对调用方透明：内部重建会话并**重放一次**。
 * 只重放一次是有意的 —— 无上限重放会把一次故障放大成请求风暴。
 */
export class SessionManager {
    configuration;
    transport;
    logger;
    active = null;
    /** 当前代际；主动丢弃及不确定传输后推进，迟到握手不能复活旧会话。 */
    generation = 0;
    /** FIFO 所有权标记。 */
    busy = false;
    /** 等待 FIFO 所有权的队列。 */
    waiters = [];
    constructor(configuration, transport, logger) {
        this.configuration = configuration;
        this.transport = transport;
        this.logger = logger ?? new SDKLogger(configuration.logLevel, configuration.logHandler);
    }
    /**
     * 发送一次业务请求并返回解密后的载荷。
     * @param path 接口路径，例如 `/api/open/v2/articles`。
     * @param payload 明文请求体（JSON 字节）。
     * @param preserveRetryMetadata 为 true 时保留 5xx 的 Retry-After（登录补传层需要）。
     * @returns 解密后的响应载荷（JSON 字节）。
     */
    async send(path, payload, preserveRetryMetadata = false, maySend) {
        try {
            return await this.sendInternal(path, payload, maySend);
        }
        catch (error) {
            if (error instanceof RetryableServiceError && !preserveRetryMetadata) {
                return Promise.reject(error.toPublicError());
            }
            throw error;
        }
    }
    /** 主动丢弃当前会话（例如退出登录、或需要强制换密钥时）。 */
    discardSession() {
        this.generation += 1;
        this.active = null;
        this.logger.debug("sessionDiscarded", "session", "会话已主动丢弃");
    }
    /** 当前是否持有可用会话（仅用于诊断，不触发握手）。 */
    get hasActiveSession() {
        return this.active !== null && Date.now() + V2_RENEW_BEFORE_MS < this.active.expiresAt;
    }
    async sendInternal(path, payload, maySend) {
        // 每次请求都校验配置成本极低，却能在第一时间拦住「生产用错公钥」这类问题。
        this.configuration.validate();
        await this.acquire();
        const ownedGeneration = this.generation;
        let recoveryAttempts = 0;
        try {
            while (true) {
                if (this.generation !== ownedGeneration)
                    throw new TaokoPlayError("cleared", "会话已被丢弃");
                if (maySend?.() === false)
                    throw new TaokoPlayError("cleared", "上报已关闭");
                const session = await this.currentSession();
                if (maySend?.() === false)
                    throw new TaokoPlayError("cleared", "上报已关闭");
                try {
                    return await this.perform(path, payload, session);
                }
                catch (error) {
                    const failure = error instanceof TaokoPlayError ? error : TaokoPlayError.fromUnknown(error);
                    if (this.generation !== ownedGeneration || !failure.isSessionRecoverable
                        || recoveryAttempts >= this.configuration.maxSessionRecoveryAttempts) {
                        throw failure;
                    }
                    recoveryAttempts += 1;
                    this.active = null;
                    this.logger.debug("sessionRecovery", "session", "会话失效，正在重建并重放一次");
                }
            }
        }
        catch (error) {
            // 网络结果未知时下次用新会话，不自动重放本次业务。
            if (this.generation === ownedGeneration) {
                this.active = null;
                this.generation += 1;
            }
            throw error;
        }
        finally {
            this.release();
        }
    }
    /** 获取 FIFO 所有权。 */
    async acquire() {
        if (!this.busy) {
            this.busy = true;
            return;
        }
        await new Promise((resolve) => { this.waiters.push(resolve); });
    }
    /** 把所有权交给下一个等待者，没有等待项才标记空闲。 */
    release() {
        const next = this.waiters.shift();
        if (next)
            next();
        else
            this.busy = false;
    }
    /** 取当前可用会话，必要时建立新会话。 */
    async currentSession() {
        if (this.active && Date.now() + V2_RENEW_BEFORE_MS < this.active.expiresAt) {
            this.logger.debug("sessionReused", "session", "复用现有会话");
            return this.active;
        }
        this.logger.debug("sessionEstablished", "session", "正在建立会话");
        const session = await this.establishSession();
        this.active = session;
        return session;
    }
    /** 执行一次加密请求。 */
    async perform(path, payload, session) {
        const current = this.active;
        if (!current || current.id !== session.id)
            throw new TaokoPlayError("session_unknown", "会话已变化");
        // 序号必须在 await 之前取定并写回，避免并发请求拿到同一个序号。
        current.seq += 1;
        const seq = current.seq;
        const sealed = seal(current.keys.requestKey, payload, buildRequestAad("POST", path, seq));
        const response = await this.transport.send({
            method: "POST",
            url: this.endpointURL(path),
            headers: {
                "content-type": "application/octet-stream",
                "x-tp-client-id": this.configuration.clientId,
                "x-tp-session": current.id,
                "x-tp-seq": String(seq)
            },
            body: sealed,
            timeoutMs: this.configuration.requestTimeoutMs
        });
        const envelope = this.parseResponse(response);
        if (response.status !== 200 || envelope.code !== "success") {
            throw envelopeToError(envelope, response.status, readRetryAfter(response.headers), response.headers["x-request-id"]);
        }
        const data = envelope.data;
        if (!data || typeof data.sealed !== "string") {
            throw new TaokoPlayError("malformed_response", "响应缺少 sealed 字段");
        }
        let sealedResponse;
        try {
            sealedResponse = Buffer.from(data.sealed, "base64url");
        }
        catch {
            throw new TaokoPlayError("malformed_response", "响应 sealed 字段不是合法 base64url");
        }
        const plaintext = open(current.keys.responseKey, sealedResponse, buildResponseAad(path, seq));
        if (!plaintext)
            throw new TaokoPlayError("decryption_failed", "响应解密失败");
        return plaintext;
    }
    /** 建立会话：ECDH → 验签 → HKDF。 */
    async establishSession() {
        const establishingGeneration = this.generation;
        const keyPair = ClientKeyPair.generate();
        const clientPublicKey = keyPair.publicKeyBase64URL();
        const nonce = generateNonce();
        const timestamp = Math.floor(Date.now() / 1000);
        const body = Buffer.from(JSON.stringify({
            client_public_key: clientPublicKey,
            nonce,
            timestamp
        }), "utf8");
        const started = Date.now();
        let response;
        try {
            response = await this.transport.send({
                method: "POST",
                url: this.endpointURL("/api/open/v2/session"),
                headers: {
                    "content-type": "application/json",
                    "x-tp-client-id": this.configuration.clientId
                },
                body,
                timeoutMs: this.configuration.requestTimeoutMs
            });
        }
        catch (error) {
            this.logger.error("sessionFailed", "session", "握手传输失败", TaokoPlayError.fromUnknown(error));
            throw TaokoPlayError.fromUnknown(error);
        }
        this.logger.debug("requestCompleted", "session", "握手响应", { statusCode: response.status, durationMs: Date.now() - started });
        const envelope = this.parseResponse(response);
        if (response.status !== 201 || envelope.code !== "success") {
            throw envelopeToError(envelope, response.status, readRetryAfter(response.headers), response.headers["x-request-id"]);
        }
        const data = envelope.data;
        if (!data)
            throw new TaokoPlayError("malformed_response", "握手响应缺少 data");
        const sessionId = data.session_id;
        const serverPublicKey = parseServerPublicKey(data.server_public_key);
        const requestSalt = data.request_salt;
        const expiresAt = data.expires_at;
        const signature = data.server_signature;
        if (typeof sessionId !== "string" || !sessionId
            || !serverPublicKey
            || typeof requestSalt !== "string" || !requestSalt
            || typeof expiresAt !== "number" || !Number.isSafeInteger(expiresAt) || expiresAt < 0
            || typeof signature !== "string" || !signature) {
            throw new TaokoPlayError("malformed_response", "握手响应字段不完整");
        }
        const now = Date.now();
        if (expiresAt < now - 60_000 || expiresAt > now + V2_SESSION_TTL_MS + 60_000) {
            throw new TaokoPlayError("malformed_response", "握手会话有效期不在合理范围");
        }
        // 信任支点：先用内置长期公钥验签，确认服务端临时公钥没被中间人替换。
        // 这里失败必须中止，绝不能「降级继续」—— 降级等于把明文交给攻击者。
        const payload = buildHandshakeSignaturePayload({
            clientId: this.configuration.clientId,
            sessionId,
            clientPublicKey,
            serverPublicKey: serverPublicKey.toString("base64url"),
            requestSalt,
            expiresAt,
            timestamp,
            nonce
        });
        if (!verifyHandshake(payload, signature, this.configuration.serverSigningPublicKey)) {
            throw new TaokoPlayError("handshake_verification_failed", "握手验签失败：服务端身份不可信");
        }
        const sharedSecret = keyPair.sharedSecret(serverPublicKey);
        const keys = deriveSessionKeys(sharedSecret, requestSalt, this.configuration.clientId, sessionId);
        if (this.generation !== establishingGeneration)
            throw new TaokoPlayError("cleared", "握手期间会话被丢弃");
        return { id: sessionId, keys, expiresAt, seq: 0 };
    }
    /**
     * 解析响应：保留 HTTP 临时故障语义，不依赖代理错误正文为 JSON。
     * 成功响应仍严格解析；本方法不重放请求。
     */
    parseResponse(response) {
        if (response.status === 429) {
            throw new TaokoPlayError("rate_limited", "请求过于频繁", { retryAfter: readRetryAfter(response.headers), requestId: response.headers["x-request-id"] });
        }
        if (response.status >= 500 && response.status <= 599) {
            throw new RetryableServiceError("服务暂不可用", readRetryAfter(response.headers), response.headers["x-request-id"]);
        }
        let envelope;
        try {
            envelope = parseEnvelope(response.body);
        }
        catch (error) {
            if (response.status === 429)
                throw new TaokoPlayError("rate_limited", "请求过于频繁", { retryAfter: readRetryAfter(response.headers) });
            throw error;
        }
        if (envelope.code === "service_unavailable") {
            throw new RetryableServiceError(envelope.message || "服务暂不可用", readRetryAfter(response.headers), response.headers["x-request-id"]);
        }
        return envelope;
    }
    /** 拼接接口地址。 */
    endpointURL(path) {
        return `${this.configuration.baseURL}${path}`;
    }
}
