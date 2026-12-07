/**
 * 知识库文档写作规范（MCP Agent 写入前遵循）。
 * 纯数据模块：零 Electron 依赖，可被 ELECTRON_RUN_AS_NODE 冒烟脚本直接加载。
 */

/** 适用类型：通用规范、数据库设计、接口文档 */
export const DOCUMENT_GUIDE_TYPES = ['general', 'database', 'api'] as const
export type DocumentGuideType = (typeof DOCUMENT_GUIDE_TYPES)[number]

/** 所有知识库文档共用的写作规范；与 ORGANIZATION_RULES（放哪里）互补，这里管怎么写 */
const DOCUMENT_STYLE_GUIDE = [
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

/**
 * 数据库设计规范：结构用 .dbml 单文件（知识库按扩展名渲染表结构 / ER 图），表的说明写 Table Note；
 * 跨表的约定 / 取舍另写 Markdown 文档——DBML 视图只渲染结构，Project Note 不进界面。
 * 解析器实测约束：标识符含空格 / 连字符时必须双引号；TableGroup 成员一行一个；同一对端点只能有一条 Ref。
 */
const DATABASE_DOC_TEMPLATE = [
  '## 数据库设计：DBML 单文件',
  '结构事实（表、字段、外键、索引）写在一个 `.dbml` 文件里；**不要再写 Markdown 字段表**，但跨表的设计说明要单独写一篇 Markdown（DBML 视图只渲染结构，Project Note 不显示）。',
  '',
  '### 落盘',
  '- 一个库一个文件：`<分组>/schema.dbml`；多库用 `<库名>.dbml`。分组按 get_organization_rules，常见为「数据库设计」或「技术方案」。',
  '- 推荐用 sync_database_design 工具：传 `tables`（归一化后自动生成 DBML）或 `dbml` 全文（已有文件时先 read_document 再整份传回，手写 note 不丢）。',
  '- 标识符含空格或连字符时必须用双引号：`Table "db_books 书架表"`；纯中文、下划线、数字开头都可以直接写。TableGroup 成员一行一个；同一对端点只能有一条 Ref。',
  '- **中文名用 alias**：`Table db_books as 书架表 { … }`。表头显示「表名 + 中文名标签」，左侧清单只显示真实表名；Note 只写简介，不要拿 Note 当名字。',
  '- 类型按方言原样保留（`VARCHAR(255)`、`TEXT`、`jsonb`），只统一主键 / 外键 / 可空语义，不跨方言归一。',
  '- **跨表说明不进 DBML**：设计原则、身份约定、级联取舍另写一篇 `<分组>/设计原则.md` 并用 `[[schema.dbml]]` 互链；Table Note 只写这一张表的职责与字段外的取舍。',
  '- 一个项目多个库（主库 / 缓存 / 另一个 .sqlite）放同一个 `.dbml`：表名带库前缀 `Table cache.parsed_txt { … }`，Ref 跨库也带前缀；不要用 `Schema { }` 块（解析器不认）。单库文件不用前缀。',
  '',
  '### 结构模板',
  '```dbml',
  'Project <库名> {',
  "  database_type: 'SQLite'",
  "  /* 不要在这里写整库说明：DBML 视图只渲染结构，跨表约定写同分组的 Markdown */",
  '}',
  '',
  'Table <表名> [headercolor: #3b9cec] {',
  "  id text [pk, note: '记录身份，稳定 UUID；改名、移动都不变']",
  "  owner_id text [not null, note: '→ users.id；删用户时级联']",
  "  status text [not null, default: 'unread', note: '''取值与回退：",
  "unread / reading / finished；不是下载阶段''']",
  "  create_time integer [not null, note: 'UTC 毫秒']",
  '',
  '  indexes {',
  "    (owner_id, status) [name: 'idx_owner_status', note: '服务于书架筛选']",
  '  }',
  '',
  "  Note: '''一句话职责。",
  '刻意不拆 xxx 表的理由；高频 / 多值数据一律另表。',
  "字段级规则写在字段 note；超过三行的规则在这里分小节说明。'''",
  '}',
  '',
  'Ref: users.id < <表名>.owner_id [delete: cascade]',
  'Ref fk_<子表>_<用途>: <父表>.id < <子表>.<外键列> [delete: restrict, update: no action]',
  '',
  'TableGroup <组名> [color: #f97316] {',
  '  <表名1>',
  '  <表名2>',
  '}',
  '```',
  '',
  '### 必须写清的三件事',
  '1. **引用行为**：每条 Ref 的 `delete` / `update`；父记录被删时子表是级联 / 置空 / 拒绝，看 Ref 设置就知道，不要只写在 note 里。',
  '2. **字段语义与回退**：NULL、空串、默认值各代表什么；显示层如何回退。',
  '3. **时间与标识**：时间列统一单位与格式（如 UTC 毫秒）；主键是记录身份还是内容身份。',
  '',
  '### 迁移检查（项目已有 Markdown 字段表时执行）',
  '1. list_documents 找「数据库设计」类分组下含字段表的 .md；read_document 读全字段、外键、说明。',
  '2. 字段表 → Table / 列（类型、pk / not null / unique / default 原样）；「引用行为」→ Ref 的 delete / update；索引段 → indexes；表格外的说明 → Table Note 或字段 note。',
  '3. 一个库合并成一个 `schema.dbml`（按 Project 名区分），用 sync_database_design 落盘；确认能被 read_document 读回。',
  '4. 原文档只含字段表的用 delete_document 移入 .trash；含跨表原则、迁移历史、文件布局的，删掉字段表部分后保留为「数据库设计原则.md」。',
  '5. 完成后 list_documents 复查：同一张表不能同时出现在 .dbml 和某篇 .md 的字段表里。',
].join('\n')

/** 接口文档模板：一个接口一个小节，请求/响应/错误/副作用四件套齐全 */
const API_DOC_TEMPLATE = [
  '## 接口文档：优先 OpenAPI 文件',
  '项目有 openapi.yaml / swagger.json 时，直接用 sync_api_design 把全文放进知识库（文件名 `openapi.yaml`，知识库点开按分组看接口）；不要把 OpenAPI 再手抄成 Markdown 表格。',
  '没有 OpenAPI、只有代码里的路由与注解时，用 sync_api_design 的 `endpoints` 方式推送整理好的接口数组，FishBone 会转成 OpenAPI 3.0 落盘。',
  'OpenAPI 的 tag 用 `/` 分隔表示层级（`App/用户中心/我的资产`），知识库接口视图会渲染成可折叠的分类树；每个接口只取第一个 tag，不写 tag 的归到「默认」。',
  '只有鉴权约定、错误格式、分页规则这类跨接口的说明才写成 Markdown，放「接口约定.md」。',
  '',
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
