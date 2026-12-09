'use strict'

const assert = require('assert')
const { knowledgeAgentKindFor, knowledgeAgentSnippet } = require('../dist/shared/knowledge-agent.js')

/* 文件条目 kind → Agent 路线：Markdown / 文本走 read_document，其余（含未知扩展名）按二进制 */
assert.strictEqual(knowledgeAgentKindFor('doc'), 'doc')
assert.strictEqual(knowledgeAgentKindFor('text'), 'doc')
assert.strictEqual(knowledgeAgentKindFor('image'), 'binary')
assert.strictEqual(knowledgeAgentKindFor('other'), 'binary')
assert.strictEqual(knowledgeAgentKindFor(null), 'binary')
assert.strictEqual(knowledgeAgentKindFor(undefined), 'binary')

/* 引用只有一行：怎么读由 MCP 连接说明与 fishbone-skills 技能定义，这里不再解释 */
const doc = knowledgeAgentSnippet({ projectId: 'p-1', path: '数据库设计/db_epub_notes EPUB 笔记表.md', kind: 'doc', absolutePath: '/Users/me/知识库/数据库设计/db_epub_notes EPUB 笔记表.md' })
assert.strictEqual(doc, '先读这篇 FishBone 知识库文档再继续（read_document）：project=p-1 path=数据库设计/db_epub_notes EPUB 笔记表.md')
assert.ok(!doc.includes('\n') && !doc.includes('/Users/me'), 'readable doc is a single line without the local path')

/* 目录：尾斜杠归一，避免「a//」 */
const dir = knowledgeAgentSnippet({ projectId: 'p-1', path: '数据库设计/', kind: 'dir' })
assert.strictEqual(dir, '先看这个 FishBone 知识库目录里有什么再继续：project=p-1 dir=数据库设计/')

/* 二进制与读锁：MCP 读不到，给本机路径 */
const binary = knowledgeAgentSnippet({ projectId: 'p-1', path: 'assets/封面.png', kind: 'binary', absolutePath: '/v/assets/封面.png' })
assert.strictEqual(binary, 'FishBone 知识库里的二进制文件，MCP 读不出，读本机文件再继续：/v/assets/封面.png')
const locked = knowledgeAgentSnippet({ projectId: 'p-1', path: '产品规划/机密.md', kind: 'doc', absolutePath: '/v/产品规划/机密.md', mcpReadDenied: true })
assert.strictEqual(locked, '这篇 FishBone 知识库文档禁止 MCP 读取，读本机文件再继续：/v/产品规划/机密.md')
const lockedDir = knowledgeAgentSnippet({ projectId: 'p-1', path: '产品规划/', kind: 'dir', absolutePath: '/v/产品规划', mcpReadDenied: true })
assert.strictEqual(lockedDir, '这篇 FishBone 知识库目录禁止 MCP 读取，读本机文件再继续：/v/产品规划')

/* 取不到本机路径时不输出 undefined，改为提示解锁 */
const noPath = knowledgeAgentSnippet({ projectId: 'p-1', path: '产品规划/机密.md', kind: 'doc', mcpReadDenied: true })
assert.ok(!noPath.includes('undefined') && noPath.includes('取消「禁止 MCP 读取」'), 'missing absolute path falls back to the unlock hint')

console.log('Knowledge agent reference verified: one-line doc/dir references carry project id and relative path only; binary and read-locked targets fall back to the local file path.')
