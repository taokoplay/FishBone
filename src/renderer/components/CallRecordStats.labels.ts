/** 调用记录页与统计块共用的中文标签，避免两处各维护一份后走偏 */

export const ACTION_LABELS: Record<string, string> = {
  read: '读取', create: '新建', bind: '关联', update: '修改', append: '追加', move: '移动', delete: '删除',
}

export const DOMAIN_LABELS: Record<string, string> = {
  knowledge: '知识库', version: '版本', task: '任务', inspiration: '灵感', project: '项目', other: '其他',
}
