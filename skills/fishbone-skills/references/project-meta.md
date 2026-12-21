# 项目资料（meta）标准

`Project.meta` 是项目的常量资料（官网、下载地址、包名、仓库…），不是需求/BUG 正文，也不是项目记忆。`list_projects` 与 `get_project_context` 的 `project.meta` 都能读；编辑入口是「编辑项目 → 扩展信息」。`update_project` 的 `meta` 是**整体替换**：先读现有 `meta`，把新字段合并进去再传，否则会清掉别的键或分组。`create_project` 也可以直接带 `meta`。

## 形状

- 普通字段是字符串；分组是「字段名 → 字符串键值」的**一层**对象，不能两层。分组行名不是规范键，可以按渠道 / 模块起名。
- **单值用字符串；两个及以上同类值，用同名字段建一个分组。** 例如只有一个 App Store 链接就 `"下载地址": "https://…"`；有 App Store + TestFlight 就 `"下载地址": { "App Store": "…", "TestFlight": "…" }`。
- 一个值只放一条信息；链接用完整 URL；空值 / 空键不保存，`{}` 清空。
- 只放公开的项目常量：不放 Access Key、Secret、Token、密码，不放本机绝对路径（`gitRepos` 已单独记本机仓库），不放长说明（用项目记忆 / 知识库）。
- `Project.languages` 是 App Store 本地化语言（zh-Hans 是原文、空值兜底 en-US），**不要抄进 meta**。

## 规范字段

| 字段 | 值 | 适用 | 要求 |
|---|---|---|---|
| `英文名称` | 对外统一的英文产品名 | 全部 | 对外 App / SDK / Web 必填 |
| `官网` | URL | 全部 | 对外项目建议 |
| `Git 仓库` | URL；多仓时同名分组 | 有仓库地址的项目 | 有就填；不写本机路径 |
| `下载地址` | URL；多渠道时同名分组 | App / 客户端 | 对外 App 必填（至少一条）；SDK、Skills 不需要 |
| `访问地址` | URL；多环境时同名分组 | Web | 对外 Web 必填 |
| `文档` | URL；多文档时同名分组 | 全部，SDK / Skills 重点 | 对外 SDK / Skills 必填 |
| `Bundle ID` | 文本，如 `com.example.app` | Apple App | Apple App 必填 |
| `包名` | 文本；多包管理器时同名分组 | Android / 鸿蒙 App、SDK | 必填；SDK 可按 SPM / CocoaPods / npm / Maven 分行 |
| `AppID` | 文本，如 `wx…` | 微信小程序 | 必填 |
| `入口` | URL；多入口时同名分组 | 微信小程序 | 必填（替代下载地址） |
| `安装地址` | URL；多来源时同名分组 | Skills | 必填 |
| `适配宿主` | 文本；多宿主时同名分组 | Skills | 建议 |

## 按支持设备（types）

`types` 多选时取并集。**SDK / Skills 优先**：它们常同时勾 iOS / Mac 桌面端，那是支持平台，不代表要填 App Store 下载地址。

| types | 形态 | 对外发布时至少要有 |
|---|---|---|
| iOS / iPadOS / Apple Watch | Apple App | `英文名称`、`Bundle ID`、`下载地址`、`Git 仓库`(有则) |
| 安卓 APP / 安卓桌面端 | Android App | `英文名称`、`包名`、`下载地址`、`Git 仓库`(有则) |
| 鸿蒙 APP | 鸿蒙 App | `英文名称`、`包名`、`下载地址`、`Git 仓库`(有则) |
| Mac 桌面端 | 桌面端 | `英文名称`、`下载地址`、`Git 仓库`(有则)；App Store 应用再加 `Bundle ID` |
| Windows 桌面端 / Linux | 桌面端 | `英文名称`、`下载地址`、`Git 仓库`(有则) |
| 微信小程序 | 小程序 | `英文名称`、`AppID`、`入口`、`Git 仓库`(有则) |
| Web | Web | `英文名称`、`访问地址`、`Git 仓库`(有则)；建议 `文档` |
| SDK | SDK | `英文名称`、`包名`、`文档`、`Git 仓库`(有则) |
| Skills | Skills | `英文名称`、`安装地址`、`文档`、`Git 仓库`(有则)；建议 `适配宿主` |

没发布或暂缺时不写占位符（不要写「暂无」）；客户端会显示「待补」。

## 示例：多渠道 App

```json
{
  "英文名称": "My App",
  "官网": "https://myapp.example",
  "Bundle ID": "com.example.myapp",
  "包名": "com.example.myapp",
  "下载地址": {
    "App Store": "https://apps.apple.com/app/id0000000000",
    "TestFlight": "https://testflight.apple.com/join/xxxx",
    "Google Play": "https://play.google.com/store/apps/details?id=com.example.myapp"
  },
  "Git 仓库": {
    "iOS": "https://github.com/example/my-app-ios",
    "Android": "https://github.com/example/my-app-android"
  },
  "文档": "https://myapp.example/docs"
}
```

## 怎么改

1. 先 `list_projects` 或 `get_project_context` 拿到目标项目现有的 `meta`（含分组）。
2. 只补缺的字段；不要换同义键。多个同类值就用同名字段做分组。
3. `update_project({ project, meta: 合并后的整份 })`，再 `get_project_context` 回读核对。
4. 新建项目可直接 `create_project({ name, types, meta })`。
