#!/usr/bin/env node
/* 版本号排序（dist/shared/version-order.js）：
   默认表按「主.次.修订」从大到小；单个位数时与「去掉点当整数」完全一致，
   多位数段不能掉进 0.1.10 > 0.10.0 这种坑。 */
const assert = require('node:assert')
const { compareVersionNumbers, compareBuildNumbers } = require('../dist/shared/version-order.js')

/* 1. 常规版本号：大的在前 */
assert(compareVersionNumbers('3.0.0', '2.7.1') > 0, '3.0.0 应大于 2.7.1')
assert(compareVersionNumbers('2.6.5', '2.6.3') > 0, '2.6.5 应大于 2.6.3')
assert(compareVersionNumbers('2.7.0', '2.6.5') > 0, '次版本号优先于修订号')

/* 2. 相同版本号：相等（交给创建时间兜底） */
assert.equal(compareVersionNumbers('2.6.5', '2.6.5'), 0, '相同版本号应返回 0')

/* 3. 多位数修订号：0.1.10 大于 0.1.9（字面去点 110 > 19，同样正确） */
assert(compareVersionNumbers('0.1.10', '0.1.9') > 0, '0.1.10 应大于 0.1.9')

/* 4. 多位数次版本号：0.10.0 大于 0.1.10（字面去点会得到 100 < 110，排反） */
assert(compareVersionNumbers('0.10.0', '0.1.10') > 0, '0.10.0 应大于 0.1.10')
assert(compareVersionNumbers('0.13.5', '0.2.3') > 0, '0.13.5 应大于 0.2.3')

/* 5. 段数不一致 / 非数字段：按 0 补齐，不抛错 */
assert.equal(compareVersionNumbers('1.0', '1.0.0'), 0, '1.0 与 1.0.0 应视为同一版本')
assert.equal(compareVersionNumbers('2.x.0', '2.0.0'), 0, '非数字段按 0 处理')

/* 6. 降序排列整张表：结果必须严格按版本号从大到小 */
const versions = ['2.6.3', '0.1.9', '2.6.5', '3.0.0', '0.10.0', '0.1.10', '2.7.1', '0.13.5']
assert.deepEqual(
  [...versions].sort((a, b) => compareVersionNumbers(b, a)),
  ['3.0.0', '2.7.1', '2.6.5', '2.6.3', '0.13.5', '0.10.0', '0.1.10', '0.1.9'],
  '整表降序应为版本号从大到小',
)
assert.deepEqual(
  [...versions].sort(compareVersionNumbers),
  ['0.1.9', '0.1.10', '0.10.0', '0.13.5', '2.6.3', '2.6.5', '2.7.1', '3.0.0'],
  '整表升序应为版本号从小到大',
)

/* 7. 项目概况「最新版本」：按版本号取最大，而不是取列表首行（列表是手动位次排序） */
const latest = ['2.6.5', '1.0.0', '3.0.0', '2.7.1']
  .reduce((best, current) => (best === null || compareVersionNumbers(current, best) > 0 ? current : best), null)
assert.equal(latest, '3.0.0', '「最新版本」应取版本号最大的那条')

/* 8. 测试包 Build 号：自然序（数字段按数值），不能是字符串序；历史点分 Build 号同样按数值排 */
assert(compareBuildNumbers('15', '14') > 0, 'Build 15 应大于 Build 14')
assert(compareBuildNumbers('10', '9') > 0, 'Build 10 应大于 Build 9（不能按字符串把 10 排到 9 前面）')
assert(compareBuildNumbers('1.2.13', '1.2.9') > 0, '点分 Build 1.2.13 应大于 1.2.9')
assert(compareBuildNumbers('2', '1.2.9') > 0, 'Build 2 应大于 Build 1.2.9')
assert.equal(compareBuildNumbers('14', '14'), 0, '相同 Build 号应返回 0')
assert.deepEqual(
  ['1', '15', '9', '1.2.13', '14', '10', '2', '1.2.9'].sort((a, b) => compareBuildNumbers(b, a)),
  ['15', '14', '10', '9', '2', '1.2.13', '1.2.9', '1'],
  'Build 号降序应为自然序从大到小',
)
assert.deepEqual(
  ['1', '15', '9', '1.2.13', '14', '10', '2', '1.2.9'].sort(compareBuildNumbers),
  ['1', '1.2.9', '1.2.13', '2', '9', '10', '14', '15'],
  'Build 号升序应为自然序从小到大',
)

console.log('verify-version-order: 8 组断言全部通过（版本号逐段比较，默认降序；Build 号自然序；最新版本取最大）')
