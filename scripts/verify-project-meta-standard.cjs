'use strict'

/* 共享的项目扩展信息标准：形态判定、按类型字段清单、MCP 入参校验。需先 tsc。 */
const assert = require('node:assert/strict')
const {
  projectMetaForm,
  projectMetaFieldSpecs,
  projectMetaFieldStates,
  projectMetaFieldHint,
  validateProjectMeta,
  projectMetaHasValue,
} = require('../dist/shared/project-meta-standard.js')

assert.equal(projectMetaForm([]), 'generic')
assert.equal(projectMetaForm(['Web']), 'web')
assert.equal(projectMetaForm(['iOS']), 'app')
assert.equal(projectMetaForm(['iOS', '安卓 APP']), 'app')
assert.equal(projectMetaForm(['SDK', 'iOS', 'Mac 桌面端']), 'sdk', 'SDK 支持 iOS 不能当 App 模板')
assert.equal(projectMetaForm(['Web', 'SDK']), 'sdk')
assert.equal(projectMetaForm(['Skills', 'Web']), 'skills')

const required = (types) => projectMetaFieldSpecs(types).filter((spec) => spec.level === 'required').map((spec) => spec.key)
const suggested = (types) => projectMetaFieldSpecs(types).filter((spec) => spec.level === 'suggested').map((spec) => spec.key)

assert.deepEqual(required(['iOS']), ['英文名称', '下载地址', 'Bundle ID'])
assert.deepEqual(required(['iOS', '安卓 APP']), ['英文名称', '下载地址', 'Bundle ID', '包名'])
assert.ok(required(['安卓 APP']).includes('包名') && !required(['安卓 APP']).includes('Bundle ID'))
assert.deepEqual(required(['鸿蒙 APP']), ['英文名称', '下载地址', '包名'])
assert.deepEqual(required(['微信小程序']), ['英文名称', 'AppID', '入口'])
assert.deepEqual(required(['Windows 桌面端']), ['英文名称', '下载地址'])
assert.ok(suggested(['Mac 桌面端']).includes('Bundle ID'), 'macOS 不是必然 App Store，Bundle ID 只建议')
assert.deepEqual(required(['Web']), ['英文名称', '访问地址'])
assert.deepEqual(required(['iOS', 'Web']), ['英文名称', '下载地址', 'Bundle ID', '访问地址'], '多选按设备族取并集')
assert.ok(required(['iOS', 'Web']).includes('访问地址') && required(['iOS', 'Web']).includes('下载地址'))
assert.ok(suggested(['Mac 桌面端']).includes('文档'))
assert.deepEqual(required(['SDK']), ['英文名称', '包名', '文档'])
assert.ok(!projectMetaFieldSpecs(['SDK', 'iOS']).some((spec) => spec.key === '下载地址'), 'SDK 不能吃 App 下载地址模板')
assert.deepEqual(required(['Skills']), ['英文名称', '安装地址', '文档'])
assert.ok(suggested(['Skills']).includes('适配宿主'))
assert.deepEqual(required([]), [], '未选类型不把任何字段标成必备')
assert.ok(projectMetaFieldSpecs([]).some((spec) => spec.key === 'Git 仓库'))
assert.equal(new Set(projectMetaFieldSpecs(['iOS', '安卓 APP', 'Web']).map((spec) => spec.key)).size,
  projectMetaFieldSpecs(['iOS', '安卓 APP', 'Web']).length, '字段列表不重复')
assert.ok(projectMetaFieldSpecs(['iOS']).find((spec) => spec.key === '下载地址').rows.includes('TestFlight'))

const good = validateProjectMeta({ 官网: 'https://example.com', 下载地址: { 'App Store': 'https://apps.apple.com/app/id1' } })
assert.equal(good.ok, true)
assert.deepEqual(good.meta.下载地址, { 'App Store': 'https://apps.apple.com/app/id1' })
assert.equal(validateProjectMeta({}).ok, true)
assert.equal(validateProjectMeta(null).ok, false)
assert.equal(validateProjectMeta([]).ok, false)
assert.equal(validateProjectMeta('x').ok, false)
assert.equal(validateProjectMeta({ meta: 1 }).ok, false)
assert.equal(validateProjectMeta({ a: ['x'] }).ok, false)
assert.equal(validateProjectMeta({ a: { b: { c: 'd' } } }).ok, false, '只允许一层分组')
assert.equal(validateProjectMeta({ a: { b: 1 } }).ok, false)
assert.equal(validateProjectMeta({ a: 'x', b: {} }).ok, true)

assert.equal(projectMetaHasValue({ 官网: 'https://example.com' }, '官网'), true)
assert.equal(projectMetaHasValue({ 官网: '   ' }, '官网'), false)
assert.equal(projectMetaHasValue({ 下载地址: { 'App Store': 'https://x' } }, '下载地址'), true)
assert.equal(projectMetaHasValue({ 下载地址: { 'App Store': '' } }, '下载地址'), false)
assert.equal(projectMetaHasValue(undefined, '官网'), false)

const legacy = { 基本信息: { 英文名称: 'Sample', 包名: 'com.example.sample' }, 开发与分发: { 下载地址: 'https://example.com/app', 仓库地址: 'https://example.com/git' } }
const apple = projectMetaFieldStates(legacy, ['iOS'])
for (const key of ['英文名称', 'Bundle ID', '下载地址', 'Git 仓库']) assert.equal(apple.get(key), true, key)
assert.equal(projectMetaHasValue(legacy, 'Bundle ID', ['iOS', '安卓 APP']), false)
assert.equal(projectMetaHasValue(legacy, 'Bundle ID', ['iOS', 'SDK']), false)
assert.equal(projectMetaHasValue({ 下载地址: { 官网: 'https://example.com/download' } }, '官网'), false)
assert.equal(projectMetaHasValue({ 'Git 仓库地址': 'https://example.com/git' }, 'Git 仓库'), true)
assert.equal(projectMetaHasValue({ 'Git 仓库': { '': 'https://example.com/git' } }, 'Git 仓库'), false)
assert.equal(projectMetaFieldStates({ 基本信息: { 英文名称: ' ' } }).get('英文名称'), false)
assert.equal(projectMetaFieldStates({ 下载地址: {} }).get('下载地址'), false)
assert.equal(projectMetaFieldHint('constructor', 'en'), '')
assert.match(projectMetaFieldHint(' 仓库地址 ', 'en'), /remote git/i)

console.log('PASS project meta standard: form priority, per-type required fields, one-level validation')
