const fs = require('node:fs');
const path = require('node:path');
const { build } = require('./package.json');

// App Store Connect 分发 Profile：默认放 build/embedded.provisionprofile（已 gitignore），也可用环境变量指定
const profile = process.env.MAS_PROVISIONING_PROFILE || path.join(__dirname, 'build', 'embedded.provisionprofile');
if (!fs.existsSync(profile)) {
  throw new Error(
    `找不到 MAS 分发 Profile：${profile}。请在 Apple Developer 后台为 com.fishbone.desktop 创建 App Store Connect 类型 Profile，` +
      '下载后放到该路径，或用 MAS_PROVISIONING_PROFILE 指向 .mobileprovision 文件。',
  );
}

// Share the app payload, but select MAS Electron and signing options independently.
module.exports = {
  appId: build.appId,
  productName: build.productName,
  copyright: build.copyright,
  directories: { ...build.directories, output: 'release/mas-store' },
  electronDownload: build.electronDownload,
  files: build.files,
  asar: build.asar,
  asarUnpack: build.asarUnpack,
  // Windows 包为了 MCP 的 Node 入口打开了 runAsNode；MAS 必须显式关掉
  electronFuses: { ...build.electronFuses, runAsNode: false },
  forceCodeSigning: true,
  mac: {
    target: ['mas'],
    icon: build.mac.icon,
    category: build.mac.category,
    notarize: false,
  },
  mas: {
    type: 'distribution',
    // Builder matches this qualifier against BOTH the app and installer certificates.
    identity: '2PX9496FD6',
    provisioningProfile: path.resolve(profile),
    entitlements: 'build/entitlements.mas.plist',
    entitlementsInherit: 'build/entitlements.mas.inherit.plist',
    artifactName: '${productName}-${version}-mas-${arch}.${ext}',
  },
};
