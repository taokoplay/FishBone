'use strict'

/**
 * 接口文档识别的纯逻辑验证：文件名规则 + 正文特征。
 * 运行前先 `pnpm run build`（需要 dist/shared/openapi-parse.js）。
 */

const assert = require('assert')
const {
  isOpenApiFilePath, looksLikeOpenApiSource, isOpenApiSource,
} = require('../dist/shared/openapi-parse.js')

/* ── 文件名：带 openapi / swagger 中缀的 yaml/json 仍直接算接口文档 ── */
for (const path of [
  'openapi.yaml', 'openapi.json', 'swagger.yml', 'swagger.json',
  '技术方案/ios-app.openapi.yaml', 'api.openapi.json', 'API_OPENAPI.YAML',
]) {
  assert.strictEqual(isOpenApiFilePath(path), true, `${path} 应被文件名命中`)
}
for (const path of [
  'admin-app-versions.yaml', 'admin-auth.yaml', '技术方案/04-API域与接口清单.md',
  'openapis.yaml.bak', 'my-openapi-notes.md', 'openapi.md', 'opena pi.yaml', '',
]) {
  assert.strictEqual(isOpenApiFilePath(path), false, `${path} 不应只凭文件名命中`)
}

/* ── 正文：YAML 顶层键 / JSON 首层键 ── */
const POSITIVE = [
  'openapi: 3.0.3\ninfo:\n  title: x\n',
  '---\nopenapi: 3.0.3\n',
  '\uFEFFopenapi: 3.0.3\n',
  'swagger: "2.0"\ninfo: {}\n',
  '# 车本本后台接口\n\nopenapi: 3.0.3\n',
  '{"openapi":"3.0.3","paths":{}}',
  '\n  {\n  "swagger": "2.0"\n}\n',
]
for (const source of POSITIVE) {
  assert.strictEqual(looksLikeOpenApiSource(source), true, `应识别为接口文档：${JSON.stringify(source.slice(0, 24))}`)
}

const NEGATIVE = [
  '',
  null,
  undefined,
  'openapi: false\n',                       /* 同名开关字段不算 */
  'spec:\n  openapi: 3.0.3\n',               /* 嵌套键不算 */
  'version: 1\n# 兼容 openapi: 3.0.3 的网关\n',
  'hello openapi: 3.0.3 world',
  '{"name":"demo","rule":{"openapi":"3.0.3"}}',  /* JSON 首层键不是 openapi */
  'SELECT * FROM t WHERE openapi = 1;',
]
for (const source of NEGATIVE) {
  assert.strictEqual(looksLikeOpenApiSource(source), false, `不应识别为接口文档：${JSON.stringify(source)}`)
}

/* ── 联合判定：本次修复的核心场景（任意文件名的 OpenAPI 正文） ── */
assert.strictEqual(
  isOpenApiSource('技术方案/admin-app-versions.yaml', 'openapi: 3.0.3\ninfo:\n  title: 版本管理 API\npaths: {}\n'),
  true,
  'admin-app-versions.yaml 应因正文进接口视图',
)
assert.strictEqual(isOpenApiSource('openapi.yaml', ''), true, '文件名命中即可，无需正文')
assert.strictEqual(isOpenApiSource('config.yaml', 'server:\n  port: 8080\n'), false, '普通配置仍是源码')
assert.strictEqual(isOpenApiSource('接口说明.md', 'openapi: 3.0.3\n'), false, '非 yaml/json 不进接口视图')

console.log('verify-openapi-detect: OK')
