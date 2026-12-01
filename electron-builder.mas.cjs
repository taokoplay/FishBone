const fs = require('node:fs');
const path = require('node:path');
const { build } = require('./package.json');

const profile = process.env.MAS_PROVISIONING_PROFILE;
if (!profile || !fs.statSync(profile, { throwIfNoEntry: false })?.isFile()) {
  throw new Error('Set MAS_PROVISIONING_PROFILE to the local macOS App Store distribution profile for com.fishbone.desktop.');
}

// Share the app payload, but select MAS Electron and signing options independently.
module.exports = {
  appId: build.appId,
  productName: build.productName,
  copyright: build.copyright,
  directories: { ...build.directories, output: 'release/mas-store' },
  files: build.files,
  asar: build.asar,
  asarUnpack: build.asarUnpack,
  electronFuses: build.electronFuses,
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
