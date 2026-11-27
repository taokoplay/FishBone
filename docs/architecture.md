# 架构说明

## 进程与分层

```text
┌─────────────────────────── Electron 主进程 ───────────────────────────┐
│  main.ts        窗口创建、app:// 协议、全部 IPC 通道                    │
│  db/            ProjectDatabase：SQLite 存储（可回退内存）              │
│  vault/         VaultService：Vault 绑定、文档读取、Obsidian 唤起        │
│  mcp/           McpService：Agent 变更预览与审批                        │
└───────────────────────────────────────────────────────────────────────┘
                    ▲ IPC（contextBridge 白名单）
┌───────────────────┴───────────────────────────────────────────────────┐
│  preload/preload.ts      把 IPC 封装成 window.desktopApi               │
│  shared/models.ts        数据模型（Project / Requirement / Bug / …）    │
│  shared/desktop-api.ts   API 合约类型                                   │
├───────────────────────────────────────────────────────────────────────┤
│  renderer/               React 应用                                     │
│    main.tsx              外壳、项目栏、任务/版本页面、弹窗编排            │
│    components/           Modal、Splitter、KnowledgePanel、GlobalSearch  │
│      common/ui.tsx       通用展示组件（图标、徽标、列表、两步删除）        │
│      knowledge/          知识库子模块：TreeView / Onboard / Lightbox /   │
│                          CreateEntryModal / icons / format / tree       │
│    styles.css            CSS 变量令牌（浅色/深色）与全部样式             │
└───────────────────────────────────────────────────────────────────────┘
```

渲染层不直接访问 Node API，全部通过 `window.desktopApi` 进入主进程。

## 数据模型（SQLite）

| 表 | 说明 | 关键字段 |
|---|---|---|
| `db_projects` | 项目 | `id`、`name`、`icon`、`directory`、`vaultRoot`、`types`(JSON)、`createTime`/`updateTime` |
| `db_requirements` | 需求 | `projectId`、`title`、`source`、`priority`、`status` |
| `db_bugs` | BUG | `projectId`、`title`、`severity`、`status` |
| `db_versions` | 版本 | `projectId`、`version`、`channel`(test/production)、`releaseAt` |

- 迁移：启动时 `ensureColumns()` 自动补齐新增列（`directory` / `types` / `vaultRoot`）。
- 去重：`dedupeDirectories()` 保证同一文件夹只被一个项目占用。
- 回退：SQLite 初始化失败（如原生模块 ABI 不匹配）时自动切换到内存存储并打印警告。

## IPC 通道

| 通道 | 作用 |
|---|---|
| `projects:list/create/update/delete/check-directory` | 项目 CRUD 与目录占用校验 |
| `requirements:list` / `bugs:list` / `versions:list` | 读取条目 |
| `vault:bind/unbind/list-known/obsidian-status` | Vault 绑定、已登记库列表、Obsidian 安装检测 |
| `vault:list-docs/list-folders/read/create-doc/create-folder` | 文档与目录读写（只读正文） |
| `vault:write-doc` | 保存 Markdown 正文（编辑模式） |
| `vault:import-asset` | 把拖入的图片/视频写入 Vault 的 `assets/` |
| `vault:trash` | 软删除文档或文件夹（移入 Vault 的 `.trash`） |
| `vault:reveal/open-obsidian` | 在访达 / Obsidian 中打开 |
| `vault:inspect/init-config/create-in-project` | 目录检查、初始化 Obsidian 配置、自动创建 Vault |
| `fs:*` | 目录创建、项目图标写入、项目配置文件写入、路径检查 |
| `app:storage/info/open-data-folder/reset-data/set-appearance/open-url` | 应用级信息与外观 |

## 媒体读取协议

预览图片与视频使用自定义协议 `fishbone-media://file?path=<绝对路径>`：

- 只允许读取所有项目的 Vault 根目录与项目文件夹内的文件，其余路径返回 403
- 支持 `Range` 请求（206 部分响应），视频可拖动进度条
- Content-Type 按扩展名推断，图片与常见视频格式均已覆盖
- HEIC/HEIF 浏览器无法解码：导入时用系统 `sips` 转成 JPEG 落盘；已有 `.heic` 文件在协议层按文件 mtime 缓存转码结果后返回 JPEG

## 关键设计取舍

**编辑只改 Markdown 源文件。** 编辑模式直接写回 Vault 中的 `.md` 文件，不做副本、不做数据库同步，
Obsidian 与其他工具看到的始终是同一份内容；拖入的媒体写入 `assets/`，文档里只保存相对路径。

**知识库只读正文（列表场景）。** 列表接口只返回元数据（路径、标题、大小、mtime），正文按需读取，
避免大库一次性读入全部内容。实测 888 篇文档的仓库可秒开。

**项目文件夹是唯一真相。** 数据库只保存项目文件夹路径，`.fishbone/project.json` 作为文件夹归属凭据；
换机或迁移目录后，凭该文件即可识别文件夹是否属于该项目。

**不复制用户文档。** 知识库始终使用原来的 Vault 目录，应用只读取，写入仅限「新建文档/文件夹」这类显式操作。

**主题走 CSS 变量。** 浅色/深色通过 `:root[data-theme='dark']` 覆盖令牌（背景、文字、分割线、图标色等），
组件不写死颜色。窗口原生材质（vibrancy）由主进程同步 `nativeTheme.themeSource`。

## 开发约定

- 提交前运行 `pnpm run typecheck` 与 `pnpm run build`
- 新增 IPC 需同时更新：`main.ts`、`preload.ts`、`shared/desktop-api.ts`
- 新增数据字段需在 `ensureColumns()` 中补迁移
