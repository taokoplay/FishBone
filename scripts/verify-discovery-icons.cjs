'use strict'

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const { DiscoveryIconCache } = require('../dist/main/discovery/icon-cache.js')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { DiscoveryService } = require('../dist/main/discovery/service.js')
const { discoveryPresets } = require('../dist/shared/discovery-presets.js')

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xL5kAAAAASUVORK5CYII=', 'base64')
const ICON = 'https://is1-ssl.mzstatic.com/image/thumb/App/100x100bb.jpg'
const json = payload => new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })

test('icon cache: downloads once, persists locally, validates URL and bytes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-icons-'))
  let calls = 0
  const cache = new DiscoveryIconCache(root, async () => { calls += 1; return new Response(PNG, { headers: { 'content-type': 'image/png' } }) })
  const local = cache.localUrl(ICON)
  assert.match(local, /^fishbone-media:\/\/discovery-icon\/[a-f0-9]{64}\?src=/)
  assert.equal(cache.localUrl('data:image/png;base64,' + PNG.toString('base64')), 'data:image/png;base64,' + PNG.toString('base64'))
  assert.equal(cache.localUrl('https://evil.example/icon.png'), 'https://evil.example/icon.png')
  assert.equal(cache.localUrl('http://is1-ssl.mzstatic.com/icon.png'), 'http://is1-ssl.mzstatic.com/icon.png')

  const [first, concurrent] = await Promise.all([cache.response(new URL(local)), cache.response(new URL(local))])
  assert.equal(first.status, 200)
  assert.equal(concurrent.status, 200)
  assert.equal(first.headers.get('content-type'), 'image/png')
  assert.ok(Buffer.from(await first.arrayBuffer()).equals(PNG), 'serves original image bytes')
  assert.equal(calls, 1, 'concurrent icon requests share one download')
  assert.ok(fs.readdirSync(root).some(name => name.endsWith('.png')), 'icon written to disk')

  const xhsIcon = 'https://sns-webpic-qc.xhscdn.com/2026/cover.webp'
  const xhsLocal = cache.localUrl(xhsIcon)
  assert.match(xhsLocal, /^fishbone-media:\/\/discovery-icon\//, 'official Xiaohongshu CDN cover is allowed')
  assert.equal((await cache.response(new URL(xhsLocal))).status, 200, 'cached Xiaohongshu cover can be served')
  assert.equal(cache.localUrl('http://sns-webpic-qc.xhscdn.com/2026/cover.webp'), 'http://sns-webpic-qc.xhscdn.com/2026/cover.webp', 'plain HTTP covers are not trusted directly')

  const restarted = new DiscoveryIconCache(root, async () => { throw new Error('must not fetch cached icon again') })
  const afterRestart = await restarted.response(new URL(local))
  assert.equal(afterRestart.status, 200)
  assert.ok(Buffer.from(await afterRestart.arrayBuffer()).equals(PNG), 'restart reads icon from disk')

  const badHash = 'fishbone-media://discovery-icon/' + 'a'.repeat(64) + '?src=' + Buffer.from('https://evil.example/x.png').toString('base64url')
  assert.equal((await cache.response(new URL(badHash))).status, 400, 'rejects disallowed source host')
  const tampered = local.replace(/src=.*/, 'src=' + Buffer.from('https://is1-ssl.mzstatic.com/image/other.png').toString('base64url'))
  assert.equal((await cache.response(new URL(tampered))).status, 400, 'hash and source must match')
  assert.equal((await cache.response(new URL('fishbone-media://saved-app/123/icon-00000000000000000000'))).status, 404, 'does not serve saved app images')

  let badCalls = 0
  const bad = new DiscoveryIconCache(fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-icons-bad-')), async () => {
    badCalls += 1
    return new Response('<html>not an image</html>', { status: 200, headers: { 'content-type': 'text/html' } })
  })
  const invalid = await bad.response(new URL(bad.localUrl(ICON)))
  assert.equal(invalid.status, 404, 'invalid image bytes are rejected')
  assert.equal(invalid.headers.get('cache-control'), 'no-store', 'failed icon response is not cached')
  assert.equal((await bad.response(new URL(bad.localUrl(ICON)))).status, 404, 'failed downloads are not cached')
  assert.equal(badCalls, 2, 'failed download may retry later')
})

test('discovery service localizes returned icon URLs without changing cached source data', async () => {
  const db = new ProjectDatabase(':memory:')
  const icons = new DiscoveryIconCache(fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-icons-service-')), async () => new Response(PNG, { headers: { 'content-type': 'image/png' } }))
  let chartCalls = 0
  const entry = {
    appleId: '1000000001', rank: 1, name: 'Alpha Notes', developer: 'Alpha Labs', iconUrl: ICON, genre: 'Productivity',
    rating: 4.7, ratingCount: 10, price: 0, priceText: 'Free', releaseDate: '2026-01-01', storeUrl: 'https://apps.apple.com/us/app/id1000000001',
  }
  const apple = {
    list: () => [],
    chart: async () => { chartCalls += 1; return { country: 'us', chart: 'top-free', entries: [entry], fetchedAt: new Date(1760000000000).toISOString(), source: 'marketing-tools', fromCache: false } },
    search: async () => [], previewApp: async () => null, reviews: async () => ({ reviews: [] }), versions: async () => ({ versions: [] }),
  }
  const service = new DiscoveryService(db, apple, { icons, confirmHost: async () => true, now: () => 1760000000000 })
  try {
    const rule = discoveryPresets().find(r => r.id === 'apple')
    const chart = rule.charts.find(c => c.enabled)
    const query = { source: 'apple', kind: 'list', chart: chart.label, params: { country: 'us' } }
    const first = await service.query(query)
    assert.equal(first.items.length, 1)
    assert.equal(first.items[0].iconUrl, icons.localUrl(ICON), 'renderer receives local icon cache URL')
    assert.ok(first.items[0].iconUrl.startsWith('fishbone-media://discovery-icon/'))
    assert.ok(!first.items[0].iconUrl.includes('mzstatic.com'), 'remote URL is hidden behind the local cache URL')
    const cached = await service.query(query)
    assert.equal(chartCalls, 1, 'second query uses result cache')
    assert.equal(cached.cached, true)
    assert.equal(cached.items[0].iconUrl, first.items[0].iconUrl, 'cached results still get a local icon URL')
    const image = await icons.response(new URL(cached.items[0].iconUrl))
    assert.equal(image.status, 200)
    assert.ok(Buffer.from(await image.arrayBuffer()).equals(PNG))
  } finally { service.close(); db.close?.() }
})
