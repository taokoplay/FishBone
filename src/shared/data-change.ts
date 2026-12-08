/**
 * 后台写入（MCP / 脚本 / 外部进程）成功后，界面需要重新拉取的域。
 *
 * 界面手里的项目、任务、版本、灵感、知识库文件树都是渲染进程的 state，
 * 只有窗口重新获得焦点时才会从磁盘重拉。Agent 在用户看着 FishBone 时写入，
 * 界面就会一直显示旧数据，所以写成功后由主进程广播一次变更。
 *
 * 命名用复数：语义是「哪份数据变了」，直接对应界面里的那几个列表。
 * 与 ActivityDomain（单数，记调用记录用）同源，映射见 main/mcp/mcp-activity.ts。
 */
export type DataChangeDomain = 'projects' | 'tasks' | 'versions' | 'inspirations' | 'knowledge'

/** 主进程 → 渲染进程的频道名 */
export const DATA_CHANGED_CHANNEL = 'data:changed'

/**
 * 一次广播携带的载荷：多个域在一次合并窗口内写成功时一起去重。
 * 只有这一个字段——界面收到就按域重拉，不需要判断来源或时间先后：
 * 数据层永远是内存在写，重拉一定拿到最新。
 */
export interface DataChangedEvent {
  domains: DataChangeDomain[]
}
