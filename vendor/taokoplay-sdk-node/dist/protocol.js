import { randomBytes } from "node:crypto";
/**
 * 开放接口 v2 的协议常量与格式约定（Node/Electron 客户端侧）。
 *
 * **这个文件必须与服务端 `src/lib/open-api/v2/protocol.ts` 逐字一致**：
 * 标签、AAD 拼接方式、HKDF 的 info 参数任一措辞不同，两端派生出的密钥就不同，
 * 表现为运行时的「解密失败」而不是编译错误。改动这里必须同时改服务端并跑跨端向量测试。
 *
 * 设计取舍（与服务端一致）：
 *   没有独立的 `X-TP-Mac` 头。AES-GCM 本身是 AEAD，认证标签已覆盖密文与 AAD；
 *   AAD 又绑定了「方法 + 路径 + 序号」，篡改路径或序号会直接让解密失败。
 *   防重放由「严格递增的序号 + 时间窗 + 握手 nonce」承担。
 */
/** 握手签名与密钥派生的固定标签；改这里等于换协议版本。 */
export const V2_PROTOCOL_LABEL = "TP-SESSION-V2";
/** HKDF info 的前缀。 */
export const V2_KEY_INFO_PREFIX = "tp-v2";
/** 会话有效期与建议续期提前量（毫秒）。 */
export const V2_SESSION_TTL_MS = 30 * 60 * 1000;
/** 到期前 5 分钟开始续期，避免会话到期瞬间出现请求尖峰。 */
export const V2_RENEW_BEFORE_MS = 5 * 60 * 1000;
/** 二进制封装格式：nonce(12) || ciphertext || tag(16)。 */
export const V2_GCM_NONCE_BYTES = 12;
/** AES-GCM 认证标签长度。 */
export const V2_GCM_TAG_BYTES = 16;
/** 整包明文上限，避免异常长度把内存打满。 */
export const V2_SEALED_MAX_BYTES = 256 * 1024;
/** P-256 未压缩点长度（0x04 || X || Y）。 */
export const V2_PUBLIC_KEY_BYTES = 65;
/** 派生出的密钥块：请求密钥 32 + 响应密钥 32 + MAC 密钥 32。 */
export const V2_KEY_BLOCK_BYTES = 96;
/** 单把密钥长度。 */
export const V2_KEY_BYTES = 32;
/** 握手时间戳允许的偏差（秒）。 */
export const V2_CLOCK_SKEW_SECONDS = 300;
/** 握手请求体上限（服务端 v1 与 v2 握手共用 32 KiB）。 */
export const HANDSHAKE_MAX_BYTES = 32 * 1024;
/** 登录事件补传窗口（毫秒）；与服务端 `LOGIN_EVENT_WINDOW_MS` 一致。 */
export const LOGIN_EVENT_WINDOW_MS = 30 * 86400000;
/** 登录事件发生时间的未来容差（毫秒）。 */
export const LOGIN_EVENT_FUTURE_TOLERANCE_MS = 5 * 60000;
/**
 * 构造 HKDF 的 info 参数。
 *
 * 把 clientId 与 sessionId 都绑进派生过程：同一对密钥材料在不同会话下会派生出不同密钥，
 * 攻击者即使拿到某个会话的密钥也无法用于另一个会话。
 * @param clientId 客户端公开标识。
 * @param sessionId 本次会话 ID。
 * @returns HKDF info 字符串。
 */
export function buildKeyInfo(clientId, sessionId) {
    return `${V2_KEY_INFO_PREFIX}|${clientId}|${sessionId}`;
}
/**
 * 构造请求的 AAD。
 *
 * AAD 参与 GCM 认证但不加密，所以它必须是服务端在解密前就能确定的公开信息：
 * 方法、路径、序号都来自请求行与头部。
 * @param method HTTP 方法（会被转为大写）。
 * @param path 请求路径（不含查询串）。
 * @param seq 会话内序号。
 * @returns AAD 字符串。
 */
export function buildRequestAad(method, path, seq) {
    return `${method.toUpperCase()} ${path}#${seq}`;
}
/**
 * 构造响应的 AAD。
 * @param path 请求路径（不含查询串）。
 * @param seq 与请求相同的序号。
 * @returns AAD 字符串。
 */
export function buildResponseAad(path, seq) {
    return `RESPONSE ${path}#${seq}`;
}
/**
 * 构造握手待签名内容。
 *
 * 客户端用内置的服务端公钥验签这段内容，从而确认「服务端临时公钥确实是服务端给的」；
 * 缺了这一步，中间人换掉公钥就能读到全部明文。
 * @param fields 握手字段。
 * @returns 待签名文本。
 */
export function buildHandshakeSignaturePayload(fields) {
    return [
        V2_PROTOCOL_LABEL,
        fields.clientId,
        fields.sessionId,
        fields.clientPublicKey,
        fields.serverPublicKey,
        fields.requestSalt,
        String(fields.expiresAt),
        String(fields.timestamp),
        fields.nonce
    ].join("\n");
}
/**
 * 生成符合服务端强度要求的握手 nonce：16 字节随机数的 base64url（22 字符，≥128 bit）。
 * @returns base64url nonce。
 */
export function generateNonce() {
    return randomBytes(16).toString("base64url");
}
/**
 * 将 65 字节 P-256 未压缩点编码成 base64url。
 * @param raw 公钥原始字节。
 * @returns base64url 文本。
 */
export function encodePublicKey(raw) {
    return raw.toString("base64url");
}
/**
 * 解析 base64url 编码的 65 字节 P-256 未压缩点；格式不合法时返回 null。
 * @param value base64url 文本。
 * @returns 原始字节或 null。
 */
export function parseServerPublicKey(value) {
    if (typeof value !== "string" || !value)
        return null;
    let raw;
    try {
        raw = Buffer.from(value, "base64url");
    }
    catch {
        return null;
    }
    // 首字节必须是 0x04（未压缩点），长度必须精确，避免把畸形输入交给 ECDH。
    if (raw.length !== V2_PUBLIC_KEY_BYTES || raw[0] !== 0x04)
        return null;
    return raw;
}
/**
 * 判断目标地址是否为 TaokoPlay 官方生产域名。
 *
 * 按 DNS 标签边界识别：`taokoplay.com` 及 `.taokoplay.com` 子域，
 * 忽略大小写和单个末尾根点；`eviltaokoplay.com`、`taokoplay.com.example.test` 不属于官方域名。
 * @param baseURL 任意服务端地址。
 * @returns 是官方域名时返回 true。
 */
export function isProductionServer(baseURL) {
    let host;
    try {
        host = new URL(baseURL).hostname.toLowerCase();
    }
    catch {
        return false;
    }
    if (host.endsWith("."))
        host = host.slice(0, -1);
    return host === "taokoplay.com" || host.endsWith(".taokoplay.com");
}
/**
 * 判断目标地址是否为本地回环地址（HTTP 明文联调仅允许回环）。
 * @param baseURL 任意服务端地址。
 * @returns 是回环地址时返回 true。
 */
export function isLoopbackServer(baseURL) {
    let host;
    try {
        host = new URL(baseURL).hostname.toLowerCase();
    }
    catch {
        return false;
    }
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}
