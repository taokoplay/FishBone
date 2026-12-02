# FishBone 上架 Mac App Store 手册

适用版本：desktop-client 0.1.x，Electron 39.8.10，electron-builder 26.18.0，团队 `xutao yu (2PX9496FD6)`，Bundle ID `com.fishbone.desktop`。
更新：2026-12-01。

## 1. 现状一览

| 环节 | 状态 | 说明 |
| --- | --- | --- |
| MAS 打包配置 | ✅ 已就位 | `electron-builder.mas.cjs` + `build/entitlements.mas*.plist` + `pnpm pack:mas` / `pack:mas:x64` |
| Electron fuses | ✅ 已就位 | 干跑验证 RunAsNode / NodeOptions / CliInspect 关闭，AsarIntegrity + OnlyLoadAppFromAsar 开启 |
| 沙箱代码适配 | ✅ 已做 | `src/main/sandbox-bookmarks.ts`：用户选过的目录以 security-scoped bookmark 持久化并在启动时恢复；MAS 下跳过写 Obsidian 全局配置与 pgrep/ps |
| Apple Distribution 证书 | ✅ 钥匙串已有 | `Apple Distribution: xutao yu (2PX9496FD6)`，electron-builder 用它签 .app |
| Mac Installer Distribution 证书 | ⬜ 缺 | electron-builder 26.18 打 .pkg **只认** `3rd Party Mac Developer Installer`，没有它会在签完 .app 后报 `Cannot find valid "3rd Party Mac Developer Installer" identity` |
| App ID / 分发 Profile | ⬜ 缺 | 钥匙串与 Xcode 里都没有 `com.fishbone.desktop` 的 Profile |
| App Store Connect 应用档案 | ⬜ 缺 | 名称、截图、隐私政策 URL 等 |
| 本机直连 GitHub | ⚠️ 超时 | 已在 `desktop-client/.npmrc` 配 `electron_mirror` 走 npmmirror，Electron mas 包可正常拉取 |

## 2. Apple 开发者后台三件事（一次性）

入口：<https://developer.apple.com/account>，登录 83125654@qq.com，团队选 **xutao yu (2PX9496FD6)**。

1. **Identifiers → + → App IDs → App**
   - Description：`FishBone`；Bundle ID：Explicit `com.fishbone.desktop`；Platforms 勾 **macOS**。
   - Capabilities 不用勾（App Sandbox 由 entitlements 声明，分发 Profile 会自带）。
2. **Certificates → +**
   - 要让 `pnpm pack:mas` 一步到底：选 **Mac Installer Distribution**（生成 `3rd Party Mac Developer Installer`）。最省事的做法是 Xcode → Settings → Accounts → 选 Apple ID → 选团队 2PX9496FD6 → Manage Certificates… → + → Mac Installer Distribution，会自动生成并装进钥匙串。
   - 签 .app 用的 `Apple Distribution` 已有，不用再建；若想用老式 `3rd Party Mac Developer Application` 也可以，electron-builder 两种都认。
3. **Profiles → + → Distribution → App Store Connect**
   - App ID 选 `com.fishbone.desktop`，Certificate 选 `Apple Distribution`，名称 `FishBone MAS Distribution`。
   - 下载 `.mobileprovision`，改名为 **`embedded.provisionprofile`** 放到 `desktop-client/build/`（已 gitignore；或用 `MAS_PROVISIONING_PROFILE=/path/to/file` 指过去）。

## 3. 本地打包

```bash
cd desktop-client
~/Library/pnpm/.tools/pnpm/12.8.1/bin/pnpm pack:mas          # Apple Silicon
~/Library/pnpm/.tools/pnpm/12.8.1/bin/pnpm pack:mas:x64      # Intel（可选，两个都传 ASC 会合成 Universal）
```

- 产物：`release/mas-store/FishBone-<version>-mas-<arch>.pkg`。
- 第一次签名会弹 **「codesign 想访问钥匙串中的密钥」**，点 **始终允许**，否则会卡住。
- 上传前自检（必做）：

```bash
APP=release/mas-store/mas-arm64/FishBone.app
codesign --verify --deep --strict "$APP" && codesign -d --entitlements :- "$APP" | plutil -p -
# 期望看到 app-sandbox=true、network.client=true、files.user-selected.read-write=true、files.bookmarks.app-scope=true
codesign -d --entitlements :- "$APP" | grep -c application-identifier   # 应 ≥1：来自嵌入的 Profile
security cms -D -i "$APP/Contents/embedded.provisionprofile" | plutil -extract Entitlements.application-identifier raw -  # 应为 2PX9496FD6.com.fishbone.desktop
```

> **不要用 `open` 自检分发包。** App Store 分发 Profile（Production）签出的沙箱包本机启动会被 AMFI 拒绝：
> `Disallowing com.fishbone.desktop because no eligible provisioning profiles found` / `Only Development Provisioning Profiles can be installed`，
> 表现为 `open` 报 `RBSRequestErrorDomain Code=5 / POSIX 163`。这是 Apple 的设计：Production Profile 只能经 App Store 安装。
> 2026-12-01 实测，签名链/entitlements/Profile 全部正确时也一样。
> 要在本机跑沙箱包做功能冒烟，用 `mas-dev` + Development Profile（见第 3b 节）；或直接上传后用 TestFlight 装到本机验证。

### 3b. 本地冒烟包（可选，mas-dev）

需要另一个 **macOS App Development** Profile（Profiles → + → macOS App Development，App ID 同样选 com.fishbone.desktop，勾上本机），
保存为 `build/embedded-dev.provisionprofile`，然后：

```bash
MAS_PROVISIONING_PROFILE=build/embedded-dev.provisionprofile \
  pnpm exec electron-builder --config electron-builder.mas.cjs --mac mas-dev --arm64 --publish never \
  -c.mas.type=development -c.mas.identity=null
```

`mas-dev` 产物不生成 .pkg，直接 `open release/mas-store/mas-dev-arm64/FishBone.app` 跑功能（目录选择、Vault、宠物、MCP）。Development Profile 的包可以本机启动，但**不能上传** App Store Connect。

> 干跑经验：ad-hoc 签名（没有 Profile、没有 application-identifier）的沙包包会在启动时报
> `FATAL mach_port_rendezvous_mac.cc ... bootstrap_check_in ... Permission denied` 并 SIGTRAP；这同样不能作为 MAS 可用与否的判据。

## 4. 上传到 App Store Connect

任选其一：
- **Transporter**（已装在 /Applications）：把 `.pkg` 拖进去 → Deliver。
- 命令行：`xcrun altool --upload-app --type macos -f release/mas-store/FishBone-0.1.0-mas-arm64.pkg --apiKey <KEY_ID> --apiIssuer <ISSUER_ID>`（密钥在 App Store Connect → Users and Access → Integrations → App Store Connect API 生成）。

上传后 5–15 分钟处理，然后在 App Store Connect → FishBone → Test Flight / App Store 构建版本里能看到。

## 5. App Store Connect 应用档案清单

入口：<https://appstoreconnect.apple.com> → 我的 App → + → 新建 App → 平台 **macOS**。

| 项 | 填什么 | 备注 |
| --- | --- | --- |
| 名称 | `FishBone` | 商店全局唯一；被占就用 `FishBone · 项目管理工作台` 之类 |
| 主要语言 | 简体中文 | |
| Bundle ID | `com.fishbone.desktop` | 来自第 2 步注册的 App ID |
| SKU | `fishbone-desktop` | 内部标识，不公开 |
| 类别 | 工具 / 效率（Productivity） | 与 `build.mac.category` 一致 |
| 价格 | 免费 | |
| 年龄分级 | 按问卷填，无敏感内容选最低档 | |
| 隐私政策 URL | **必填**，需公网可访问 | 没有的话先用 GitHub Pages / Gitee Pages 放一页 |
| 隐私标签（App 隐私） | 数据"未收集"或按 TaokoPlay 登录实际填写 | 本地 SQLite 不算收集；登录上报的账号信息要如实声明 |
| 支持 URL / 营销 URL | 可用 GitHub 仓库页 | 支持 URL 必填 |
| 截图 | macOS 至少一组：1280×800 / 1440×900 / 2560×1600 / 2880×1800 | `docs/screenshots/` 已有素材可直接用 |
| 描述 / 关键词 / 推广文本 | 中文 | |
| 版本 → 构建版本 | 选刚上传的 pkg | 加构建版本 → 存储并提交审核 |

审核注意事项：
- 2.4.5 沙箱：已启用 App Sandbox，无自动更新（MAS 不允许 Squirrel.Mac）；设置页在 MAS 下不渲染「更新」模块。
- 若登录不是使用核心功能的必要条件，在 App 审核信息里写明「无需登录即可使用全部功能」，并说明 TaokoPlay 账号为自家账号体系（非第三方登录，不触发 4.8 Sign in with Apple）。
- 5.1.1：若 App 内提供注册账号，需要同时提供删号入口；只做登录则一般不要求。

## 6. 沙箱下与直接分发版的差异（已知、可接受）

- **项目目录 / Vault**：首次通过对话框选择的目录权限只在当次有效；已改为持久化 security-scoped bookmark 并在启动时恢复。目录被移动后需要重新绑定一次。
- **Obsidian**：MAS 下 `appData` 指向应用容器，无法替 Obsidian 登记新库；新建的库请在 Obsidian 里「打开文件夹作为库」一次，之后 `obsidian://open` 正常。检测安装走 `mdfind` + `/Applications/Obsidian.app`，不再依赖 `pgrep/ps`。
- **默认存储目录**：MAS 未显式配置时，`文档` 解析到沙箱容器内（用户看不见、Obsidian 也读不到）。因此首次用默认目录新建项目会先弹目录选择器，把选中的位置保存为默认存储目录 + bookmark，之后不再打断；设置里「修改默认存储目录」走同一条授权路径。
- **"比 Obsidian 进程更新需重启"的提示**在 MAS 下不会出现。
- 本地数据库、附件、宠物与 TaokoPlay 登录数据都在容器内，与直接分发版（`~/Library/Application Support/FishBone`）**互不可见**，迁移时手动拷贝 `fishbone.sqlite`。

## 7. 排障速查

| 现象 | 处理 |
| --- | --- |
| `找不到 MAS 分发 Profile` | 把 Profile 放到 `build/embedded.provisionprofile` 或设 `MAS_PROVISIONING_PROFILE` |
| `Cannot find valid "3rd Party Mac Developer Installer" identity` | 见第 2 步第 2 点；此时 .app 已签好，也可手动 `productbuild --sign "Apple Distribution: xutao yu (2PX9496FD6)" --component release/mas-store/mas-arm64/FishBone.app /Applications FishBone.pkg` |
| 打包卡在 `signing` 不动 | 钥匙串弹窗在等「始终允许」 |
| Electron 下载超时 | `.npmrc` 已配 npmmirror；仍失败可 `ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/` 显式指定 |
| 上传后被拒：`Invalid signature / entitlements` | 检查 Profile 的 App ID 是否 `com.fishbone.desktop` 且平台为 macOS；entitlements 不能多于 Profile 允许的范围 |
| `open` 报 `RBSRequestErrorDomain Code=5 / POSIX 163` | 正常：App Store 分发 Profile 的包本机不能跑（见第 3 节）。用 mas-dev 打冒烟包或走 TestFlight |
| mas-dev 包启动秒退 | 看 `~/Library/Logs/DiagnosticReports/FishBone-*.ips` 与 `log show --last 2m --predicate 'process == "kernel" AND eventMessage CONTAINS "FishBone"'` 里的 Sandbox deny |
