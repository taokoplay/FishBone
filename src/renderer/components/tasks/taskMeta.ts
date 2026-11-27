/** 任务清单的分类与标签：按项目存储，允许用户增删默认项 */
export interface TaskMeta {
  reqCategories: string[]
  bugCategories: string[]
  tags: string[]
}

export const DEFAULT_TASK_META: TaskMeta = {
  reqCategories: ['新功能', '体验优化', '技术/基建', '内容与文案', '其他'],
  bugCategories: ['功能缺陷', '崩溃/闪退', '逻辑/数据错误', 'UI/视觉问题', '性能问题', '兼容性问题', '网络/接口问题', '安全/隐私问题', '其他'],
  tags: ['登录', '支付', '崩溃', '性能', '引导', '空状态', '深色模式', '推送', '离线', '分享', '数据统计', '回归缺陷', '用户反馈'],
}

const key = (projectId: string) => `fb.taskMeta.${projectId}`

export function loadTaskMeta(projectId: string): TaskMeta {
  try {
    const raw = localStorage.getItem(key(projectId))
    if (!raw) return structuredClone(DEFAULT_TASK_META)
    const parsed = JSON.parse(raw) as Partial<TaskMeta>
    return {
      reqCategories: parsed.reqCategories?.length ? parsed.reqCategories : [...DEFAULT_TASK_META.reqCategories],
      bugCategories: parsed.bugCategories?.length ? parsed.bugCategories : [...DEFAULT_TASK_META.bugCategories],
      tags: parsed.tags?.length ? parsed.tags : [...DEFAULT_TASK_META.tags],
    }
  } catch {
    return structuredClone(DEFAULT_TASK_META)
  }
}

export function saveTaskMeta(projectId: string, meta: TaskMeta): void {
  localStorage.setItem(key(projectId), JSON.stringify(meta))
}
