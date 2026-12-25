'use strict'

// After tsc: ELECTRON_RUN_AS_NODE=1 electron scripts/verify-discovery-collection.cjs
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { copyDiscoveryCollection, migrateDiscoveryCollection, writeDiscoveryFavorites, DISCOVERY_FAVORITES_FILE } = require('../dist/main/discovery/collection.js')
const { DiscoveryMediaCache } = require('../dist/main/discovery/media-cache.js')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')

const IMAGE = fs.readFileSync(path.join(__dirname, 'fixtures', 'xhs-cover-1.png'))
const IMAGE_URL = 'https://sns-webpic-qc.xhscdn.com/2026/find-collection.png'

test('discovery collection: migrates old App images and userData media into Asset/Find', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-find-migrate-'))
  try {
    const userData = path.join(root, 'profile')
    const library = path.join(root, 'FishBoneLib')
    const legacyApp = path.join(library, 'Asset', 'App')
    const target = path.join(library, 'Asset', 'Find')
    const oldCache = path.join(userData, 'discovery-media')
    fs.mkdirSync(path.join(legacyApp, '12345'), { recursive: true })
    fs.writeFileSync(path.join(legacyApp, '12345', 'icon-a.png'), 'app-image')
    fs.mkdirSync(path.join(oldCache, 'note-1'), { recursive: true })
    fs.writeFileSync(path.join(oldCache, 'note-1', 'video-0.mp4'), 'video-bytes')
    let migrated = false
    let cleared = false
    const settings = {
      discoveryCollectionPath: () => target,
      discoveryCollectionMigrated: () => migrated,
      legacyProjectCollectionPath: () => legacyApp,
      defaultProjectCollectionPath: () => legacyApp,
      clearLegacyProjectCollectionPath: () => { cleared = true },
      markDiscoveryCollectionMigrated: () => { migrated = true },
    }
    await migrateDiscoveryCollection(settings, userData)
    assert.equal(migrated, true)
    assert.equal(cleared, true)
    assert.equal(fs.existsSync(legacyApp), false, 'the default legacy App folder is moved, not duplicated')
    assert.equal(fs.readFileSync(path.join(target, '12345', 'icon-a.png'), 'utf8'), 'app-image', 'App icons/screenshots move into Find')
    assert.equal(fs.readFileSync(path.join(target, 'note-1', 'video-0.mp4'), 'utf8'), 'video-bytes', 'old discovery media follows the new collection root')
    assert.equal(fs.existsSync(oldCache), true, 'old userData cache is copied as a fallback backup')
    await migrateDiscoveryCollection(settings, userData)
    assert.equal(fs.readFileSync(path.join(target, 'note-1', 'video-0.mp4'), 'utf8'), 'video-bytes', 'repeat migration is a no-op')
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('discovery collection: copies merge without overwriting existing files and reject nesting', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-find-copy-'))
  try {
    const from = path.join(root, 'from')
    const to = path.join(root, 'to')
    fs.mkdirSync(path.join(from, 'nested'), { recursive: true })
    fs.mkdirSync(to, { recursive: true })
    fs.writeFileSync(path.join(from, 'same.txt'), 'new')
    fs.writeFileSync(path.join(to, 'same.txt'), 'keep')
    fs.writeFileSync(path.join(from, 'nested', 'extra.txt'), 'extra')
    await copyDiscoveryCollection(from, to)
    assert.equal(fs.readFileSync(path.join(to, 'same.txt'), 'utf8'), 'keep', 'existing destination files win')
    assert.equal(fs.readFileSync(path.join(to, 'nested', 'extra.txt'), 'utf8'), 'extra', 'missing files are copied recursively')
    await assert.rejects(() => copyDiscoveryCollection(to, path.join(to, 'inside')), /嵌套/)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('discovery collection: favorites manifest is a readable mirror with groups and items', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-find-manifest-'))
  try {
    const state = {
      rules: [], events: [], logs: [], rollbackIds: [],
      groups: [{ id: 'g1', name: '参考', color: '#6a68c6' }],
      items: [{ uid: 'red:note:1', id: '1', src: 'red', type: 'note', title: '收藏标题', author: '作者', url: 'https://www.xiaohongshu.com/explore/1', note: '备注', tags: ['设计'], groupIds: ['g1'] }],
    }
    await writeDiscoveryFavorites(root, state)
    const file = path.join(root, DISCOVERY_FAVORITES_FILE)
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
    assert.equal(parsed.version, 1)
    assert.deepEqual(parsed.groups, state.groups)
    assert.deepEqual(parsed.items, state.items)
    assert.ok(Number.isFinite(Date.parse(parsed.exportedAt)))
    assert.deepEqual(fs.readdirSync(root).filter(name => name.endsWith('.tmp')), [])
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})

test('discovery collection: media cache follows a dynamic root and stays readable after a move', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-find-root-'))
  const db = new ProjectDatabase(':memory:')
  try {
    let collection = path.join(root, 'Asset', 'Find')
    const cache = new DiscoveryMediaCache(() => collection, db.discovery, async () => new Response(IMAGE, { status: 200, headers: { 'content-type': 'image/png', 'content-length': String(IMAGE.length) } }))
    const uid = 'red:note:movable'
    const input = { uid, title: '可移动收藏', media: [{ slot: 'image-0', kind: 'image', url: IMAGE_URL }] }
    const cached = await cache.cache(input)
    assert.equal(cached.failed.length, 0)
    assert.equal(cache.rootPath(), path.resolve(collection))
    const moved = path.join(root, 'Relocated')
    await copyDiscoveryCollection(collection, moved)
    collection = moved
    assert.equal(cache.rootPath(), path.resolve(moved))
    const hit = await cache.lookup(input)
    assert.equal(hit.length, 1, 'lookup follows the new collection root after copying')
    const served = await cache.response(new Request(hit[0].localUrl))
    assert.equal(served.status, 200)
    assert.ok(Buffer.from(await served.arrayBuffer()).equals(IMAGE))
  } finally { db.close?.(); fs.rmSync(root, { recursive: true, force: true }) }
})
