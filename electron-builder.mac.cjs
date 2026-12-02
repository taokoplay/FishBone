const { build } = require('./package.json')

/*
 * 直发 macOS 签名配置。
 * - 有 CSC_LINK（Developer ID p12）时启用 Hardened Runtime、entitlements 与签名；
 * - 同时有 Apple 公证凭据时启用 notarize；
 * - 没有证书时保持原来的未签名构建，便于本地和旧 CI 环境。
 */
const { identity: _identity, hardenedRuntime: _hardenedRuntime, ...mac } = build.mac
const signed = Boolean(process.env.CSC_LINK || process.env.CSC_NAME)
const notarize = signed && Boolean(process.env.APPLE_ID || process.env.APPLE_API_KEY)

module.exports = {
  ...build,
  mac: {
    ...mac,
    ...(signed ? {
      hardenedRuntime: true,
      entitlements: 'build/entitlements.mac.plist',
      entitlementsInherit: 'build/entitlements.mac.plist',
      notarize,
    } : {}),
  },
}
