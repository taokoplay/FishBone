import { createCipheriv, createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";
import { V2_GCM_NONCE_BYTES, V2_GCM_TAG_BYTES, V2_KEY_BLOCK_BYTES, V2_KEY_BYTES, V2_PUBLIC_KEY_BYTES, V2_SEALED_MAX_BYTES, buildKeyInfo } from "./protocol.js";
/** 客户端临时 P-256 密钥对；私钥只在内存中存活一个会话。 */
export class ClientKeyPair {
    ecdh;
    /** 65 字节未压缩公钥。 */
    publicKey;
    constructor(ecdh, publicKey) {
        this.ecdh = ecdh;
        this.publicKey = publicKey;
    }
    /** 生成一对新的 P-256 临时密钥。 */
    static generate() {
        const ecdh = createECDH("prime256v1");
        ecdh.generateKeys();
        return new ClientKeyPair(ecdh, ecdh.getPublicKey());
    }
    /**
     * 与服务端临时公钥做 ECDH，得到 32 字节共享秘密。
     * @param serverPublicKey 服务端 65 字节未压缩公钥（已通过握手验签）。
     * @returns 32 字节共享秘密；曲线点非法时抛错。
     */
    sharedSecret(serverPublicKey) {
        if (serverPublicKey.length !== V2_PUBLIC_KEY_BYTES || serverPublicKey[0] !== 0x04) {
            throw new Error("server public key must be a 65-byte uncompressed P-256 point");
        }
        return this.ecdh.computeSecret(serverPublicKey);
    }
    /** 公钥的 base64url 文本，用于握手上报。 */
    publicKeyBase64URL() {
        return this.publicKey.toString("base64url");
    }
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
export function deriveSessionKeys(sharedSecret, requestSalt, clientId, sessionId) {
    const block = Buffer.from(hkdfSync("sha256", sharedSecret, Buffer.from(requestSalt, "base64url"), Buffer.from(buildKeyInfo(clientId, sessionId), "utf8"), V2_KEY_BLOCK_BYTES));
    return {
        requestKey: block.subarray(0, V2_KEY_BYTES),
        responseKey: block.subarray(V2_KEY_BYTES, V2_KEY_BYTES * 2),
        macKey: block.subarray(V2_KEY_BYTES * 2, V2_KEY_BYTES * 3)
    };
}
/**
 * 用 AES-256-GCM 密封数据。
 * @param key 32 字节密钥。
 * @param plaintext 明文字节。
 * @param aad 附加认证数据。
 * @returns `nonce(12) || ciphertext || tag(16)`。
 * @throws 明文超过协议上限时抛错。
 */
export function seal(key, plaintext, aad) {
    if (plaintext.length > V2_SEALED_MAX_BYTES) {
        throw new Error(`plaintext exceeds ${V2_SEALED_MAX_BYTES} bytes`);
    }
    // nonce 每条消息独立随机；AES-GCM 下重用 nonce 会直接摧毁安全性。
    const nonce = randomBytes(V2_GCM_NONCE_BYTES);
    const cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(Buffer.from(aad, "utf8"));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]);
}
/**
 * 解开 AES-256-GCM 密封数据。
 * @param key 32 字节密钥。
 * @param sealed 密封数据。
 * @param aad 附加认证数据。
 * @returns 明文字节；长度不合法、AAD 不匹配或认证失败时返回 null。
 */
export function open(key, sealed, aad) {
    const minimum = V2_GCM_NONCE_BYTES + V2_GCM_TAG_BYTES;
    if (sealed.length < minimum || sealed.length > V2_SEALED_MAX_BYTES + minimum)
        return null;
    const nonce = sealed.subarray(0, V2_GCM_NONCE_BYTES);
    const tag = sealed.subarray(sealed.length - V2_GCM_TAG_BYTES);
    const ciphertext = sealed.subarray(V2_GCM_NONCE_BYTES, sealed.length - V2_GCM_TAG_BYTES);
    try {
        const decipher = createDecipheriv("aes-256-gcm", key, nonce);
        decipher.setAAD(Buffer.from(aad, "utf8"));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    }
    catch {
        return null;
    }
}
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
export function verifyHandshake(payload, signatureBase64URL, publicKeyRaw) {
    if (publicKeyRaw.length !== V2_KEY_BYTES)
        return false;
    let signature;
    try {
        signature = Buffer.from(signatureBase64URL, "base64url");
    }
    catch {
        return false;
    }
    if (signature.length !== 64)
        return false;
    try {
        // Node 的 Ed25519 验签需要 KeyObject；这里用 JWK 形式包装 32 字节原始公钥。
        const keyObject = createPublicKeyRawEd25519(publicKeyRaw);
        return verify(null, Buffer.from(payload, "utf8"), keyObject, signature);
    }
    catch {
        return false;
    }
}
/**
 * 把 32 字节 Ed25519 原始公钥包装成 Node KeyObject。
 * @param raw 32 字节原始公钥。
 * @returns 可用于验签的 KeyObject。
 */
function createPublicKeyRawEd25519(raw) {
    return createPublicKey({
        key: {
            kty: "OKP",
            crv: "Ed25519",
            x: raw.toString("base64url")
        },
        format: "jwk"
    });
}
