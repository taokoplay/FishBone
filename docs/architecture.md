# 架构说明

## 进程与分层

```text
┌─────────────────────────── Electron 主进程 ───────────────────────────┐
│  main.ts        窗口创建、app:// 协议、全部 IPC 通道                    │
│  db/            ProjectDatabase：SQLite 存储（可回退内存）              │
│  vault/         VaultService：Vault 绑定、文档读取、Obsidian 唤起        │
│  tasks/         TaskService + task-fields：任务写入编排与字段校验        │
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
| `db_vault_permissions` | 知识库 MCP 访问限制 | `projectId`+`path` 主键、`kind`(file/dir)、`denyRead`/`denyWrite`、`vaultRoot` 快照 |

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
| `vault:preview-url` | 为 HTML 生成 `fishbone-preview://` 网页预览 URL |
| `vault:write-doc` | 保存 Markdown 正文（编辑模式） |
| `vault:import-asset` | 把拖入的图片/视频写入 Vault 的 `assets/` |
| `vault:trash` | 软删除文档或文件夹（移入 Vault 的 `.trash`） |
| `vault:reveal/open-obsidian` | 在访达 / Obsidian 中打开 |
| `vault:permissions/set-permission/clear-permission` | 知识库 MCP 访问锁的读取与开关 |
| `vault:inspect/init-config/create-in-project` | 目录检查、初始化 Obsidian 配置、自动创建 Vault |
| `fs:*` | 目录创建、项目图标写入、项目配置文件写入、路径检查 |
| `app:storage/info/open-data-folder/reset-data/set-appearance/open-url` | 应用级信息与外观 |

## 媒体读取协议

预览图片与视频使用自定义协议 `fishbone-media://file?path=<绝对路径>`：

- 只允许读取所有项目的 Vault 根目录与项目文件夹内的文件，其余路径返回 403
- 支持 `Range` 请求（206 部分响应），视频可拖动进度条
- Content-Type 按扩展名推断，图片与常见视频格式均已覆盖
- HEIC/HEIF 浏览器无法解码：导入时用系统 `sips` 转成 JPEG 落盘；已有 `.heic` 文件在协议层按文件 mtime 缓存转码结果后返回 JPEG

## HTML 网页预览协议

HTML 网页模式使用 `fishbone-preview://<token>/<vault 相对路径>`：

- token 由主进程随机生成并只存在内存，映射到 Vault 根；渲染层只拿 URL，不拿绝对路径
- 保留目录层级，页面里的 `./style.css`、`../assets/logo.svg`、`/favicon.ico` 都按 Vault 根解析；目录请求回退到 `index.html`
- MIME 覆盖 HTML / CSS / JS / 图片 / 字体 / 音视频 / JSON / XML 等；资源响应带 `Access-Control-Allow-Origin: *`
- iframe 使用空 `sandbox`（无 allow-scripts），HTML 响应再加 CSP：`script-src 'none'`、`object-src 'none'`、`frame-src 'none'`、`form-action 'none'`
- 路径越界返回 403，未知 token 返回 404；只读，不回写文件
- `.html` / `.htm` / `.xhtml` 默认网页模式，可切回源码；其余源码文件仍走只读高亮；page 预览组件在 `renderer/components/knowledge/page-previews.tsx` 按文件类型 id 注册
- 脚本禁用意味着依赖 JS 渲染的页面只能看到静态骨架；需要真实运行请用默认浏览器打开

## PDF / Office 预览

- PDF 复用 `fishbone-preview://`，由 Chromium 内置 PDF 阅读器渲染；窗口开启 `webPreferences.plugins`，协议支持 `Range`（206）以正常翻页
- `.docx` / `.xlsx` / `.xls` / `.pptx` 声明为 `kind: 'other'` + `preview: 'page'` + `source: false`：不经过文本阅读器，阅读区只保存路径元数据，page 组件通过 URL fetch 原始字节
- 渲染库按需加载：`docx-preview`、`xlsx`（SheetJS）、`pptx-preview`；Office 文件超过 50 MB（PPT 80 MB）提示用默认应用打开
- 旧版二进制 `.doc` / `.ppt` 未注册预览，仍交给系统默认应用
- PDF/Office 组件在 `renderer/components/knowledge/page-previews.tsx` 注册；新增同类格式只需要补一个 page 组件和 file-types 描述符

## 关键设计取舍

**编辑只改 Markdown 源文件。** 编辑模式直接写回 Vault 中的 `.md` 文件，不做副本、不做数据库同步，
Obsidian 与其他工具看到的始终是同一份内容；拖入的媒体写入 `assets/`，文档里只保存相对路径。

**知识库只读正文（列表场景）。** 列表接口只返回元数据（路径、标题、大小、mtime），正文按需读取，
避免大库一次性读入全部内容。实测 888 篇文档的仓库可秒开。

**纯文本 / 源码只读预览。** 配置文件（YAML / JSON / TOML / INI / XML）与源码
（Swift、HTML / CSS、JS / TS、Python、Shell、SQL、C-like 等）由 `shared/file-types.ts` 注册表决定种类与默认视图，
`shared/text-highlight/` 按语言拆模块做高亮，在应用内按行只读预览：行号、按语言语法高亮
（关键字、类型、字符串、数字、注释；YAML/JSON 额外识别键、布尔、锚点/标签），
块注释与多行字符串会跨行保持状态。配色由 `--syntax-*` 主题令牌控制，浅色/深色各一套。
HTML 另有网页模式（见上一节），源码模式仍可切换。
不提供内置编辑，删除、打开位置、复制路径等操作与普通文件一致。超过 2 MB 不读取正文，超过 3000 行只渲染前面部分，
两种情况都引导用默认应用打开；图片、视频与其他文件不会进入阅读区。高亮是轻量词法着色，不做完整语法解析。

**项目文件夹是唯一真相。** 数据库只保存项目文件夹路径，`.fishbone/project.json` 作为文件夹归属凭据；
换机或迁移目录后，凭该文件即可识别文件夹是否属于该项目。

**不复制用户文档。** 知识库始终使用原来的 Vault 目录，应用只读取，写入仅限「新建文档/文件夹」这类显式操作。

**主题走 CSS 变量。** 浅色/深色通过 `:root[data-theme='dark']` 覆盖令牌（背景、文字、分割线、图标色等），
组件不写死颜色。窗口原生材质（vibrancy）由主进程同步 `nativeTheme.themeSource`。

**窗口顶栏按平台处理。** macOS 用 `titleBarStyle: 'hiddenInset'` + 交通灯内嵌；Windows / Linux 隐藏原生标题栏
（`titleBarStyle: 'hidden'`），由应用顶栏充当标题栏，系统窗口按钮通过 `titleBarOverlay` 画在标题栏区域（40px 高、
颜色跟随主题）。渲染层从 `desktopApi.platform` 写入 `data-platform`，并在 Windows / Linux 下用
`navigator.windowControlsOverlay.getTitlebarAreaRect()` 读取窗口按钮的实际占位，写成 `--wco-left` / `--wco-right`：
CSS 据此去掉 macOS 交通灯的 84px 左留白（改为 16px）、预留按钮区，并让标题始终对齐内容区；抽屉标签的最大宽度
同步扣除按钮区，避免 ✕ 被盖住。Linux 桌面环境把按钮放左侧时也能正确避开。

**Windows 11 窗口材质。** Windows 11 22H2（build 22621）起可选 `backgroundMaterial: 'mica' | 'acrylic'`（设置 → 外观 →
窗口材质，默认 Mica）。启用时窗口底色改为 `#00000000`、标题栏 overlay 也透明，让 DWM 材质透出；渲染层写
`data-material`，CSS 恢复「app 底板 + 二级菜单」的半透明玻璃分层；关闭或系统不支持时回退到实色分层。
材质值存在 `settings.json`（`windowMaterial`），运行时用 `win.setBackgroundMaterial` 即时切换。

**MCP 不写 SQL。** 所有工具都调用 `ProjectDatabase` 的公开方法（数据访问层，SQL 只在 `SqliteStorage` / `MemoryStorage`
里），知识库走 `VaultService`，权限锁走 `VaultPermissionService`。任务创建/更新的业务编排（版本与测试包归属、
灵感关联、事务）收敛在 `tasks/TaskService`，MCP 只做参数校验与响应格式；`createProject` 支持
`seedSampleData: false`，MCP 新建项目不再写入示例需求/BUG/版本，UI 新建仍保留示例数据。

**MCP 写入后由桌面端在窗口聚焦时同步。** MCP stdio 服务是独立进程，直接写同一个 SQLite；渲染层的项目列表、任务、
版本、灵感与知识库目录都是启动时加载的内存状态，拿不到跨进程写事件。因此渲染层在 `window.focus` /
`visibilitychange`（可见时）刷新项目列表和当前项目数据，知识库面板用 `refreshSignal` 静默重载（编辑中且有未保存
修改则跳过，避免覆盖草稿）。这样 MCP 新建项目/任务/文档后，切回 FishBone 即可看到，无需重开应用。

**MCP 在 Windows 走 Node 模式入口。** Electron 在 Windows 是 GUI 子系统程序，拿不到客户端通过管道传入的 stdin
（Electron #4218 / #5776），因此 `FishBone.exe --mcp-stdio` 在 Windows 无法完成 MCP 握手。Windows 客户端配置改为
`ELECTRON_RUN_AS_NODE=1` + `dist/main/mcp/mcp-entry.js`：入口不引用 `electron` 模块，运行环境（版本 / userData / 退出）
由 `setMcpRuntime` 注入；`VaultService` 的 Electron 依赖已收敛到 `platform-paths.ts` 与惰性 `shell`。
Windows 包用 `electron-builder.win.cjs` 打开 `runAsNode` fuse，mac / linux / MAS 保持关闭。

**知识库权限锁只作用于 MCP。** `db_vault_permissions` 只存显式配置（文件或文件夹），继承在读取时由
`shared/vault-permissions.ts` 的 `resolveVaultAccess` 按祖先路径计算；`kind=dir` 的记录对子项生效。
MCP 知识库工具入口统一做判定：读锁让文件从 `list_documents` / `search_documents` / `get_organization_rules`
中消失，直接读也按"不存在"处理；写锁拒绝写入、追加、新建与移动。桌面端与 Obsidian 不受任何影响。
写锁同样覆盖 `delete_document`：目标读锁按"不存在"处理、写锁拒绝，删除文件夹时子树内任一读/写锁都会整棵拒绝，
成功后移入 Vault 的 `.trash` 可恢复。
`vaultRoot` 快照用于识别换库后的失效记录（保留数据但不生效）。根路径比较会统一分隔符，Windows 盘符/UNC 形态忽略大小写；
MCP 与 `VaultService.resolveInside` 都拒绝绝对/盘符/UNC 路径，避免绕过按相对路径记录的锁。锁是 App 层元数据，
不改变 NTFS / POSIX 文件系统权限：系统层 ACL 拒绝时仍会按文件系统错误返回。

**MCP 不暴露本机路径。** `list_projects` 只返回项目 ID / 名称 / 分类 / 类型 / 简介，不回传 `directory` 与
`vaultRoot`；知识库工具以「项目 + 相对路径」工作。这样 Agent 不需要、也拿不到 Vault 的绝对位置，减少绕过 MCP
直接改磁盘的动机与线索（但这不是文件系统级隔离，见 §知识库权限锁）。

**MAS 目录授权按需恢复。** App Sandbox 下靠 security-scoped bookmark 访问用户选过的目录：`sandbox-bookmarks.ts`
记录并由 `restoreDirectoryBookmarks()` 在启动时恢复；`VaultService` 通过 `setVaultDirectoryAccessHook` 注入的钩子
在每次解析 Vault 根目录前再 `ensureDirectoryAccess()` 一次。这样 MCP 进程运行期间桌面端新绑定的知识库，
下一次工具调用就能访问，不必重启 MCP。Windows 的 Node 入口不注册钩子（也不进 `main.ts`），保持零 Electron 依赖。

**MAS 默认存储目录先引导再落盘。** 沙箱内 `app.getPath('documents')` 指向 App 容器，直接用会让项目文件对用户不可见；
`fs:storage-status` 返回 `needsChoice`（MAS 未配置或目录不可写），渲染层在首次用默认目录新建项目时先弹目录选择器，
选中后写入 `defaultProjectDir` 并保存 bookmark，再创建项目文件夹。非 MAS 构建只有"目录不可写"时才触发同一引导。

## 开发约定

- 提交前运行 `pnpm run typecheck` 与 `pnpm run build`
- 新增 IPC 需同时更新：`main.ts`、`preload.ts`、`shared/desktop-api.ts`
- 新增数据字段需在 `ensureColumns()` 中补迁移
- 新增知识库文件类型见 [file-types.md](file-types.md)：扩展名/种类只改 `shared/file-types.ts`，语法高亮按语言拆在 `shared/text-highlight/`
