# 文件类型扩展指南

知识库的文件类型分三层，新增类型时优先只改对应层，不要在各处加扩展名判断。

| 层 | 位置 | 职责 |
|---|---|---|
| 类型注册 | `src/shared/file-types.ts` | 扩展名 → `kind` / 高亮语言 / 默认预览视图 |
| 语法高亮 | `src/shared/text-highlight/` | 按语言把行拆成 token；registry 负责分派 |
| 阅读视图 | `src/renderer/components/knowledge/` | 源码 `TextFileView`、网页 `HtmlPreview`、媒体 `MediaLightbox` |

## 新增一种纯文本 / 源码类型

### 复用现有高亮语言

例如新增 `.mts`，它和 TypeScript 一样用 `javascript` 高亮：

1. 在 `src/shared/file-types.ts` 的 `javascript` 描述符 `extensions` 里加 `.mts`。
2. 在 `scripts/verify-text-preview.js` 的扩展名断言里补一条。
3. 跑 `pnpm typecheck`、`pnpm build`、`node scripts/verify-text-preview.js`。

`VaultService.listDocuments`、目录树、阅读器、权限设置都从注册表取结论，不需要改。

### 新增一门语法

例如新增 protobuf：

1. `src/shared/text-highlight/types.ts`：`TextLanguage` 加 `'protobuf'`。
2. 新建 `src/shared/text-highlight/protobuf.ts`，导出单行 `highlightProtobufLine(line)` 或整段 `highlightProtobufLines(lines)`。
3. `src/shared/text-highlight/registry.ts`：挂到 `LINE_HIGHLIGHTERS` 或 `BLOCK_HIGHLIGHTERS`。
4. `src/shared/file-types.ts`：新增描述符：
   ```ts
   textType('protobuf', ['.proto'], 'protobuf')
   ```
5. `scripts/verify-text-preview.js`：加一段 fixture 和语义断言（或至少保证「不丢字符」）。

如果只是某门语言的 C-like 变体，可以不加新模块，直接在 `code-profiles.ts` 加关键字配置，并在 `registry.ts` 的 `BLOCK_HIGHLIGHTERS` 挂一个 `codeHighlighter('xxx')`。

## 新增网页 / 自定义阅读视图

当前 page 预览注册了 HTML、PDF、Word、Excel、PowerPoint，组件分派已经注册表化：

1. `file-types.ts` 描述符声明 `preview: 'page'`；需要「源码」切换时加 `source: true`，二进制文档（PDF/Office）设 `source: false`。
2. 渲染层加对应组件（参考 `HtmlPreview.tsx` / `DocxPreview.tsx`），在 `src/renderer/components/knowledge/page-previews.tsx` 的 `PAGE_PREVIEWS` 里用同一个 `id` 注册。
3. 视图切换、默认页、`source` 能力都由 `KnowledgePanel` 的通用逻辑处理，不需要再加类型判断。
4. 主进程如需读取额外资源，在 `main.ts` 的 `registerPreviewProtocol` 的 MIME 表补类型；HTML 仍走 `sandbox` + CSP，默认不启用脚本。

二进制 page 类型（`source: false`）不会走 `VaultService.read`，阅读区只保留路径/大小元数据，组件自行 `fetch` `fishbone-preview://` URL 取 `ArrayBuffer`。PDF 由 Chromium 内置阅读器渲染，需要窗口 `plugins` 和协议 Range 支持；Office 解析前按体积上限兜底。

## 新增图片 / 视频等二进制类型

在 `file-types.ts` 加描述符并设 `kind: 'image' | 'video' | 'other'`。目录树会按 `kind` 选用现有图标，图片/视频点击进入 `MediaLightbox`；新的 `kind` 需要同时补 `TreeView` 与 `VaultPermissionSettings` 的图标分支。

## 约定

- 扩展名统一小写、含点；同一扩展名只允许注册一次（测试会检查）。
- 路径判断用 `vaultFileTypeForPath`（兼容 Windows `\`），不要手写 `endsWith('.xxx')`。
- 新增类型默认只读；需要写回时明确扩展 `VaultService.writeDocument` 的白名单与编辑 UI。
- 页面预览默认禁用脚本/表单/弹窗；不要为了渲染效果直接放开 `sandbox`，确有需要时先评估 Vault 文件被读取和外发的风险。
