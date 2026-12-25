import type { DiscoveryParam, DiscoveryParamValues, DiscoveryRule } from './discovery'
import { checkText, choice, object, reserved, sensitive, text } from './discovery-parser'

// These variables belong to link identity, the submitted search, or pagination.
const builtins = new Set(['id', 'owner', 'repo', 'keyword', 'category', 'page', 'offset', 'limit', 'cursor', 'detail', 'dependency', 'path'])

export function discoveryParamValue(param: DiscoveryParam, input: unknown): string | string[] {
  const value = input === undefined ? param.default : input
  const label = input === undefined ? '默认值' : '查询参数值'
  const options = param.options ?? []
  if (param.type === 'select') {
    const selected = value === undefined || (input === undefined && value === '') ? options[0]?.value : value
    if (typeof selected !== 'string' || !options.some(option => option.value === selected)) throw Error(`${label}不在选项内`)
    return selected
  }
  if (param.type === 'multi-select') {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > options.length) throw Error(`${label}应为选项数组`)
    const allowed = new Set(options.map(option => option.value))
    if (new Set(value).size !== value.length || value.some(v => !allowed.has(v))) throw Error(`${label}重复或不在选项内`)
    return [...value]
  }
  const scalar = param.type === 'number' && input === undefined && typeof value === 'number' ? String(value) : value
  const result = text(scalar, label, 128)
  checkText(result)
  if (param.type === 'number' && result !== '' && (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(result) || !Number.isFinite(Number(result)))) {
    throw Error(`${label}应为数字`)
  }
  return result
}

export function cleanDiscoveryParams(input: unknown): DiscoveryParam[] | undefined {
  if (input === undefined) return undefined
  if (!Array.isArray(input) || input.length > 20) throw Error('查询参数应为数组，最多 20 项')
  const seen = new Set<string>()
  return input.map((value, i) => {
    const row = object(value, `查询参数第 ${i + 1} 项`)
    const name = text(row.name, '参数标识', 32)
    if (!/^[A-Za-z][A-Za-z0-9_]{0,31}$/.test(name) || seen.has(name) || reserved(name) || sensitive(name) || builtins.has(name)) {
      throw Error('查询参数标识无效、重复或与内置变量冲突')
    }
    seen.add(name)
    const type = choice(row.type ?? 'select', ['select', 'multi-select', 'text', 'number'], '参数类型')
    const label = text(row.label, '参数名称', 24) || name
    const labelEn = text(row.labelEn, '英文参数名', 48)
    if (row.persist !== undefined && typeof row.persist !== 'boolean') throw Error('记住选择标记无效')
    const param: DiscoveryParam = { name, label, ...(labelEn && { labelEn }), type, ...(row.persist === true && { persist: true }) }
    if (type === 'select' || type === 'multi-select') {
      if (!Array.isArray(row.options) || !row.options.length || row.options.length > 300) throw Error('选择参数需要 1 到 300 个选项')
      const values = new Set<string>()
      param.options = row.options.map((item, j) => {
        const option = object(item, `参数选项第 ${j + 1} 项`)
        const value = text(option.value, '选项值', 64)
        if (!value || values.has(value) || (type === 'multi-select' && value.includes(','))) throw Error('选项值为空、重复或含有多选分隔符')
        values.add(value)
        const label = text(option.label, '选项名称', 64) || value
        const labelEn = text(option.labelEn, '英文选项名', 96)
        if (option.pinned !== undefined && typeof option.pinned !== 'boolean') throw Error('选项置顶标记无效')
        return { value, label, ...(labelEn && { labelEn }), ...(option.pinned && { pinned: true }) }
      })
    }
    return { ...param, default: discoveryParamValue({ ...param, default: row.default as DiscoveryParam['default'] }, undefined) }
  })
}

export function discoveryParamDefaults(rule: DiscoveryRule): DiscoveryParamValues {
  // The editor can contain incomplete drafts. Validate on test/save, not on every keystroke.
  return Object.fromEntries((rule.params ?? []).map(p => [p.name, p.default ?? (p.type === 'multi-select' ? [] : p.options?.[0]?.value ?? '')]))
}

export function paramVariables(values: DiscoveryParamValues): Record<string, string> {
  return Object.fromEntries(Object.entries(values).map(([name, value]) => [name, Array.isArray(value) ? value.join(',') : value]))
}

export function resolveDiscoveryParams(rule: DiscoveryRule, input: unknown, country?: string, captures?: Record<string, string>): DiscoveryParamValues {
  const supplied = input === undefined ? {} : object(input, '查询参数')
  const declared = rule.params ?? []
  for (const key of Object.keys(supplied)) {
    if (!declared.some(param => param.name === key)) throw Error(`未知查询参数：${key}`)
  }
  if (country !== undefined && (typeof country !== 'string' || !/^[a-z]{2}$/i.test(country))) throw Error('地区代码无效')
  const values: DiscoveryParamValues = {}
  for (const param of declared) {
    const { name } = param
    let value = discoveryParamValue(param, supplied[name])
    if (name === 'country' && country !== undefined) value = discoveryParamValue(param, country)
    // A captured identifier belongs to the link; it must still be an allowed option.
    if (captures && Object.hasOwn(captures, name)) {
      const captured = captures[name]
      value = discoveryParamValue(param, param.type === 'multi-select' ? captured.split(',') : captured)
    }
    values[name] = value
  }
  return values
}
