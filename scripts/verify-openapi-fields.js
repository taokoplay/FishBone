'use strict'

/**
 * 接口字段嵌套展开的纯逻辑验证：object / array<object> 递归进 children、
 * $ref 命名 schema 顺引用展开、allOf 合并基类字段、循环引用按深度截断。
 * 运行前先 `pnpm run build`（需要 dist/shared/openapi-parse.js）。
 */

const assert = require('assert')
const { apiDesignFromOpenApi } = require('../dist/shared/openapi-parse.js')

/* ── 场景一：内联嵌套对象 + 数组对象 ── */
const spec = {
  openapi: '3.0.3',
  info: { title: '字段展开验证', version: '1.0.0' },
  paths: {
    '/orders': {
      get: {
        summary: '订单列表',
        responses: {
          200: {
            description: 'OK',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['code', 'data'],
                  properties: {
                    code: { type: 'integer', description: '业务码' },
                    data: {
                      type: 'object',
                      description: '分页数据',
                      properties: {
                        total: { type: 'integer' },
                        items: {
                          type: 'array',
                          description: '订单清单',
                          items: {
                            type: 'object',
                            properties: {
                              id: { type: 'string' },
                              buyer: {
                                type: 'object',
                                properties: { name: { type: 'string' } },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
}

const design = apiDesignFromOpenApi(spec)
const fields = design.endpoints[0].responses[0].fields
assert.strictEqual(fields.length, 2, '顶层只有 code 与 data')
const data = fields.find((f) => f.name === 'data')
assert.ok(data, 'data 字段存在')
assert.strictEqual(data.type, 'object')
assert.ok(Array.isArray(data.children) && data.children.length === 2, 'data 应展开出 total 与 items 两个子字段')
const items = data.children.find((f) => f.name === 'items')
assert.strictEqual(items.type, 'array<object>', '数组元素是对象时类型标注 array<object>')
assert.ok(Array.isArray(items.children) && items.children.length === 2, 'items 应展开 array 元素的字段（id / buyer）')
const buyer = items.children.find((f) => f.name === 'buyer')
assert.ok(Array.isArray(buyer.children) && buyer.children.length === 1, 'buyer 继续递归到 name')
assert.strictEqual(buyer.children[0].name, 'name')
assert.strictEqual(fields.find((f) => f.name === 'code').children, undefined, '标量字段没有 children')

/* ── 场景二：$ref 命名 schema 顺引用展开 ── */
const refSpec = {
  openapi: '3.0.3',
  info: { title: 'Ref 展开', version: '1.0.0' },
  components: {
    schemas: {
      InsuranceDetail: {
        type: 'object',
        required: ['policyNo'],
        properties: {
          policyNo: { type: 'string', description: '保单号' },
          holder: { $ref: '#/components/schemas/Holder' },
        },
      },
      Holder: {
        type: 'object',
        properties: { name: { type: 'string' } },
      },
    },
  },
  paths: {
    '/insurance': {
      get: {
        responses: {
          200: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { data: { $ref: '#/components/schemas/InsuranceDetail' } },
                },
              },
            },
          },
        },
      },
    },
  },
}
const refFields = apiDesignFromOpenApi(refSpec).endpoints[0].responses[0].fields
const refData = refFields.find((f) => f.name === 'data')
assert.ok(Array.isArray(refData.children) && refData.children.length === 2, '$ref 指向的对象 schema 应展开出 policyNo / holder')
assert.strictEqual(refData.children.find((f) => f.name === 'policyNo').required, true, '被引 schema 的 required 保留')
const holder = refData.children.find((f) => f.name === 'holder')
assert.ok(holder.children.length === 1 && holder.children[0].name === 'name', '$ref 链上的嵌套继续递归')

/* ── 场景三：allOf 合并基类字段，required 取并集 ── */
const allOfSpec = {
  openapi: '3.0.3',
  info: { title: 'AllOf', version: '1.0.0' },
  components: {
    schemas: {
      Base: {
        type: 'object',
        required: ['requestId'],
        properties: { requestId: { type: 'string' } },
      },
      Extend: {
        allOf: [
          { $ref: '#/components/schemas/Base' },
          { type: 'object', required: ['code'], properties: { code: { type: 'integer' } } },
        ],
      },
    },
  },
  paths: {
    '/extend': {
      get: {
        responses: {
          200: {
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Extend' },
              },
            },
          },
        },
      },
    },
  },
}
const allOfFields = apiDesignFromOpenApi(allOfSpec).endpoints[0].responses[0].fields
assert.strictEqual(allOfFields.length, 2, 'allOf 合并出 requestId 与 code')
assert.ok(allOfFields.find((f) => f.name === 'requestId').required, '基类 required 保留')
assert.ok(allOfFields.find((f) => f.name === 'code').required, '子层 required 合并')

/* ── 场景四：循环引用（树形自引用）按深度截断，不死循环 ── */
const cyclicSpec = {
  openapi: '3.0.3',
  info: { title: 'Cyclic', version: '1.0.0' },
  components: {
    schemas: {
      Node: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          child: { $ref: '#/components/schemas/Node' },
        },
      },
    },
  },
  paths: {
    '/node': {
      get: {
        responses: {
          200: {
            content: {
              'application/json': {
                schema: { $ref: '#/components/schemas/Node' },
              },
            },
          },
        },
      },
    },
  },
}
const t0 = Date.now()
const cyclicFields = apiDesignFromOpenApi(cyclicSpec).endpoints[0].responses[0].fields
assert.ok(Date.now() - t0 < 3000, '循环引用必须快速返回')
/* name → child → name → …：沿 child 展开到深度上限后 child 不再带 children */
let depth = 0
let cursor = { children: cyclicFields }
while (cursor) {
  const child = (cursor.children ?? []).find((f) => f.name === 'child')
  if (!child || !child.children) break
  cursor = child
  depth += 1
  assert.ok(depth <= 8, '递归深度必须被截断')
}
assert.ok(depth >= 2, '自引用至少展开数层（实际 ' + depth + ' 层）')
const leafChild = cursor.children.find((f) => f.name === 'child')
assert.strictEqual(leafChild.children, undefined, '深度上限处 child 不再展开')

/* ── 场景五：自由对象（无 properties 的 object）不误报展开 ── */
const mapFields = apiDesignFromOpenApi({
  openapi: '3.0.3',
  info: { title: 'Map', version: '1.0.0' },
  paths: {
    '/map': {
      get: {
        responses: {
          200: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { extra: { type: 'object', additionalProperties: { type: 'string' } } },
                },
              },
            },
          },
        },
      },
    },
  },
}).endpoints[0].responses[0].fields
assert.strictEqual(mapFields.find((f) => f.name === 'extra').children, undefined, '无 properties 的自由对象没有 children')

console.log('verify-openapi-fields: OK')

/* ── 场景六：MCP endpoints 推送 → normalize 收 children → 序列化嵌套 schema → 解析回 children 闭环 ── */
const { normalizeApiDesign } = require('../dist/main/knowledge-design/api-design-normalize.js')
const { endpointsToOpenApi } = require('../dist/main/knowledge-design/design-files.js')
const pushed = {
  endpoints: [{
    method: 'GET',
    path: '/orders',
    summary: '订单列表',
    tags: ['订单'],
    responses: [{
      status: 200,
      description: 'OK',
      contentType: 'application/json',
      fields: [
        { name: 'code', type: 'integer', description: '业务码' },
        {
          name: 'data', type: 'object', description: '分页数据',
          children: [
            { name: 'total', type: 'integer' },
            {
              name: 'items', type: 'array<object>',
              children: [{ name: 'id', type: 'string' }],
            },
          ],
        },
      ],
    }],
  }],
}
const roundtrip = apiDesignFromOpenApi(endpointsToOpenApi(normalizeApiDesign(pushed), { projectName: '闭环' }))
const rtData = roundtrip.endpoints[0].responses[0].fields.find((f) => f.name === 'data')
assert.ok(rtData?.children?.length === 2, 'endpoints 推送的嵌套 children 应在落盘-解析后保留')
assert.strictEqual(rtData.children.find((f) => f.name === 'items').children[0].name, 'id', '两层 children 闭环保留')
console.log('verify-openapi-fields: endpoints roundtrip OK')
