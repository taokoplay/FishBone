# vendor/taokoplay-sdk-node

`@taokoplay/sdk-node` 的**预编译副本**，只给 CI 用。源码与真身在同级目录
`../TaokoPlay-SDK/TaokoPlay-Node-SDK`（Gitee 私有仓库 `kuangtao/taoko-play-node-sdk`），
本地开发时 `package.json` 仍然指向那个目录，不走这里。

## 为什么要入库

桌面端 `package.json` 里是 `"@taokoplay/sdk-node": "file:../TaokoPlay-SDK/TaokoPlay-Node-SDK"`，
路径在仓库外面。GitHub Actions 只 checkout 本仓库，干净环境里没有这个包，
而 Gitee 仓库是私有的（匿名 clone 返回 401），CI 无法直接拉取。

这里放的是 **v0.1.0 编译产物**（`npm run build` 之后的 `dist/`），也就是最终会被打进
FishBone 安装包里的那份代码，不额外暴露源码。CI 把它复制到
`$RUNNER_WORKSPACE/TaokoPlay-SDK/TaokoPlay-Node-SDK`，再生成完整性清单，然后正常 `pnpm install`。

## 怎么更新

SDK 发新版时，在 SDK 仓库对应的 tag 上重新编译并替换：

```bash
cd ../TaokoPlay-SDK/TaokoPlay-Node-SDK
git checkout v0.1.0            # 换成要同步的 tag
npm install && npm run build
cp package.json ../../FishBone/desktop-client/vendor/taokoplay-sdk-node/
rm -rf ../../FishBone/desktop-client/vendor/taokoplay-sdk-node/dist
cp -R dist ../../FishBone/desktop-client/vendor/taokoplay-sdk-node/
cp scripts/write-integrity-manifest.mjs ../../FishBone/desktop-client/vendor/taokoplay-sdk-node/scripts/
```

换完记得同步 `desktop-client/package.json` 里 SDK 的版本说明（如果有人读），
并跑一次 `pnpm build` 确认主进程能编译。

> `dist/integrity-manifest.json` 不入库：CI 在每次构建时用
> `scripts/write-integrity-manifest.mjs` 现场生成，避免把旧时间戳的清单带进安装包。
