/* 内存转译 TSX，验证扩展信息字段下拉、分组转换与资料卡。 */
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')

let locale = 'zh-CN'
const root = path.resolve(__dirname, '../src/renderer')
const cache = new Map()

/** 内存加载 renderer 模块；语言与图标用最小桩，其它相对依赖继续走同一加载器。 */
function load(file) {
  const filename = path.isAbsolute(file) ? file : path.resolve(root, file)
  if (cache.has(filename)) return cache.get(filename).exports
  const module = { exports: {} }
  cache.set(filename, module)
  const source = fs.readFileSync(filename, 'utf8')
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
    fileName: filename,
  }).outputText
  const localRequire = (name) => {
    if (name === 'react') return React
    if (name.endsWith('.css')) return {}
    if (name.endsWith('/use-locale')) return { useLocale: () => locale }
    if (name.endsWith('/i18n')) return {
      getLocale: () => locale,
      deviceLabel: (value) => value,
      messages: (table) => (key, params = {}) => {
        const pair = table[key]
        assert.ok(pair, `缺少词条 ${key}`)
        return pair[locale === 'en' ? 1 : 0].replace(/\{(\w+)\}/g, (_, name) => String(params[name]))
      },
    }
    if (name.endsWith('/common/ui')) return { Icon: () => null }
    if (name.endsWith('/common/deviceTypeIcons')) return { DEVICE_TYPE_ICONS: new Proxy({}, { get: () => () => null }) }
    if (name.startsWith('.')) {
      const base = path.resolve(path.dirname(filename), name)
      const target = [base, `${base}.ts`, `${base}.tsx`].find((candidate) => fs.existsSync(candidate) && fs.statSync(candidate).isFile())
      if (target) return load(target)
    }
    return require(name)
  }
  new Function('require', 'module', 'exports', js)(localRequire, module, module.exports)
  return module.exports
}

const meta = load('components/ProjectMetaCard.tsx')
const { metaToGroups, groupsToMeta, metaKeyOptions, groupMetaField, validateMetaGroups, MetaGroupsEditor, ProjectMetaCard } = meta
const { moveMetaGroup, moveMetaRow } = load('components/useMetaRowDrag.ts')

/* 空项目只有一行空输入，直接保存不产生资料。 */
const empty = metaToGroups({})
assert.equal(empty.length, 1)
assert.equal(empty[0].name, '')
assert.deepEqual(empty[0].rows, [{ key: '', value: '' }])
assert.deepEqual(groupsToMeta(empty), {})
const prefilled = metaToGroups({ 官网: 'https://example.com' })
assert.deepEqual(prefilled[0].rows, [{ key: '官网', value: 'https://example.com' }])
const grouped = metaToGroups({ 下载地址: { 'App Store': 'https://apps.apple.com/app/id1' } })
assert.equal(grouped[0].name, '下载地址')

const choices = (groups, types, g = 0, r = 0) => metaKeyOptions(groups, types)(groups[g], groups[g].rows[r])
const keys = (...args) => choices(...args).map(item => item.key)
assert.deepEqual(keys(empty, ['iOS']), ['英文名称', '下载地址', 'Bundle ID', '官网', '文档', 'Git 仓库'])
assert.deepEqual(choices(empty, ['iOS']).map(item => item.level), ['required','required','required','suggested','suggested','suggested'])
assert.deepEqual(keys(empty, []), ['英文名称', '官网', 'Git 仓库', '文档'])
assert.deepEqual(keys(empty, ['SDK', 'iOS']), ['英文名称', '包名', '文档', '官网', 'Git 仓库'])
const example = metaToGroups({ 'Bundle ID': '', 下载地址: '', 英文名称: '' })
assert.deepEqual(keys(example, ['iOS'], 0, 2), ['英文名称', '官网', '文档', 'Git 仓库'], '保留当前键和未使用项，过滤其它草稿')
assert.deepEqual(groupsToMeta(example), {})
grouped[0].rows.push({ key: '', value: '' })
assert.ok(keys(grouped, ['iOS'], 0, 1).includes('TestFlight'))
assert.ok(!keys(grouped, ['iOS'], 0, 1).includes('App Store'))
assert.ok(keys(grouped, ['iOS']).includes('App Store'))
assert.deepEqual(groupsToMeta(grouped), { 下载地址: { 'App Store': 'https://apps.apple.com/app/id1' } })

const original = { 下载地址: 'https://example.com/a', 英文名称: 'Example' }
const before = metaToGroups(original)
const channels = groupMetaField(before, 0)
assert.deepEqual(groupsToMeta(before), original, '转为分组不改输入数据')
assert.equal(channels[1].rows[0].value, original.下载地址)
assert.equal(validateMetaGroups(channels).message, 'missingFieldName', '旧值未命名不能静默丢弃')
channels[1].rows[0].key = 'App Store'
channels[1].rows[1] = { key: 'TestFlight', value: 'https://example.com/b' }
assert.equal(validateMetaGroups(channels), null)
assert.deepEqual(groupsToMeta(channels), { 英文名称: 'Example', 下载地址: { 'App Store': original.下载地址, TestFlight: 'https://example.com/b' } })
channels[1].rows[1].key = ' App Store '
assert.deepEqual(validateMetaGroups(channels), { message: 'duplicateFieldName', focus: { group: 1, row: 1 } })
assert.equal(validateMetaGroups(metaToGroups({ 组一: { 官网: 'a' }, 组二: { 官网: 'b' } })), null)
assert.equal(validateMetaGroups([...before, { name: '下载地址', rows: [] }]).message, 'groupNameConflict')
assert.equal(validateMetaGroups([...grouped, ...grouped]).message, 'duplicateGroupName')
const editor = groups => renderToStaticMarkup(React.createElement(MetaGroupsEditor, { types: ['iOS'], groups, onChange() {} }))
assert.match(editor(channels), /aria-invalid="true"/)
assert.match(editor(before), /转为分组/)
assert.match(editor(grouped), /添加普通字段/, '只有分组时也可加普通字段')
assert.match(editor(empty), /class="combo-input"/)
assert.match(editor(empty), /placeholder="分组名称（如：服务器信息）"/)
assert.match(editor(empty), /placeholder="值"/)
assert.match(editor(empty), /class="btn-ghost dash-meta-icon dash-meta-group-add"/)
assert.match(editor(empty), /aria-label="删除分组 · 未分组资料"/)
assert.doesNotMatch(editor(example), /<datalist|<select|扩展信息建议|添加全部/)
assert.equal((editor(example).match(/class="dash-meta-grip"/g) ?? []).length, 3)

// 移动使用原列表中的插入缝隙，向下拖时要扣除原位置。
const input = { A: 'one', B: 'two', C: 'three', 资料: { D: 'four', E: 'five' }, 更多: { A: 'duplicate' } }
const draft = metaToGroups(input)
assert.doesNotMatch(editor(empty), /dash-meta-group-grip/)
assert.equal((editor(draft).match(/class="dash-meta-group-grip"/g) ?? []).length, 3)
assert.equal(moveMetaGroup(draft, 1, 1), null)
assert.equal(moveMetaGroup(draft, 1, 2), null)
assert.equal(moveMetaGroup(draft, 0, -1), null)
assert.equal(moveMetaGroup(draft, 2, 4), null)
const sorted = moveMetaGroup(draft, 2, 0)
assert.deepEqual(sorted.position, { group: 0 })
assert.deepEqual(sorted.groups, [draft[2], draft[0], draft[1]])
assert.deepEqual(moveMetaGroup(sorted.groups, 0, 3).groups, draft)
assert.deepEqual(moveMetaGroup(draft, 0, 3).groups, [draft[1], draft[2], draft[0]])
assert.deepEqual(metaToGroups(JSON.parse(JSON.stringify(groupsToMeta(sorted.groups)))), sorted.groups, '未分组资料可保存在两组之间')
assert.deepEqual(metaToGroups({ 第一组: { a: '1' }, b: '2', 第二组: { c: '3' }, d: '4' }).map(g => g.name), ['第一组', '', '第二组'])
assert.deepEqual(draft, metaToGroups(input), '分组排序不改原数组或拆散字段')
assert.deepEqual(moveMetaGroup([draft[0], { name: '空组', rows: [] }], 1, 0).groups[0].rows, [])
const move = (groups, group, row, dest, gap) => moveMetaRow(groups, { group, row }, { group: dest, row: gap })
const order = groups => groups.map(group => group.rows.map(item => item.key))
assert.equal(move(draft, 0, 1, 0, 1), null)
assert.equal(move(draft, 0, 1, 0, 2), null)
assert.equal(move(draft, 0, 0, 1, 8), null)
assert.deepEqual(order(move(draft, 0, 0, 0, 3).groups)[0], ['B', 'C', 'A'])
assert.deepEqual(order(move(draft, 0, 2, 0, 0).groups)[0], ['C', 'A', 'B'])
const moved = move(draft, 0, 1, 1, 1)
assert.deepEqual(moved.position, { group: 1, row: 1 })
assert.deepEqual(order(moved.groups), [['A', 'C'], ['D', 'B', 'E'], ['A']])
assert.deepEqual(order(metaToGroups(groupsToMeta(moved.groups))), order(moved.groups))
assert.deepEqual(groupsToMeta(move(moved.groups, 1, 1, 0, 1).groups), input)
assert.equal(move(draft, 0, 0, 2, 0).error, 'duplicateFieldName')
assert.equal(move(metaToGroups({ Foo: { Foo: 'v' } }), 0, 0, -1, 0).error, 'groupNameConflict')
assert.deepEqual(groupsToMeta(move(metaToGroups({ 资料: { A: 'one' } }), 0, 0, -1, 0).groups), { A: 'one' })
for (const rows of [[], [{ key: '', value: '' }]]) {
  const toEmpty = move([...draft, { name: '新组', rows }], 2, 0, 3, rows.length)
  assert.deepEqual(toEmpty.groups[2].rows, [])
  assert.deepEqual(toEmpty.groups[3].rows, [{ key: 'A', value: 'duplicate' }])
}
assert.deepEqual(groupsToMeta(draft), input, '移动不能修改原表单或覆盖已有字段')

const legacy = { 基本信息: { 英文名称: 'Sample', 包名: 'com.example.sample' }, 开发与分发: { 下载地址: 'https://example.com', 仓库地址: 'https://example.com/git' } }
const legacyGroups = metaToGroups(legacy)
assert.deepEqual(keys(legacyGroups, ['iOS']), ['英文名称', '官网', '文档'])
locale = 'en'
assert.match(editor(before), /value="Download URL"/)
assert.deepEqual(groupsToMeta(before), original, '英文展示不能改写存储键')
locale = 'zh-CN'

/* 资料卡：未填的必备字段显示「待补」；填齐后不再提示；语言以徽标显示。 */
const cardHtml = (props) => renderToStaticMarkup(React.createElement(ProjectMetaCard, props))
const missingCard = cardHtml({ types: ['iOS'], meta: {} })
assert.match(missingCard, /对外发布前待补/)
assert.match(missingCard, /下载地址/)
assert.match(missingCard, /Bundle ID/)
assert.match(cardHtml({ types: ['iOS'], onEdit() {} }), /去补全/)
assert.doesNotMatch(cardHtml({ types: ['iOS'], meta: legacy }), /对外发布前待补/)
const completeCard = cardHtml({ types: ['iOS'], meta: { 英文名称: 'My App', 下载地址: 'https://apps.apple.com/app/id1', 'Bundle ID': 'com.example.app' } })
assert.doesNotMatch(completeCard, /对外发布前待补/)
const languageCard = cardHtml({ types: ['iOS'], languages: ['zh-Hans', 'en-US'], meta: {} })
assert.match(languageCard, /简体中文/)
assert.match(languageCard, /英文（美国）/)
locale = 'en'
assert.match(cardHtml({ types: ['iOS'], meta: {} }), /To add before release/)
locale = 'zh-CN'

const { ProjectLanguagesField } = load('components/ProjectLanguagesField.tsx')
const languages = (types, value) => renderToStaticMarkup(React.createElement(ProjectLanguagesField, { types, value, onChange() {} }))
assert.match(languages(['iOS'], []), /默认翻译为 en-US/)
assert.match(languages(['iOS'], ['zh-Hans']), /没有译文目标/)
assert.match(languages(['iOS'], ['zh-Hans', 'en-US']), /译文目标：英文（美国）/)
for (const types of [[], ['iPadOS'], ['Web'], ['Apple Watch']]) {
  const html = languages(types, ['ja'])
  assert.match(html, /未选择 iOS/)
  assert.match(html, /已选 1 个/)
  assert.doesNotMatch(html, /译文目标：/)
}

console.log('PASS project meta UI: typed dropdown, device and group options, validation, field and group reorder, round-trip')
