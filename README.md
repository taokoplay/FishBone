# FishBone Desktop Client

FishBone 的桌面客户端基础架构，目标是为个人开发者维护项目、需求、Bug、版本、知识库和 Agent 操作。

## 技术分层

```text
Electron main
├── db/       SQLite 连接、迁移和结构化项目数据
├── vault/    Obsidian Vault 绑定、索引、路径校验和 Markdown 读取
└── mcp/      Agent 变更预览、权限确认和后续事务入口

preload      contextBridge 白名单 API
shared       主进程与 React 共用的 Model / API 类型
renderer     React 页面与交互
```

## 当前阶段

已完成最小骨架和基础验证。

- 项目数据表 `db_projects`
- 需求数据表 `db_requirements`
- Bug 数据表 `db_bugs`
- 版本数据表 `db_versions`
- Vault 绑定和 Markdown 读取
- MCP 变更预览与确认服务边界
- FishBone / SoloFlow 三栏工作台

## 开发

```bash
pnpm install
pnpm run typecheck
pnpm run build
pnpm run dev          # Vite + Electron 开发模式
pnpm start            # 直接加载已构建产物
```

### 运行注意事项

1. `better-sqlite3` 是原生模块，必须按 Electron ABI 编译，否则主进程会回退到内存存储：

```bash
SQLDIR=node_modules/.pnpm/better-sqlite3@13*/node_modules/better-sqlite3
cd "$SQLDIR" && npm_config_runtime=electron npm_config_target=39.8.10 \
  npm_config_disturl=https://npmmirror.com/mirrors/electron/ \
  node-gyp rebuild --release
```

2. 启动时必须剔除 `ELECTRON_RUN_AS_NODE`，否则 Electron 会以纯 Node 模式运行而不开窗口：

```bash
env -u ELECTRON_RUN_AS_NODE electron .
```

`pnpm dev` / `pnpm start` 已内置该处理。

3. 渲染器通过自定义 `app://` 协议加载，`vite.config.ts` 使用 `base: './'` 与 IIFE 输出。

## 已验证

- `pnpm run typecheck` 通过
- `pnpm run build` 通过
- Electron 窗口实际打开（1440×900）
- `[db] 存储模式: sqlite`，持久化文件位于 `~/Library/Application Support/fishbone-desktop-client/fishbone.sqlite`
- SQLite 项目创建/读取、Vault 索引与路径越界保护冒烟测试通过

