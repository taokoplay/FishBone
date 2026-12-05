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
