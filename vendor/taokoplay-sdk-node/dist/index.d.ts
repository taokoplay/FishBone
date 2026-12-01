/**
 * @taokoplay/sdk-node — TaokoPlay 开放接口 Node/Electron SDK
 *
 * 普通 Electron 接入请从 `@taokoplay/sdk-node/electron` 导入 `createClient`；
 * 纯 Node（CLI、脚本）可直接使用本入口的 `TaokoPlayClient`。
 */
export { TaokoPlayClient, SDK_VERSION, SDK_PLATFORM } from "./client.js";
export type { TaokoPlayClientOptions } from "./client.js";
export { TaokoPlayConfiguration, SDKLogger, DEFAULT_BASE_URL } from "./config.js";
export type { TaokoPlayConfigurationOptions, TaokoPlayLogLevel, TaokoPlayLogEntry, TaokoPlayLogEvent, TaokoPlayLogEndpoint, TaokoPlayLogHandler } from "./config.js";
export { TaokoPlayError, RetryableServiceError, normalizeError } from "./errors.js";
export type { TaokoPlayErrorCode, TaokoPlayErrorOptions } from "./errors.js";
export { FetchTransport, MemoryTransport, parseEnvelope, envelopeToError, readRetryAfter } from "./transport.js";
export type { HTTPTransport, HTTPRequest, HTTPResponse, ResponseEnvelope } from "./transport.js";
export { collectClientInfo, DeviceIdentifier, platformName, CLIENT_INFO_FIELDS } from "./device.js";
export type { ClientInfo, AppVersionInfo } from "./device.js";
export { FileLoginPersistence, MemoryLoginPersistence, LoginCoordinator, createLoginEvent, formatCanonicalUTC, beijingDate, isValidEvent, LOGIN_EVENT_PATH } from "./login.js";
export type { LoginEvent, LoginReceipt, LoginStatus, LoginSender, LoginPersistence, LoginAcknowledgement } from "./login.js";
export type { ArticleSummary, ArticleDetail, ArticlePage, Pagination, ProductType, ProductPlatform, OtherProduct, OtherProductsPage, MessageReceipt } from "./models.js";
export { runIntegrityCheck, loadIntegrityManifest, verifySelfIntegrity, detectDebugger, detectAbnormalFlags, detectAsarIntegrityEnforced, generateIntegrityNonce, integrityFlagsForReport, integrityError, INTEGRITY_MANIFEST_FILE } from "./integrity.js";
export type { IntegrityReport, IntegrityFlag } from "./integrity.js";
export { V2_PROTOCOL_LABEL, V2_KEY_INFO_PREFIX, V2_SESSION_TTL_MS, V2_RENEW_BEFORE_MS, V2_GCM_NONCE_BYTES, V2_GCM_TAG_BYTES, V2_SEALED_MAX_BYTES, V2_PUBLIC_KEY_BYTES, V2_KEY_BLOCK_BYTES, V2_KEY_BYTES, buildKeyInfo, buildRequestAad, buildResponseAad, buildHandshakeSignaturePayload, generateNonce, encodePublicKey, parseServerPublicKey, isProductionServer, isLoopbackServer } from "./protocol.js";
export { ClientKeyPair, deriveSessionKeys, seal, open, verifyHandshake } from "./crypto.js";
export type { SessionKeys } from "./crypto.js";
