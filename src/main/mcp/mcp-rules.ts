/**
 * 知识库整理规划规则（MCP Agent 收拢 / 新建文档时遵循）。
 * 纯数据模块：零 Electron 依赖，可被 ELECTRON_RUN_AS_NODE 冒烟脚本直接加载。
 */

/** 默认七类分组（与 README 的知识库建议目录一致；Vault 里已有的分组优先于默认值） */
export const KNOWLEDGE_DEFAULT_GROUPS = ['产品规划', '用户研究', '需求说明', '技术方案', '设计文档', '发布记录', '复盘总结'] as const

/** 主题关键词 → 建议分组的映射提示（供 Agent 做语义匹配，不是硬规则） */
export const GROUP_MATCH_HINTS: ReadonlyArray<{ group: string; keywords: string[] }> = [
  { group: '产品规划', keywords: ['规划', '路线', 'roadmap', '定位', '商业模式', '里程碑'] },
  { group: '用户研究', keywords: ['调研', '访谈', '用户反馈', '画像', '竞品', '需求信号'] },
  { group: '需求说明', keywords: ['需求', '功能点', 'PRD', '用例', '验收'] },
  { group: '技术方案', keywords: ['架构', '技术', '方案', 'API', '数据库', '迁移', '性能'] },
  { group: '设计文档', keywords: ['设计', 'UI', '视觉', '交互', '原型', '图标'] },
  { group: '发布记录', keywords: ['发布', 'changelog', '版本', '上线', '更新说明'] },
  { group: '复盘总结', keywords: ['复盘', '总结', '回顾', '经验', 'postmortem'] },
]

export interface OrganizationRules {
  /** 收拢 / 新建文档时的放置决策步骤 */
  placementSteps: string[]
  /** 新建分组的前提与命名规范 */
  newGroupPolicy: string[]
  /** 禁止事项 */
  donts: string[]
  /** 默认七类分组 */
  defaultGroups: readonly string[]
}

export const ORGANIZATION_RULES: OrganizationRules = {
  placementSteps: [
    '先确认用户要写知识库文档，再决定目录。登记需求或 BUG 用 create_task，不能用「需求说明」分组替代任务。只要求整理开发进度、列出需求模块或汇总时，应只读查询后在对话回复。写入目标不明确时先确认。',
    '先调用 list_documents 查看知识库现有的分组文件夹，不要凭空假设目录结构。',
    '按文档主题匹配现有分组：优先放入语义最近的分组文件夹（如产品规划、用户研究、需求说明、技术方案、设计文档、发布记录或复盘总结）。',
    '没有语义匹配的分组时，判断该主题是否值得独立成组：预计会有 3 篇以上同主题文档，或属于会持续沉淀的长期主题 → 新建分组；否则放入语义最近的现有分组，不新建。',
    '新建分组用中文短名（如「素材灵感」），不带日期、序号或人名前缀；与默认七类保持同级，不嵌套子分组。',
    '新建分组后放第一篇文档即自动创建文件夹；不要创建空文件夹。',
    '一次收拢多篇时，先输出「源路径 → 目标路径」的移动计划清单，确认每条都符合规则后再逐条执行。',
  ],
  newGroupPolicy: [
    '同主题文档 ≥3 篇，或属于会持续沉淀的长期主题，才新建分组。',
    '分组名用中文短名（2-6 字），不带日期、序号、人名；不嵌套子分组（保持两层：分组/文档）。',
    '与默认七类语义重叠的分组不要重复创建（如已有「需求说明」就不要再建「需求文档」）。',
  ],
  donts: [
    '不要把文档裸放在知识库根目录。',
    '不要为了归档而打碎别人已整理好的结构；移动前先看目标分组是否已有同主题文档。',
    '不要用 Obsidian 的系统目录（.obsidian/.trash）或在其下创建内容。',
  ],
  defaultGroups: KNOWLEDGE_DEFAULT_GROUPS,
}

/** 面向 Agent 的规则全文（同时用作 MCP Server 的 instructions） */
export const ORGANIZATION_RULES_TEXT = [
  '## FishBone 知识库整理规则',
  '',
  '你在 FishBone 的知识库（Obsidian Vault）中创建、移动、收拢文档时，遵循以下整理规划：',
  '',
  '### 放置决策（按顺序执行）',
  ...ORGANIZATION_RULES.placementSteps.map((step, index) => `${index + 1}. ${step}`),
  '',
  '### 新建分组',
  ...ORGANIZATION_RULES.newGroupPolicy.map((item) => `- ${item}`),
  '',
  '### 禁止',
  ...ORGANIZATION_RULES.donts.map((item) => `- ${item}`),
  '',
  `### 默认七类分组`,
  KNOWLEDGE_DEFAULT_GROUPS.join('、'),
  '',
  '收拢（批量整理）的执行方式：先调用 list_documents 了解现状 → 输出移动计划（源 → 目标）→ 逐条调用 move_document 执行 → 最后汇报整理结果。',
].join('\n')
