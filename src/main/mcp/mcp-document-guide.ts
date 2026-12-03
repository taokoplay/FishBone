/**
 * 知识库文档写作规范（MCP Agent 写入前遵循）。
 * 纯数据模块：零 Electron 依赖，可被 ELECTRON_RUN_AS_NODE 冒烟脚本直接加载。
 */

/** 适用类型：通用规范、数据库设计、接口文档 */
export const DOCUMENT_GUIDE_TYPES = ['general', 'database', 'api'] as const
export type DocumentGuideType = (typeof DOCUMENT_GUIDE_TYPES)[number]

/** 所有知识库文档共用的写作规范；与 ORGANIZATION_RULES（放哪里）互补，这里管怎么写 */
export const DOCUMENT_STYLE_GUIDE = [
  '## 通用写作规范',
  '1. 一文档一主题。超过 500 行或含 3 个以上独立主题时拆分，主文档只留索引与链接。',
  '2. 开头三行固定：标题；一行说明「这份文档解决什么问题、适用范围」；一行元信息「适用版本 vX.Y.Z · 最后核验 YYYY-MM-DD」。',
  '3. 结论在前：每节先给结论或要点，再给依据；写成「结论 + 证据」，不要写成过程记录。',
  '4. 事实带证据：版本号、提交号、日期、实测结果。没核实的一律写「待确认」，不要把推测写成事实。',
  '5. 能表格就不要长句：字段、参数、错误码、对比项一律用表格。',
  '6. 代码与日志只留关键片段（≤20 行）；完整内容放附件或给链接，不要整段粘贴。',
  '7. 内部链接用 [[文档名]]，外部链接用 markdown；改标题或移动文档后必须回查引用是否断链。',
  '8. 更新时改「最后核验」日期；被推翻的结论移入文末「## 历史」，不要直接删掉。',
  '9. 不写对话语气（「我」「如上所述」「之前说过」）；不写密钥、token、账号、手机号。',
  '10. 文件名用主题名，不带日期、序号与人名；分组按 get_organization_rules 的七类。',
].join('\n')

/** 数据库设计文档模板：字段表 + 引用行为 + 迁移与回滚是三个必填块 */
export const DATABASE_DOC_TEMPLATE = [
  '# 数据库设计 · <模块>',
  '',
  '> 适用范围：<哪些功能读这套数据>　适用版本：vX.Y.Z　最后核验：YYYY-MM-DD',
  '',
  '## 1. 概览',
  '- 存储：SQLite（`<userData>/xxx.sqlite`）/ 其他；只读副本与主库的关系写清楚',
  '- 表数量与核心链路：A 1–N B、B 1–1 C',
  '- 迁移入口：文件路径 + 版本号规则',
  '',
  '## 2. 表结构',
  '',
  '### `<表名>`',
  '<一句话用途>',
  '',
  '| 字段 | 类型 | 可空 | 默认 | 说明 |',
  '|---|---|---|---|---|',
  '| id | TEXT | 否 | — | 主键，UUID |',
  '| projectId | TEXT | 否 | — | → `db_projects.id` |',
  '',
  '- 索引：`idx_xxx (a, b)` —— 服务于哪个查询',
  '- 引用行为：删父记录时，子表是级联删除 / 置空 / 拒绝写入，必须写明是哪一种',
  '',
  '## 3. 关系',
  '有 ER 图用 mermaid，没有就用一行文字：「项目 1–N 任务；任务 N–N 灵感（关联表 `xxx`）」。',
  '',
  '## 4. 迁移与兼容',
  '| 版本 | 变更 | 回滚方式 | 旧数据处理 |',
  '|---|---|---|---|',
  '| v0.2.0 | 新增列 x | 删列 | 默认值补齐 |',
  '',
  '## 5. 已知坑',
  '- 时间统一存 ISO 8601 UTC 字符串，展示层再转本地时区',
  '- SQLite 单写者：长事务会阻塞主进程',
  '- 空字符串与 NULL 的语义差异（是否都表示「未设置」）',
].join('\n')

/** 接口文档模板：一个接口一个小节，请求/响应/错误/副作用四件套齐全 */
export const API_DOC_TEMPLATE = [
  '# 接口文档 · <服务名>',
  '',
  '> Base URL：`https://…`　适用版本：vX　最后核验：YYYY-MM-DD　鉴权：`Authorization: Bearer <token>`',
  '',
  '## 1. 约定',
  '- 版本策略：路径带版本还是 header 带版本，二选一写清楚',
  '- 鉴权与作用域：列出 scope（如 `stats:read` / `crashes:read`），以及缺权限时的返回值',
  '- 错误格式：`{ code, message }`；HTTP 状态码与业务 code 的对应关系',
  '- 分页：`limit/offset` 还是 cursor；默认值、上限、越界行为',
  '- 时间：ISO 8601，写清是 UTC 还是带时区偏移',
  '',
  '## 2. 接口列表',
  '| 方法 | 路径 | 作用 | 所需权限 | 只读 |',
  '|---|---|---|---|---|',
  '',
  '## 3. 接口详情',
  '',
  '### `GET /api/xxx`',
  '**作用**：一句话',
  '**鉴权**：需要 `xxx:read`',
  '',
  '**请求参数**',
  '| 参数 | 位置 | 类型 | 必填 | 说明 |',
  '|---|---|---|---|---|',
  '',
  '**响应字段**',
  '| 字段 | 类型 | 说明 |',
  '|---|---|---|',
  '',
  '示例（脱敏，但保留真实结构与字段顺序）：',
  '```json',
  '{ }',
  '```',
  '',
  '**错误**',
  '| code | HTTP | 含义 | 处理建议 |',
  '|---|---|---|---|',
  '',
  '**副作用**：无 / 写库 / 触发同步；是否幂等',
  '',
  '## 4. 变更记录',
  '| 日期 | 版本 | 变更 | 兼容性 |',
  '|---|---|---|---|',
].join('\n')

/** 挂到系统指令里的摘要：只提示何时取、取哪份，不展开正文 */
export const DOCUMENT_GUIDE_SUMMARY = [
  '## 知识库写作',
  '写知识库文档前先调用 get_document_guide 取规范：general（通用）、database（数据库设计）、api（接口文档）。',
  '每篇开头固定写「适用范围」与「适用版本 · 最后核验」两行；事实带证据，未核实的写「待确认」。',
  '写完或整理完可用 audit_documents 自检：缺元信息、缺表格、重复、wiki 断链，只读不改文件。',
].join('\n')

/**
 * 按类型返回写作规范。
 * @param type general / database / api，省略按 general
 * @returns 规范正文；未知类型返回 undefined，由调用方给出可选项
 */
export function documentGuide(type: string): string | undefined {
  const normalized = type.trim().toLowerCase()
  if (normalized === 'general' || normalized === '') return DOCUMENT_STYLE_GUIDE
  if (normalized === 'database' || normalized === 'db') return `${DOCUMENT_STYLE_GUIDE}\n\n${DATABASE_DOC_TEMPLATE}`
  if (normalized === 'api' || normalized === 'http') return `${DOCUMENT_STYLE_GUIDE}\n\n${API_DOC_TEMPLATE}`
  return undefined
}
