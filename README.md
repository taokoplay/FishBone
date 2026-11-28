# FishBone

为**个人开发者**设计的多项目管理工作台：把项目、需求、BUG、版本迭代和知识库放在一个桌面应用里，
并预留了 Agent（MCP）操作入口。

> 独立开发者通常同时维护若干项目，需求散落在笔记、Issue、聊天记录中，版本发布靠记忆，
> 文档又散落在各个 Obsidian 库里。FishBone 把这些收进同一个窗口，同时不绑架你的文件——
> 知识库仍然是你自己的 Obsidian Vault 目录。

---

## 界面预览

| 工作台总览 | 深色主题 |
|---|---|
| ![工作台总览](docs/screenshots/01-overview.jpg) | ![深色主题](docs/screenshots/05-dark.jpg) |

| 知识库（Obsidian Vault） | 全局搜索（⌘K） |
|---|---|
| ![知识库](docs/screenshots/02-knowledge.jpg) | ![全局搜索](docs/screenshots/03-search.jpg) |

![新建项目](docs/screenshots/04-project-modal.jpg)

| 编辑与媒体插入 |
|---|
| ![编辑与媒体](docs/screenshots/06-editor.jpg) |

> 截图为 macOS 2x Retina 实际运行画面，已压缩至 1440px 宽。

---

## 功能特性

### 项目
- 新建 / 编辑项目：图标（支持拖拽或点击上传）、简介、项目类型多选（iOS / 安卓 APP / Mac 桌面端 / 安卓桌面端 / Web / Skills / SDK）
- 项目文件夹：可指定保存目录，自动按项目名创建文件夹
- 隐藏配置文件：`<项目文件夹>/.fishbone/project.json` 作为「这是一个 FishBone 项目」的凭据
- 完整性检测：区分「文件夹丢失」「缺少配置文件」「从未设置」三种状态，分别给出重建 / 写入配置 / 创建默认文件夹的处理
- 目录去重：同一文件夹不允许被两个项目占用；启动时自动清理历史重复记录

### 知识库（Obsidian 集成）
- 绑定已有 Vault，或在项目目录下**一键创建**新 Vault（自动生成 `.obsidian` 配置与初始文档）
- 读取 Obsidian 已登记的 Vault 列表，支持随时切换
- 目录树浏览：文件夹与文档图标、层级缩进、全部展开/收起；图片/视频/其他文件同样列出（带类型角标），点图片直接放大预览
- Markdown 预览：标题、列表、代码块、引用、链接、`[[双链]]`、图片与视频
- 内置编辑：预览 / 编辑切换，修改后**自动保存**（600ms 防抖），`⌘S` 立即保存，`⌘Z` 撤销上一步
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
  2. `pnpm run icons`（`scripts/make-icns.py`）→ `build/icon.png` + `icon.iconset/` + `icon.ico` + `icon.icns`
  - 换色只改 SVG 里的两处 `fill`（底色 `#FFFFFF` / 鱼骨 `#000000`），再依次跑上面两步
  - `scripts/make-icons.js` 为早期方案（Electron 离屏渲染直出 `build/icon.png`），已被 `make-icns.py` 取代

### MCP：把知识库开放给 Agent

Agent 在知识库中创建 / 收拢文档时遵循内置的**整理规划规则**（也通过 `get_organization_rules` 工具暴露）：
先 `list_documents` 查看现有分组 → 按主题语义放入最近的分组文件夹 → 没有合适分组且主题会持续沉淀（≥3 篇）时新建中文短名分组 → 不裸放根目录、不嵌套子分组。
配套 `move_document` 工具执行收拢移动（支持移动到目标分组文件夹）。

设置 → **MCP** 中可开启 MCP 服务（默认关闭，stdio 传输，不监听端口、不联网）。
开启后，Claude Desktop / Cursor 等支持 MCP 的客户端即可读写本机知识库。

工具按能力分组，新增能力（任务、版本、画布等）时只需在 `MCP_TOOL_GROUPS` 与工具表里追加一项：

| 分类 | 工具 | 类型 | 说明 |
|---|---|---|---|
| 基础 | `list_projects` | 只读 | 列出项目及其知识库路径 |
| 知识库 | `list_documents` | 只读 | 列出知识库的目录与文件 |
| 知识库 | `read_document` | 只读 | 读取某篇 Markdown 正文 |
| 知识库 | `search_documents` | 只读 | 全文关键词搜索（最多返回 30 条） |
| 知识库 | `create_document` | 写入 | 新建文档（可带初始内容） |
| 知识库 | `write_document` | 写入 | 覆盖写入正文 |
| 知识库 | `append_to_document` | 写入 | 追加到文末 |

写入类工具需要额外打开「允许写入」开关，否则一律拒绝。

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
      "args": ["--mcp-stdio"]
    }
  }
}
```

- 路径由 `app.getPath('exe')` 在运行时解析，macOS / Windows / Linux 各自正确，无需手改
- JSON 里反斜杠会自动转义（`\\`），直接粘贴即可；含空格的路径不会出错（`command` 与 `args` 分开传参，不经过 shell）
- 开发模式下命令指向本机 Electron 并附带项目目录参数；打包后只保留 `--mcp-stdio`
- 日志输出在 stderr，`--mcp-stdio` 模式不打开窗口、也不抢占单实例锁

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
