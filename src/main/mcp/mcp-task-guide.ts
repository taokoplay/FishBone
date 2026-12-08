import {
  REQUIREMENT_STATUS_OPTIONS, BUG_STATUS_OPTIONS,
  REQUIREMENT_PRIORITY_OPTIONS, BUG_SEVERITY_OPTIONS, REPRO_RATE_OPTIONS,
  type TaskKind,
} from '../tasks/task-fields'

/**
 * 需求 / BUG 采集指南：字段用途、放置规则与文本编排格式。
 * 纯数据模块：零 Electron 依赖，可被 ELECTRON_RUN_AS_NODE 冒烟脚本直接加载。
 * Agent 收集到一大段反馈时，按本指南拆分进各字段，而不是把所有信息塞进 description。
 */

export interface TaskFieldNote {
  field: string
  label: string
  /** requirement / bug / both */
  appliesTo: TaskKind | 'both'
  /** 这个字段放什么、不放什么 */
  what: string
  /** 文本编排格式 */
  format: string
  example: string
}

export const TASK_FIELD_NOTES: ReadonlyArray<TaskFieldNote> = [
  {
    field: 'title', label: '标题', appliesTo: 'both',
    what: '一句话结论式标题：条件 + 现象（BUG）或 动词 + 能力（需求）。不放细节、不放环境。',
    format: '≤30 字；BUG 例「iOS 18 打开知识库列表闪退」；需求例「支持知识库导出 Markdown」',
    example: 'iOS 18 打开知识库列表闪退',
  },
  {
    field: 'status', label: '状态', appliesTo: 'both',
    what: '生命周期进度，按类型使用不同枚举（见文末合法枚举）；兼容中文名（收集箱/进行中/待验证…）。新建时不传：需求默认 inbox，BUG 默认 open。',
    format: '需求：inbox/evaluating/planned/doing/verifying/done/dropped；BUG：open/in_progress/pending_verify/verified/cannot_repro/wontfix',
    example: 'doing',
  },
  {
    field: 'category', label: '分类', appliesTo: 'both',
    what: '功能分类的自由文本：需求（新功能/体验优化/技术债…）、BUG（崩溃/UI/性能…）。与 TaskEditor 的分类库联动。',
    format: '短文本', example: '体验优化',
  },
  {
    field: 'tags', label: '标签', appliesTo: 'both',
    what: '自由标签数组，与项目标签库联动；过滤与横切标记用（如 #登录模块 #iOS）。',
    format: '字符串数组', example: '["登录模块", "iOS"]',
  },
  {
    field: 'projectTypes', label: '设备类型', appliesTo: 'both',
    what: '这条需求/BUG 适用于哪些设备（界面显示为「设备类型」，字段名沿用 projectTypes）：iOS / iPadOS / Apple Watch / 安卓 APP / 鸿蒙 APP / 微信小程序 / Mac 桌面端 / Windows 桌面端 / Linux / 安卓桌面端 / Web / Skills / SDK 的子集。全集之外会被拒绝。',
    format: 'PROJECT_TYPES 子集数组', example: '["iOS", "Mac 桌面端"]',
  },
  {
    field: 'attachments', label: '附件', appliesTo: 'both',
    what: '任务详情 get_task 返回附件的 id、name、kind 和 size。新增用 add_attachment（先 create 拿到记录 id 再挂），删除用 remove_attachment（只解除引用，磁盘文件保留）；普通任务字段更新保留现有附件。',
    format: '只读元数据', example: '{"id":"…","name":"截图.png","kind":"image","size":1024}',
  },
  {
    field: 'source', label: '来源', appliesTo: 'both',
    what: '这条记录从哪个渠道来（小红书 / App Store 评论 / 用户访谈 / 自测 / 竞品观察…）。',
    format: '短文本，一次一个渠道', example: 'App Store 评论',
  },
  {
    field: 'contact', label: '联系方式', appliesTo: 'both',
    what: '优先填能直接联系到的方式：QQ 填 QQ 号（不是昵称）；有昵称时写「昵称+QQ号」；邮箱填邮箱地址。便于回访。公开渠道匿名反馈可留空。',
    format: '可直接联系的账号优先；有昵称时「昵称+账号」', example: '小鱼干+123456789 或 123456789',
  },
  {
    field: 'description', label: '详细描述', appliesTo: 'both',
    what: '只写现象与影响范围的叙述（BUG）或背景与价值（需求）。不要把复现步骤、环境、期望结果塞进来——它们有各自字段。',
    format: 'Markdown。需求：## 背景 / ## 价值；BUG：现象叙述 + 引用用户原话用 > 引用格式',
    example: '打开知识库后列表空白，重启恢复一次，之后每 2-3 次必现。\n> 「点进去啥都没有，白屏了」——用户小鱼干',
  },
  {
    field: 'priority', label: '优先级（需求）', appliesTo: 'requirements',
    what: '业务价值排序，取最高命中项。P0：阻塞启动或付费核心链路 / 造成资损或可量化的用户流失 / 阻塞发版 / 商店审核与合规风险。P1：本版本已承诺的功能缺口 / 影响面广且有明确用户反馈 / 绕行成本高。P2：常规改进 / 影响局部用户 / 有低成本绕行。P3：探索性 / 低占比 / 用户能自行绕过。依据不足时按最坏可达影响取档，并在 description 注明「优先级待评估」。兼容中文（紧急/高/中/低）。',
    format: 'P0-P3', example: 'P1',
  },
  {
    field: 'severity', label: '严重程度（BUG）', appliesTo: 'bugs',
    what: '技术后果，不是排期。blocker：崩溃 / 数据丢失或损坏 / 隐私与权限越界 / 支付或计费错误 / 无法启动。critical：主流程不可用且无绕行（有替代路径就降为 major）。major：功能异常但有绕行。minor：体验、文案、视觉。复现概率不参与降档——偶现的崩溃仍是 blocker，把 reproRate 填准即可；BUG 没有 priority 字段，排期用 tags（#紧急 / #下版本）表达。兼容中文（致命/严重/一般/轻微）。',
    format: 'blocker / critical / major / minor', example: 'critical',
  },
  {
    field: 'reproSteps', label: '复现步骤（BUG）', appliesTo: 'bugs',
    what: '只放操作步骤：从打开 App 开始，一行一步，到现象出现为止。前置条件写第 1 步。不要混入环境信息与期望结果。',
    format: '编号列表，一行一步：1. … 2. … 3. …',
    example: '1. 绑定一个含 10+ 文档的 Vault\n2. 进入知识库页\n3. 列表加载后立即下拉刷新',
  },
  {
    field: 'environment', label: '运行环境（BUG）', appliesTo: 'bugs',
    what: '复现所处的软硬件环境，逐行键值。设备/系统/App 版本/网络是最小集。不要把环境写进复现步骤或描述。',
    format: '逐行「键：值」——设备：… / 系统：… / 版本：… / 网络：…',
    example: '设备：iPhone 15 Pro\n系统：iOS 18.1\n版本：0.1.0-b3\n网络：Wi-Fi',
  },
  {
    field: 'expected', label: '期望结果（BUG）', appliesTo: 'bugs',
    what: '按复现步骤执行后「应该」发生什么。一句话。',
    format: '单句', example: '列表正常显示全部文档',
  },
  {
    field: 'actual', label: '实际结果（BUG）', appliesTo: 'bugs',
    what: '实际发生了什么（现象描述里已有的一句话结论，这里放具体表现）。',
    format: '单句', example: '列表空白，仅剩刷新按钮',
  },
  {
    field: 'reproRate', label: '复现概率（BUG）', appliesTo: 'bugs',
    what: '必现 100% / 高频 >50% / 偶现 <50% / 仅出现一次。兼容中文表述。',
    format: 'always / high / low / once', example: 'high',
  },
  {
    field: 'acceptance', label: '验收标准', appliesTo: 'both',
    what: '怎么算完成/修复：可验证的条件列表（需求）或回归判定（BUG）。',
    format: '条件列表，每条可独立验证', example: '10+ 文档的 Vault 刷新后列表完整显示，连续 20 次无空白',
  },
  {
    field: 'versionId', label: '目标/所属版本', appliesTo: 'both',
    what: '用 list_versions 查询同项目的版本容器。versionId 与版本号文本 version 二选一。创建时省略则进入未分配池，更新时省略则保留。清空或改到其他容器会断开原测试包。',
    format: '容器 ID，或 null 清空', example: '（list_versions 返回的 id）',
  },
  {
    field: 'version', label: '所属版本号', appliesTo: 'both',
    what: '按同项目的版本号关联，支持 v 前缀。与 versionId 二选一。',
    format: '版本号文本，空串清空', example: 'v0.2.0',
  },
  {
    field: 'buildId', label: '关联测试包', appliesTo: 'both',
    what: '传测试包 ID 时自动关联其版本。若同时指定版本，两者必须匹配。仅清空 buildId 会保留当前版本。',
    format: '发布记录 ID，或 null 清空', example: '（list_versions 返回的 builds[].id）',
  },
  {
    field: 'inspirationIds', label: '关联灵感', appliesTo: 'requirements',
    what: '可以关联同项目或尚未分配项目的灵感。绑定将灵感标为已采纳。提供的数组会替换现有关联，空数组清空，省略保留。删除需求会解除关联。',
    format: '灵感 ID 数组', example: '["（list_inspirations 返回的 id）"]',
  },
  {
    field: 'closeReason', label: '关闭原因（BUG）', appliesTo: 'bugs',
    what: '记录关闭结论，桌面会在复现信息中展示。',
    format: '短文本', example: '重复反馈',
  },
  {
    field: 'fixVersion', label: '修复版本（BUG）', appliesTo: 'bugs',
    what: '修复版本文本快照（如 0.2.0-b3），用于对外沟通与版本维度追溯。',
    format: '版本号文本', example: '0.2.0-b3',
  },
]

/** BUG 采集模板：拿到一大段反馈时，按这个结构拆字段 */
export const BUG_COLLECT_TEMPLATE = [
  'title：〔条件 + 现象，一句话〕',
  'severity：〔blocker/critical/major/minor〕',
  'source：〔渠道〕',
  'description：',
  '  〔现象与影响范围叙述；用户原话用 > 引用〕',
  'reproSteps：',
  '  1. 〔前置条件/第一步〕',
  '  2. 〔操作〕',
  '  3. 〔现象出现〕',
  'environment：',
  '  设备：〔机型〕',
  '  系统：〔系统版本〕',
  '  版本：〔App 版本/包〕',
  '  网络：〔Wi-Fi/蜂窝〕',
  'expected：〔应该发生什么〕',
  'actual：〔实际发生什么〕',
  'reproRate：〔always/high/low/once〕',
  'contact：〔昵称 + 可联络账号；拿不到就省略，不要编〕',
  'acceptance：〔回归判定条件〕',
].join('\n')

/** 需求采集模板 */
export const REQUIREMENT_COLLECT_TEMPLATE = [
  'title：〔动词 + 能力，一句话〕',
  'priority：〔P0/P1/P2/P3〕',
  'source：〔渠道〕',
  'contact：〔昵称 + 可联络账号；拿不到就省略，不要编〕',
  'description：',
  '  ## 背景',
  '  〔谁在什么场景遇到什么问题〕',
  '  ## 价值',
  '  〔解决后的收益〕',
  'acceptance：〔可验证的完成条件〕',
].join('\n')

/** 面向 Agent 的字段指南全文（工具返回 + instructions 摘要来源） */
export const TASK_FIELD_GUIDE_TEXT = [
  '## 需求 / BUG 字段采集指南',
  '',
  '收集反馈时，把信息拆进对应字段，不要全部塞进 description；来源渠道与联系方式主动问一次，拿不到就省略，不要编造：',
  '',
  '### 字段放置与格式',
  ...TASK_FIELD_NOTES.map((note) => `- **${note.label}（${note.field}，${note.appliesTo === 'both' ? '需求+BUG' : note.appliesTo === 'requirements' ? '仅需求' : '仅BUG'}）**：${note.what} 格式：${note.format}。例：${note.example}`),
  '',
  '### 定档（priority / severity）',
  '- 需求看业务价值与代价（要不要做、什么时候做），BUG 看技术后果（坏到什么程度）。两者不是同一把尺：用户催得急不等于 blocker，severity 高也不等于本版本必须修。',
  '- 判据按「最高命中项」取档，不取平均：命中 blocker 里任意一条就是 blocker。命不中高档时再往下看。',
  '- 拿不准时按最坏可达影响取档，并在 description 写明「档位待评估」，不要留空——这两项是列表排序的依据。',
  '',
  '### 附件（截图 / 录屏 / 设计稿 / 日志）',
  '- 用户提供了图片、录屏或日志文件时：先 create_task（或 create_inspiration）拿到记录 id，再 add_attachment 挂上去；kind 传 requirement / bug / inspiration，fileName 与实际文件名一致。',
  '- 附件内容二选一：本机已有文件优先传 filePath（绝对路径，FishBone 主进程自己读取，不必读进上下文）；剪贴板 / 内存内容才读取后编码 dataBase64（必须真实读取，不要编造）。单文件 ≤20 MiB，超过就请用户把文件拖进 FishBone 客户端。',
  '- 挂完用 get_task（灵感用 get_inspiration）回读一次，确认附件出现在列表里。附件是只读元数据，不要试图用 update_task 改它。',
  '',
  '### 查找与维护',
  '- 用 list_tasks 按标题、状态、版本、分类、标签和关联灵感筛选。先取任务 ID，再用 get_task 查看完整字段和关联。',
  '- update_task 只修改明确传入的字段。普通文本传空串，标签和类型传空数组可清空。',
  '- 桌面 BUG 编辑器集中展示复现信息。MCP 可写运行环境，也保留复现步骤、期望/实际结果等细分字段，供已有记录和结构化反馈使用。',
  '',
  '### 合法枚举',
  `- 需求状态：${REQUIREMENT_STATUS_OPTIONS.map(([v, l]) => `${v}=${l}`).join('；')}`,
  `- BUG 状态：${BUG_STATUS_OPTIONS.map(([v, l]) => `${v}=${l}`).join('；')}`,
  `- 需求优先级：${REQUIREMENT_PRIORITY_OPTIONS.map(([v, l]) => `${v}=${l}`).join('；')}`,
  `- BUG 严重程度：${BUG_SEVERITY_OPTIONS.map(([v, l]) => `${v}=${l}`).join('；')}`,
  `- 复现概率：${REPRO_RATE_OPTIONS.map(([v, l]) => `${v}=${l}`).join('；')}`,
  '',
  '### 采集模板',
  '**BUG**：',
  '```',
  BUG_COLLECT_TEMPLATE,
  '```',
  '**需求**：',
  '```',
  REQUIREMENT_COLLECT_TEMPLATE,
  '```',
  '',
  '中文名称（紧急/高/致命/必现 100%/待验证…）会自动映射为枚举值，无需转换；拿不准的字段宁可省略，不要塞错位置。',
].join('\n')

/** 供 Server instructions 追加的短摘要（全量走工具获取） */
export const TASK_FIELD_GUIDE_SUMMARY = [
  '## 需求 / BUG 采集要点',
  '- BUG 拆字段：现象→title/description，操作步骤→reproSteps（编号一行一步），软硬件→environment（逐行键值），应该/实际→expected/actual，技术后果→severity（崩溃/数据丢失/越界/支付错误优先；概率填 reproRate，不要用降档表示偶现），渠道→source；不要全塞 description。',
  '- 需求：背景与价值写 description（## 背景 / ## 价值），业务价值→priority（需求才有；BUG 无该字段，排期用 tags），完成条件→acceptance。',
  '- 中文名枚举（致命/必现 100%/待验证…）自动映射；完整字段指南与采集模板用 get_task_field_guide 工具获取。',
].join('\n')
