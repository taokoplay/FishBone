# FishBone

为**个人开发者**设计的多项目管理工作台：把项目、需求、BUG、版本迭代和知识库放在一个桌面应用里，
并预留了 Agent（MCP）操作入口。

> 独立开发者通常同时维护若干项目，需求散落在笔记、Issue、聊天记录中，版本发布靠记忆，
> 文档又散落在各个 Obsidian 库里。FishBone 把这些收进同一个窗口，同时不绑架你的文件——
> 知识库仍然是你自己的 Obsidian Vault 目录。

---

## 界面预览

| 项目概况 | 知识库（Obsidian Vault） |
|---|---|
| ![项目概况](docs/screenshots/01-overview.png) | ![知识库](docs/screenshots/02-knowledge.png) |

| 任务清单 | 版本迭代 |
|---|---|
| ![任务清单](docs/screenshots/03-tasks.png) | ![版本迭代](docs/screenshots/04-version.png) |

| 全局搜索（⌘K） | 深色主题 |
|---|---|
| ![全局搜索](docs/screenshots/05-search.png) | ![深色主题](docs/screenshots/06-dark.png) |

> 截图为 macOS 2x Retina 实际运行画面（2880 × 1800），只含应用窗口本身，不含桌面与其他窗口；
> 画面内项目为演示数据。

---

## 功能特性

### 项目
- 新建 / 编辑项目：图标（支持拖拽或点击上传）、简介、项目类型多选（iOS / 安卓 APP / Mac 桌面端 / 安卓桌面端 / Web / Skills / SDK）
- 项目文件夹：可指定保存目录，自动按项目名创建文件夹；默认 `文档/FishBoneLib`，可在「设置 → 常规 → 默认存储目录」修改，存储页支持把项目整体移动到新位置
- 隐藏配置文件：`<项目文件夹>/.fishbone/project.json` 作为「这是一个 FishBone 项目」的凭据
- 完整性检测：区分「文件夹丢失」「缺少配置文件」「从未设置」三种状态，分别给出重建 / 写入配置 / 创建默认文件夹的处理
- 目录去重：同一文件夹不允许被两个项目占用；启动时自动清理历史重复记录

### 知识库（Obsidian 集成）
- 绑定已有 Vault，或在项目目录下**一键创建**新 Vault（自动生成 `.obsidian` 配置与初始文档）
- 读取 Obsidian 已登记的 Vault 列表，支持随时切换
- 目录树浏览：文件夹与文档图标、层级缩进、全部展开/收起；图片/视频/其他文件同样列出（带类型角标），点图片直接放大预览
- Markdown 预览：标题、列表、代码块、引用、链接、`[[双链]]`、图片与视频；右侧标题导航可显示/隐藏，点击定位
- 纯文本 / 源码预览：YAML / JSON、CSS、Swift、JavaScript / TypeScript、Python、Shell、SQL、C / C++ / Java / Kotlin / Go / Rust 等源码，以及 TOML / INI / XML / TXT / LOG 在应用内**只读**查看，带行号与按语言语法高亮（关键字、类型、字符串、数字、注释，浅色/深色各一套配色）；超过 2 MB 不自动读取，超过 3000 行只渲染前面部分，可直接用默认应用打开完整文件
- HTML 网页预览：`.html` / `.htm` / `.xhtml` 支持「网页 / 源码」切换；网页模式在沙箱 iframe 内渲染，相对 CSS / 图片 / 字体按 Vault 目录解析，脚本、表单、弹窗与顶层跳转默认禁用
- PDF / Office 预览：PDF 使用 Chromium 内置阅读器（翻页、缩放、打印）；`.docx`、`.xlsx` / `.xls`、`.pptx` 通过懒加载的纯前端渲染库只读预览，表格支持多工作表切换；旧版 `.doc` / `.ppt` 仍用默认应用打开
- 内置编辑：预览 / 编辑切换，修改后**自动保存**（600ms 防抖），`⌘S` 立即保存，`⌘Z` 撤销上一步（仅 Markdown）
- 媒体插入：把图片或视频**直接拖进文档**即可，文件自动归档到 Vault 的 `assets/` 并插入引用
- 格式支持：PNG / JPEG / GIF / WebP / SVG / AVIF，以及 iPhone 的 **HEIC/HEIF**（自动转成 JPEG 存储与预览）
- 媒体查看：点击图片/视频放大预览（Esc 或点击空白关闭）；右键可打开文件位置、在 Obsidian 打开、复制相对路径或删除素材
- 树节点右键菜单：文档/文件夹支持打开位置、在 Obsidian 打开、复制路径与删除（删除为软删除，移入 Vault 的 `.trash`，可恢复）
- 按需读取：列表只取元数据，正文在选中时才读，大库（实测 888 篇）也不卡
- 快捷操作：在 Obsidian 中打开、在访达中显示、复制路径
- 未安装 Obsidian 时给出下载指引；库未登记时自动写入 Obsidian 配置并提示重启

### 任务与版本
- 需求 / BUG 双标签页，字段包含来源、优先级、状态
- 版本迭代：测试版 / 生产版双通道，关联发布状态与日期

### 全局搜索
- `⌘K` 或点击项目栏搜索图标唤起居中搜索面板
- 范围覆盖知识库文档、需求、BUG、版本，支持分类筛选与直接跳转

### 界面
- 三栏布局：功能栏 / 项目栏 / 内容区，玻璃质感材质
- 浅色 / 深色主题，跟随系统或手动切换
- Windows 11（22H2+）可选 Mica / 亚克力窗口材质（设置 → 外观 → 窗口材质）；旧系统自动回退到实色分层
- 项目栏可拖拽调宽（165–460px），侧栏可收缩为图标栏
- 宽度状态、主题、收缩状态均本地持久化

---

## 技术栈

| 层 | 选型 |
|---|---|
| 桌面容器 | Electron 39 |
| 渲染层 | React 19 + TypeScript + Vite 6 |
| 数据存储 | SQLite（better-sqlite3），失败时自动回退内存存储 |
| 进程通信 | contextBridge 白名单 IPC |
| 资源加载 | 自定义 `app://` 协议 |

架构说明见 [docs/architecture.md](docs/architecture.md)。

---

## 目录结构

```text
desktop-client/
├── src/
│   ├── main/                  Electron 主进程
│   │   ├── main.ts            窗口、协议、IPC 通道
│   │   ├── db/                SQLite 存储层
│   │   ├── vault/             Obsidian Vault 服务
│   │   └── mcp/               Agent 变更预览与审批
│   ├── preload/               contextBridge 暴露面
│   ├── shared/                主进程与渲染层共用的模型与 API 类型
│   └── renderer/              React 界面
│       ├── main.tsx           应用外壳与各模块页面
│       ├── styles.css         设计令牌与全部样式
│       └── components/        公共组件
├── docs/                      架构与数据说明
├── package.json
└── vite.config.ts
```

---

## 快速开始

### 环境要求

**终端用户（安装包）**：无需 Node、无需数据库、无需联网。macOS 与 Windows 均可直接安装使用，
Obsidian 只有在「在 Obsidian 打开」时才需要。

**开发环境**：

- Node.js 20+ / pnpm 10+
- macOS 12+ 或 Windows 10+（窗口材质按平台自动切换）

### 安装与运行

```bash
pnpm install

# 开发模式（Vite + Electron 热更新）
pnpm run dev

# 构建后直接运行
pnpm run build
pnpm start
```

`pnpm dev` 默认使用**独立数据目录**（macOS 为 `~/Library/Application Support/FishBone Dev`），
不会读写正式版的数据库、附件和本地设置，两者可以同时开着。需要连正式数据时加 `FISHBONE_SHARED_PROFILE=1`，
或临时指定目录：`FISHBONE_DEV_PROFILE=/tmp/fishbone-dev pnpm dev`。

### 打包分发（零环境安装）

已内置 [electron-builder](https://www.electron.build/) 配置，产物在 `release/`：

```bash
# macOS（dmg，arm64）
pnpm run pack:mac

# Windows（zip 便携版，可在任意平台交叉构建）
pnpm run pack:win:zip

# Windows（NSIS 安装包 + 便携 exe，需在 Windows 或装有 Rosetta 的 macOS 上执行）
pnpm run pack:win

# 仅冒烟验证打包结果（不生成安装包）
pnpm run pack:dir
```

| 平台 | 产物 | 说明 |
|---|---|---|
| macOS | `FishBone-<version>-arm64.dmg` | 未签名（`identity: null`），首次打开需右键 → 打开，或执行 `xattr -dr com.apple.quarantine /Applications/FishBone.app` |
| Windows | `FishBone-<version>-x64-setup.exe` | NSIS 安装包，可选安装目录，创建桌面/开始菜单快捷方式 |
| Windows | `FishBone-<version>-win.zip` | 解压即用的便携版 |
| Linux | `FishBone-<version>.AppImage` | 已配置目标，未在本仓库验证 |

打包说明：

- **安装包内自带 Electron 运行时**，用户无需安装 Node / SQLite / 任何服务
- `better-sqlite3` 使用 N-API prebuild（`prebuilds/` 目录内含各平台二进制），
  通过 `asarUnpack` 解包到 `app.asar.unpacked`，因此不必在目标机器上重新编译
- Windows 交叉构建时用 `-c.npmRebuild=false` 跳过源码重编（macOS 无法交叉编译原生模块）
- 国内网络构建可加镜像：
  ```bash
  ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
  ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
  pnpm run pack:mac
  ```
- **品牌图标流水线**（源：`src/renderer/public/branding/fishbone.svg` 20×20 像素网格、
  `fishbone-small.svg` 16×16 网格）：
  1. `python3 scripts/render-branding-png.py` → `branding/app-icon.png`（1024）+ `branding/app-icon-small.png`（32）
  2. `pnpm run icons`（`scripts/make-icns.py`）→ `build/icon.png` + `icon.iconset/` + `icon.ico` + `icon.icns`，同时导出运行时图标 `branding/app-icon-dock.png`
  - 当前配色：底板 `#F4F3F1 → #E1E1E1` 顶光渐变、鱼骨 `#2B2B2B`；换色改本段流程的源文件后跑上面两步
  - `node scripts/check-icons.mjs` 校验主稿/运行时图标/ico/icns 的形状（四角透明、尺寸齐全），CI 三端都会执行
  - `scripts/make-icons.js` 为早期方案（Electron 离屏渲染直出 `build/icon.png`），已被 `make-icns.py` 取代

### 应用更新（按分发渠道）

设置页「更新」按运行渠道决定能力，不做一刀切：

| 渠道 | 判定 | 行为 |
|---|---|---|
| 直发（Windows / Linux / 已签名 macOS） | 已打包且非商店版 | `electron-updater` 自动检查并下载；用户点「立即更新」后才重启安装，不在退出时静默替换 |
| 直发 macOS（未签名） | `darwin` 且未签名构建 | 只查 GitHub 最新 Release，引导去发布页下载（Squirrel.Mac 要求签名才允许替换） |
| Mac App Store | `process.mas` | 隐藏整个更新模块，更新完全由 App Store 负责 |
| Microsoft Store | `process.windowsStore` | 同上，由商店负责 |

- 更新源是 GitHub Releases（`build.publish` 指向 `taokoplay/FishBone`），三端都会生成 `latest*.yml` 与 blockmap
- 启动后 8 秒与进入「设置 → 更新」时都会自动检查；auto 渠道检测到新版本即自动下载，顶栏左侧出现绿色「新版本」标签并显示进度，下载完成后变成「立即更新」按钮，点击才重启安装
- 未签名 macOS 直发包（manual 渠道）只显示「新版本」标签，点击打开发布页
- 设置 → 更新按版本历史列出全部已发布版本，每个版本可查看对应更新日志（读取 GitHub Releases Atom，不依赖 REST API 限流）
- **Mac App Store 版不允许自带更新机制**：App Store Review Guideline 2.4.5(vii) 要求上架应用通过 App Store 分发更新，Electron 的 MAS 构建也会禁用 `autoUpdater` 模块。所以 MAS 渠道必须保持关闭；设置页在 `process.mas` 下不渲染「更新」入口，提交审核前仍需确认该入口保持隐藏

### MCP：向 Agent 开放项目数据和知识库

Agent 在知识库中创建 / 收拢文档时遵循内置的**整理规划规则**（也通过 `get_organization_rules` 工具暴露）：
先 `list_documents` 查看现有分组 → 按主题语义放入最近的分组文件夹 → 没有合适分组且主题会持续沉淀（≥3 篇）时新建中文短名分组 → 不裸放根目录、不嵌套子分组。
配套 `move_document` 工具执行收拢移动（支持移动到目标分组文件夹）。

设置 → **MCP** 中可开启 MCP 服务（默认关闭，stdio 传输，不监听端口、不联网）。
Claude Desktop、Cursor 等客户端可以查询本机项目数据。打开「允许写入」后，Agent 可直接操作桌面端使用的数据库。关闭写入或关闭 MCP 后，已有连接的下一次工具调用也会检查最新权限。

MCP **不向 Agent 返回本机绝对路径**：`list_projects` 只有项目 ID / 名称 / 分类 / 类型 / 简介，
知识库工具全部用「项目 + 相对路径」定位；删除类操作移入 Vault 的 `.trash`，不会硬删。

设置 → **集成 → 知识库权限** 可以按文件 / 文件夹给 Agent 加两把独立的锁（禁止读取、禁止写入），文件夹锁对子项继承。
禁止读取的文件不会出现在 Agent 的 `list_documents` / `search_documents` 中，直接按路径读取也按「不存在」处理；
禁止写入的条目在 `list_documents` 里标记为 `writable: false`。锁只约束 MCP，桌面端与 Obsidian 不受影响。

| 设置页分组 | 能力 |
|---|---|
| 基础 | 查询和创建项目，获取业务操作所需的项目 ID |
| 知识库 | 获取整理规则，查找、读取、写入、移动和删除文档，新建空文件夹 |
| 灵感 | 记录和筛选灵感，维护状态、项目归属及关联需求 |
| 需求 / BUG | 查询、创建、编辑、删除任务，维护专属字段和版本归属 |
| 版本迭代 | 管理版本、发布记录和测试包，调整需求与 BUG 范围，生成更新说明 |

在「设置 → MCP → 可用工具」可按分组查看每个工具的用途、参数及读写权限。客户端可通过 `tools/list` 获取对应的输入结构。更新 FishBone 后，重新连接客户端即可刷新工具目录。

客户端配置（`~/Library/Application Support/FishBone/mcp.json` 保存开关状态），
把设置页「复制 JSON」得到的内容粘贴到客户端即可：

```json
{
  "mcpServers": {
    "fishbone": {
      "command": "/Applications/FishBone.app/Contents/MacOS/FishBone",
      "args": ["--mcp-stdio"]
    }
  }
}
```

Windows 下由同一段代码自动生成，形如：

```json
{
  "mcpServers": {
    "fishbone": {
      "command": "C:\\Program Files\\FishBone\\FishBone.exe",
      "args": ["C:\\Program Files\\FishBone\\resources\\app.asar\\dist\\main\\mcp\\mcp-entry.js"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "FISHBONE_USER_DATA": "C:\\Users\\you\\AppData\\Roaming\\FishBone"
      }
    }
  }
}
```

- 路径由 `app.getPath('exe')` 与 `app.getAppPath()` 在运行时解析，macOS / Windows / Linux 各自正确，无需手改
- JSON 里反斜杠会自动转义（`\\`），直接粘贴即可；含空格的路径不会出错（`command` 与 `args` 分开传参，不经过 shell）
- **Windows 必须用 `ELECTRON_RUN_AS_NODE` 启动独立入口**：Electron 在 Windows 是 GUI 子系统程序，拿不到客户端通过管道传入的 stdin（[Electron #4218](https://github.com/electron/electron/issues/4218)、[#5776](https://github.com/electron/electron/pull/5776)），`FishBone.exe --mcp-stdio` 会握手失败。Windows 包通过 `electron-builder.win.cjs` 打开 `runAsNode` fuse，macOS / Linux / MAS 保持关闭
- 开发模式下命令指向本机 Electron 并附带项目目录参数；打包后只保留 `--mcp-stdio`
- 日志输出在 stderr，`--mcp-stdio` 模式不打开窗口、也不抢占单实例锁
- 升级后如果客户端仍连不上，删除旧配置并重新「复制 JSON」——旧的 `--mcp-stdio` 在 Windows 上不会自行切换

### 任务清单字段与附件

需求与 BUG 使用同一套表格式列表，行内展示 分类 / 标签 / 版本 / 项目类型 / 附件数量，点击行打开编辑弹窗。

| 字段 | 需求 | BUG |
|---|---|---|
| 标题 / 详细描述（Markdown） | ✓ | ✓ |
| 分类 | 新功能 / 体验优化 / 技术基建 / 内容文案 / 其他 | 功能 / 崩溃 / 逻辑 / UI / 性能 / 兼容性 / 网络 / 安全 / 其他 |
| 状态 | 收集箱 / 待评估 / 待排期 / 进行中 / 待验证 / 已完成 / 已放弃 | 待修复 / 修复中 / 待验证 / 已验证关闭 / 无法复现 / 不修复 |
| 优先级 / 严重程度 | P0–P3 | 致命 / 严重 / 一般 / 轻微 |
| 版本 | 目标版本 | 发现版本 + 修复版本 |
| 标签 | 自由输入 + 常用建议 | 同左 |
| 项目类型 | 多选（iOS / 安卓 / Web / macOS…） | 同左 |
| 其余专有字段 | 验收标准 | 复现概率、环境信息、复现步骤、期望结果、实际结果、关闭原因 |
| 附件 | 图片 / 录屏，单文件落盘 | 同左 |

附件存放于 `<userData>/attachments/<projectId>/<taskId>/`，数据库只存元数据（文件名、类型、大小、相对路径），
通过 `fishbone-media://file?path=` 读取（含 Range 支持，可拖动播放录屏）。

### 数据目录（跨平台）

| 平台 | 路径 |
|---|---|
| macOS | `~/Library/Application Support/FishBone/fishbone.sqlite` |
| Windows | `%APPDATA%\FishBone\fishbone.sqlite` |
| 开发模式（`pnpm dev`） | `~/Library/Application Support/FishBone Dev/fishbone.sqlite`（Windows 为 `%APPDATA%\FishBone Dev`），可用 `FISHBONE_DEV_PROFILE` 改 |

旧开发版数据目录 `fishbone-desktop-client` 会在首次启动时**自动复制**到新目录（不删除旧文件）。

### 原生模块注意事项

`better-sqlite3` 是原生模块，必须按 **Electron 的 ABI** 重新编译，否则主进程会回退到内存存储
（数据不落盘，重启即丢）：

```bash
SQLDIR=node_modules/.pnpm/better-sqlite3@13*/node_modules/better-sqlite3
cd "$SQLDIR" && npm_config_runtime=electron npm_config_target=39.8.10 \
  npm_config_disturl=https://npmmirror.com/mirrors/electron/ \
  node-gyp rebuild --release
```

另外，若环境变量里带有 `ELECTRON_RUN_AS_NODE=1`（某些 IDE / Agent 环境会注入），
Electron 会退化成纯 Node 执行、不开窗口，启动时需剔除：

```bash
env -u ELECTRON_RUN_AS_NODE electron .
```

`pnpm dev` / `pnpm start` 已内置该处理。

---

## 数据存放位置

| 内容 | 位置 |
|---|---|
| 应用数据库 | `~/Library/Application Support/fishbone-desktop-client/fishbone.sqlite` |
| 项目文件夹 | 创建项目时指定（默认为系统「文档」目录） |
| 项目配置 | `<项目文件夹>/.fishbone/project.json`（隐藏目录） |
| 知识库 | 项目文件夹下的 Vault 目录，或任意已有 Obsidian 库 |

应用只读取知识库文件，不做任何复制或上传；编辑仍在 Obsidian 里完成。

---

## 快捷键

| 快捷键 | 功能 |
|---|---|
| `⌘N` | 新建项目 |
| `⌘K` | 全局搜索 |
| `⌘S` | 立即保存当前编辑的文档 |
| `⌘Z` | 撤销编辑（编辑态） |
| `Esc` | 关闭当前弹层 |

---

## 常见问题

**为什么项目文件夹里有一个 `.fishbone` 目录？**
它存放该项目的标识文件（`project.json`）与项目图标，用来判断文件夹是否完整、是否属于本项目。
以点开头，访达默认隐藏（`⌘⇧.` 可显示）。

**点「在 Obsidian 打开」提示未检测到 Obsidian？**
需要先安装 [Obsidian](https://obsidian.md/download)。安装后 Vault 目录无需迁移，直接可用。

**刚创建的 Vault 打开时提示需要重启 Obsidian？**
Obsidian 只在启动时读取库列表。FishBone 会把新库写入其配置，重启一次 Obsidian 后即可直接打开。

**拖进去的图片/视频存在哪？**
自动存到当前 Vault 的 `assets/` 目录，同名文件会自动加序号，文档里写入相对路径引用。
预览通过受限的自定义协议读取，只有已登记 Vault 与项目文件夹内的文件可访问。

**数据存在哪里？可以备份吗？**
数据库与项目文件夹见上一节。备份 `fishbone.sqlite` 与各项目文件夹即可完整还原。

---

## 路线图

- [ ] 需求 / BUG 的增删改与字段编辑
- [ ] 版本与需求、BUG 的关联发布
- [ ] 知识库文档与需求的双向关联（溯源）
- [ ] 标签与 Frontmatter 筛选
- [ ] Excalidraw 画布集成
- [ ] MCP / Agent 操作用户确认流程

---

## 许可证与商用

本项目采用**自定义非商业许可**（见 [LICENSE](LICENSE)）：

- ✅ 个人学习、研究、教学可免费使用、修改、分发
- ✅ 非商业项目可自由使用与二次开发
- ⚠️ **任何商业用途必须事先联系作者获得书面授权**

商业授权与合作请联系：**83125654@qq.com**

> 说明：该许可**不是** OSI 定义的开源许可，属于「源码可见（source-available）」。
> 源码公开是为了学习与交流，商业使用需单独授权。

---

## 贡献

欢迎提交 Issue 反馈问题或讨论需求。提交代码前请先开 Issue 说明意图，避免无效劳动。
由于本项目采用非商业许可，贡献的代码默认视为同意以同一许可发布。
