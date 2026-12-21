/**
 * 版本号排序：按主 / 次 / 修订逐段做数值比较。
 *
 * 等价于「把点去掉当整数比较」——2.6.5 → 265、3.0.0 → 300——
 * 但段位是多位数时不会排错：字面去点会得到 0.1.10 → 110 > 0.10.0 → 100，
 * 这里逐段比较，0.10.0 仍然大于 0.1.10。
 */
export function compareVersionNumbers(left: string, right: string): number {
  const a = left.split('.').map((part) => Number.parseInt(part, 10) || 0)
  const b = right.split('.').map((part) => Number.parseInt(part, 10) || 0)
  const length = Math.max(a.length, b.length)
  for (let index = 0; index < length; index += 1) {
    const diff = (a[index] ?? 0) - (b[index] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/**
 * 版本号的零填充排序键：'0.10.0' → '000000.000010.000000'。
 *
 * SQL 里没有「逐段数值比较」，把每段补到 6 位后直接字符串比较即可得到同样的顺序；
 * 交给 SQLite 的 version_sort() 自定义函数使用，和上面的 compareVersionNumbers 同源。
 * 段位超过 6 位（> 999999）时补位失效，实际项目不会出现。
 */
export function versionSortKey(version: string): string {
  const parts = version.split('.').map((part) => Number.parseInt(part, 10) || 0)
  return [0, 1, 2].map((index) => String(parts[index] ?? 0).padStart(6, '0')).join('.')
}

/**
 * 测试包 Build 号的排序键：自然序（数字段按数值，其余按文本）。
 *
 * Build 号是自由字符串：自动分配的是 1、2、…、15，历史数据里还有 1.2.13 这种点分写法。
 * 直接字符串比较会把 10 排在 9 前面；这里把每个数字段补成 12 位，让
 * 9 < 10、1.2.9 < 1.2.13，数字段与文本段混排也有确定顺序。
 * 交给 SQLite 的 build_sort() 自定义函数使用，和 compareBuildNumbers 同源。
 */
export function buildSortKey(buildNumber: string): string {
  const chunks = String(buildNumber ?? '').trim().match(/\d+|\D+/g) ?? []
  return chunks
    .map((chunk) => (/^\d+$/.test(chunk) ? `0${chunk.padStart(12, '0')}` : `1${chunk}`))
    .join('\u0000')
}

/** Build 号比较：按 buildSortKey 的自然序，返回负数 / 0 / 正数 */
export function compareBuildNumbers(left: string, right: string): number {
  const a = buildSortKey(left)
  const b = buildSortKey(right)
  return a < b ? -1 : a > b ? 1 : 0
}
