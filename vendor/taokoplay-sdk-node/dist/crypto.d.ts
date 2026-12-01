/**
 * v2 客户端侧的密码学原语封装。
 *
 * 只用 Node 内置 `crypto` 的标准原语（P-256 ECDH / HKDF-SHA256 / AES-256-GCM / Ed25519），
 * 不自研算法、不引第三方密码库。字节格式约定见 `protocol.ts`，与服务端 `session-crypto.ts` 逐字对齐。
 */
/** 会话派生出的三把方向密钥。 */
export type SessionKeys = {
    /** 客户端 → 服务端方向的密钥。 */
    requestKey: Buffer;
    /** 服务端 → 客户端方向的密钥。 */
    responseKey: Buffer;
    /** 预留的 MAC 密钥（当前未用于独立 MAC 头，保留以便未来扩展）。 */
    macKey: Buffer;
};
/** 客户端临时 P-256 密钥对；私钥只在内存中存活一个会话。 */
export declare class ClientKeyPair {
    private readonly ecdh;
    /** 65 字节未压缩公钥。 */
    readonly publicKey: Buffer;
    private constructor();
    /** 生成一对新的 P-256 临时密钥。 */
    static generate(): ClientKeyPair;
    /**
     * 与服务端临时公钥做 ECDH，得到 32 字节共享秘密。
     * @param serverPublicKey 服务端 65 字节未压缩公钥（已通过握手验签）。
     * @returns 32 字节共享秘密；曲线点非法时抛错。
     */
    sharedSecret(serverPublicKey: Buffer): Buffer;
    /** 公钥的 base64url 文本，用于握手上报。 */
    publicKeyBase64URL(): string;
}
/**
 * 由共享秘密派生方向隔离的三把密钥。
 *
 * 方向隔离是必须的：若请求与响应共用一把密钥，攻击者可以把服务端返回的密文当作请求回放
 * （反射攻击）；分成两把之后，用响应密钥加密的内容在请求方向无法通过认证。
 * @param sharedSecret ECDH 共享秘密。
 * @param requestSalt 服务端下发的一次性盐（base64url）。
 * @param clientId 客户端标识。
 * @param sessionId 会话 ID。
 * @returns 三把 32 字节密钥。
 */
export declare function deriveSessionKeys(sharedSecret: Buffer, requestSalt: string, clientId: string, sessionId: string): SessionKeys;
/**
 * 用 AES-256-GCM 密封数据。
 * @param key 32 字节密钥。
 * @param plaintext 明文字节。
 * @param aad 附加认证数据。
 * @returns `nonce(12) || ciphertext || tag(16)`。
 * @throws 明文超过协议上限时抛错。
 */
export declare function seal(key: Buffer, plaintext: Buffer, aad: string): Buffer;
/**
 * 解开 AES-256-GCM 密封数据。
 * @param key 32 字节密钥。
 * @param sealed 密封数据。
 * @param aad 附加认证数据。
 * @returns 明文字节；长度不合法、AAD 不匹配或认证失败时返回 null。
 */
export declare function open(key: Buffer, sealed: Buffer, aad: string): Buffer | null;
/**
 * 用内置的服务端长期 Ed25519 公钥验证握手签名。
 *
 * 这是整个方案的安全支点：验签通过才说明服务端临时公钥没被中间人替换。
 * 失败必须中止，绝不能「降级继续」。
 * @param payload 握手待签名文本。
 * @param signatureBase64URL base64url 签名。
 * @param publicKeyRaw 32 字节 Ed25519 原始公钥。
 * @returns 签名有效时返回 true。
 */
export declare function verifyHandshake(payload: string, signatureBase64URL: string, publicKeyRaw: Buffer): boolean;
