#!/usr/bin/env node
'use strict'

/**
 * 项目收藏（App Store 排行与收录）后端验证：AppleStoreClient + ProjectDatabase（SQLite / Memory）+ SavedAppsService。
 *
 * 用本地 http.createServer 做 Apple API fixture，不访问外网。
 * 运行：先编译（tsc -p tsconfig.json），再
 *   ELECTRON_RUN_AS_NODE=1 electron scripts/verify-saved-apps.cjs
 *   或 node scripts/verify-saved-apps.cjs（本机 better-sqlite3 ABI 匹配时）
 */

const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')

const { AppleStoreClient } = require('../dist/main/appstore/apple-client.js')
const { SavedAppsService } = require('../dist/main/appstore/saved-apps.js')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')

const GHOST_ID = '100000099'

function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms) }) }

/* ─────────────────────────── Apple API fixture ─────────────────────────── */

const SEEDS = {
  '100000001': {
    name: 'Alpha', developer: 'Acme Inc.', bundleId: 'com.acme.alpha',
    countries: ['us', 'cn', 'jp', 'kr', 'gb', 'de'],
    names: { us: 'Alpha', cn: '阿尔法', jp: 'アルファ', kr: '알파', gb: 'Alpha UK', de: 'Alpha DE' },
    rating: 4.7, ratingCount: 12345, price: 0, priceText: 'Free', currency: 'USD',
    primaryGenre: 'Productivity', genres: ['Productivity', 'Utilities'],
    ageRating: '4+', version: '1.2.3', releaseDate: '2023-05-01', updatedAt: '2026-12-01',
    sizeBytes: 123456789, minOS: '16.0',
  },
  '100000002': {
    name: 'Beta', developer: 'Beta Labs', bundleId: 'com.beta.labs',
    countries: ['us', 'jp', 'gb'],
    names: { us: 'Beta', jp: 'ベータ', gb: 'Beta UK' },
    rating: 4.2, ratingCount: 678, price: 5.99, priceText: '$5.99', currency: 'USD',
    prices: { jp: { price: 800, priceText: '¥800', currency: 'JPY' } },
    primaryGenre: 'Utilities', genres: ['Utilities'],
    ageRating: '12+', version: '2.0.0', releaseDate: '2022-01-10', updatedAt: '2026-11-15',
    sizeBytes: 98765432, minOS: '17.0',
  },
  '100000003': {
    name: 'Gamma', developer: 'Gamma Studio', bundleId: 'com.gamma.studio',
    countries: ['us'],
    names: { us: 'Gamma' },
    rating: 3.9, ratingCount: 42, price: 0, priceText: 'Free', currency: 'USD',
    primaryGenre: 'Games', genres: ['Games'],
    ageRating: '9+', version: '0.9.1', releaseDate: '2025-06-01', updatedAt: '2026-10-01',
    sizeBytes: 5555555, minOS: '15.0',
  },
  '100000004': {
    name: 'Delta', developer: 'Delta Works', bundleId: 'com.delta.works',
    countries: ['us'],
    names: { us: 'Delta' },
    rating: 4.0, ratingCount: 100, price: 0, priceText: 'Free', currency: 'USD',
    primaryGenre: 'Finance', genres: ['Finance'],
    ageRating: '4+', version: '1.0.0', releaseDate: '2024-07-01', updatedAt: '2026-09-01',
    sizeBytes: 1000, minOS: '16.0',
  },
}

function lookupApp(id, cc) {
  const seed = SEEDS[id]
  if (!seed || seed.countries.indexOf(cc) < 0) return null
  const name = (seed.names && seed.names[cc]) || seed.name
  const priceInfo = (seed.prices && seed.prices[cc]) || { price: seed.price || 0, priceText: seed.priceText, currency: seed.currency }
  return {
    trackId: Number(id),
    trackName: name,
    artistName: seed.developer,
    sellerName: seed.developer + ' Seller',
    bundleId: seed.bundleId,
    description: seed.name + ' description in ' + cc,
    releaseNotes: seed.name + ' release notes in ' + cc,
    averageUserRating: seed.rating,
    userRatingCount: seed.ratingCount,
    price: priceInfo.price,
    currency: priceInfo.currency,
    formattedPrice: priceInfo.priceText,
    genres: seed.genres,
    primaryGenreName: seed.primaryGenre,
    contentAdvisoryRating: seed.ageRating,
    version: seed.version,
    releaseDate: seed.releaseDate + 'T00:00:00Z',
    currentVersionReleaseDate: seed.updatedAt + 'T08:00:00Z',
    fileSizeBytes: seed.sizeBytes,
    minimumOsVersion: seed.minOS,
    languageCodesISO2A: ['EN', 'ZH'],
    screenshotUrls: ['https://cdn.example/' + id + '/' + cc + '/1.png', 'https://cdn.example/' + id + '/' + cc + '/2.png'],
    ipadScreenshotUrls: ['https://cdn.example/' + id + '/' + cc + '/ipad.png'],
    artworkUrl512: 'https://cdn.example/' + id + '/' + cc + '/512.png',
    artworkUrl100: 'https://cdn.example/' + id + '/' + cc + '/100.png',
    trackViewUrl: 'https://apps.apple.com/' + cc + '/app/' + seed.name.toLowerCase() + '/id' + id + '?uo=4&mt=8',
  }
}

function marketingFeed(cc, chart) {
  const ids = chart === 'top-free'
    ? (cc === 'us' ? ['100000001', '100000002', '100000003', GHOST_ID] : ['100000001', '100000002'])
    : (cc === 'us' ? ['100000002', '100000003'] : ['100000001'])
  const results = ids.map(function (id) {
    if (id === GHOST_ID) {
      return {
        id: id, name: 'Ghost App', artistName: 'Ghost Dev',
        artworkUrl100: 'https://cdn.example/ghost/100.png',
        url: 'https://apps.apple.com/us/app/ghost/id' + id + '?uo=4',
        genres: [{ name: 'Lifestyle' }], releaseDate: '2024-02-02T00:00:00Z',
      }
    }
    const seed = SEEDS[id]
    return {
      id: id,
      name: 'Feed ' + seed.name + ' ' + cc,
      artistName: 'Feed ' + seed.developer,
      artworkUrl100: 'https://feed.example/' + id + '/100.png',
      url: 'https://apps.apple.com/' + cc + '/app/' + seed.name.toLowerCase() + '/id' + id + '?uo=4',
      genres: [{ name: seed.primaryGenre }],
      releaseDate: seed.releaseDate + 'T00:00:00Z',
    }
  })
  return { feed: { title: 'Top Apps', results: results } }
}

function legacyEntry(id, cc) {
  const seed = SEEDS[id]
  return {
    'im:name': { label: 'Legacy ' + (seed ? seed.name : 'Unknown') },
    'im:image': [
      { label: 'https://legacy.example/' + id + '/55.png' },
      { label: 'https://legacy.example/' + id + '/100.png' },
    ],
    'im:artist': { label: 'Legacy Dev' },
    'im:price': { label: 'Free' },
    'im:releaseDate': { label: '2024-03-04T05:06:07-08:00' },
    id: { label: 'https://apps.apple.com/' + cc + '/app/x/id' + id + '?uo=2', attributes: { 'im:id': id, 'im:bundleId': 'ignored' } },
    link: [
      { attributes: { rel: 'self', href: 'https://example.com/self' } },
      { attributes: { rel: 'alternate', href: 'https://apps.apple.com/' + cc + '/app/x/id' + id + '?uo=2' } },
    ],
    category: { attributes: { label: 'FeedCategory', term: 'FeedCategory' } },
  }
}

function legacyGhostEntry() {
  return {
    'im:name': { label: 'Legacy Ghost' },
    'im:image': [{ label: 'https://legacy.example/ghost/55.png' }, { label: 'https://legacy.example/ghost/100.png' }],
    'im:artist': { label: 'Ghost Feed Dev' },
    'im:releaseDate': { label: '2024-03-04T05:06:07-08:00' },
    id: { attributes: { 'im:id': GHOST_ID } },
    link: [{ attributes: { rel: 'alternate', href: 'https://apps.apple.com/us/app/ghost/id' + GHOST_ID + '?uo=2' } }],
    category: { attributes: { label: 'Lifestyle' } },
  }
}

function legacyJpEntry() {
  /* 旧版 RSS 的 entry 可能是单个对象、im:image / link 也可能是单对象：一起覆盖 */
  const entry = legacyEntry('100000001', 'jp')
  entry['im:image'] = { label: 'https://legacy.example/100000001/100.png' }
  entry.link = { attributes: { rel: 'alternate', href: 'https://apps.apple.com/jp/app/x/id100000001?uo=2' } }
  return entry
}

const requestLog = []
const searchAttempts = new Map()
let failCountries = new Set()
const reviewAttempts = new Map()
const versionsAttempts = new Map()

/** 评价 fixture：45 条（20 + 20 + 5），rating 1..5 循环；sort 行为与 Apple 代理同形。 */
function reviewFixture(id, country, sort) {
  let rows = Array.from({ length: 45 }, function (_, i) {
    return {
      id: 'rev-' + country + '-' + (i + 1),
      type: 'user-reviews',
      attributes: {
        date: '2026-12-' + String(20 - Math.floor(i / 3)).padStart(2, '0') + 'T0' + (i % 9) + ':00:00Z',
        isEdited: i % 7 === 0,
        rating: (i % 5) + 1,
        review: 'Review body ' + (i + 1) + ' for ' + id,
        title: 'Review title ' + (i + 1),
        userName: 'reviewer' + (i + 1),
      },
    }
  })
  if (sort === 'helpful') rows = rows.slice().sort(function (a, b) { return b.attributes.rating - a.attributes.rating || a.id.localeCompare(b.id) })
  if (sort === 'favorable') rows = rows.filter(function (r) { return r.attributes.rating >= 4 })
  if (sort === 'critical') rows = rows.filter(function (r) { return r.attributes.rating <= 2 })
  return rows
}

function startFixtureServer() {
  const server = http.createServer(function (req, res) {
    const url = new URL(req.url, 'http://127.0.0.1')
    const pathname = url.pathname
    requestLog.push({ pathname: pathname, search: url.search, query: url.searchParams, at: Date.now() })
    function json(status, body, headers) {
      res.writeHead(status, Object.assign({ 'content-type': 'application/json; charset=utf-8' }, headers || {}))
      res.end(JSON.stringify(body))
    }
    let match = /^\/api\/v2\/([a-z]{2})\/apps\/(top-free|top-paid)\/100\/apps\.json$/.exec(pathname)
    if (match) {
      if (match[1] === 'zz') return json(404, { error: 'not found' })
      return json(200, marketingFeed(match[1], match[2]))
    }
    match = /^\/([a-z]{2})\/rss\/topgrossingapplications\/limit=100\/json$/.exec(pathname)
    if (match) {
      const cc = match[1]
      if (cc === 'zz') return json(200, { feed: {} })
      if (cc === 'us') return json(200, { feed: { entry: [legacyEntry('100000001', 'us'), legacyEntry('100000002', 'us'), legacyGhostEntry()] } })
      if (cc === 'jp') return json(200, { feed: { entry: legacyJpEntry() } })
      return json(200, { feed: { entry: [] } })
    }
    if (pathname === '/lookup') {
      const cc = url.searchParams.get('country') || ''
      if (failCountries.has(cc)) return json(500, { error: 'boom' })
      const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean)
      const results = []
      for (const id of ids) {
        if (id === '200000000' || id === '200000200') {
          results.push({ trackId: Number(id), trackName: 'Batch ' + id, artistName: 'Batch Dev', artworkUrl512: 'https://cdn.example/batch.png', primaryGenreName: 'Utilities', averageUserRating: 4, userRatingCount: 10, price: 0, formattedPrice: 'Free', trackViewUrl: 'https://apps.apple.com/' + cc + '/app/batch/id' + id + '?uo=4' })
          continue
        }
        const app = lookupApp(id, cc)
        if (app) results.push(app)
      }
      return json(200, { resultCount: results.length, results: results })
    }
    if (pathname === '/search') {
      const term = url.searchParams.get('term') || ''
      const cc = url.searchParams.get('country') || 'us'
      const attempts = (searchAttempts.get(term) || 0) + 1
      searchAttempts.set(term, attempts)
      if (term === 'flaky429' && attempts === 1) return json(429, { error: 'rate limited' }, { 'retry-after': '1' })
      if (term === 'flaky500' && attempts <= 2) return json(500, { error: 'boom' })
      if (term === 'always500') return json(500, { error: 'always' })
      if (term === 'retryafter0' && attempts === 1) return json(429, { error: 'slow down' }, { 'retry-after': '0' })
      const results = term === 'hello world'
        ? [lookupApp('100000001', cc)].filter(Boolean)
        : [lookupApp('100000001', cc), lookupApp('100000002', cc)].filter(Boolean)
      return json(200, { resultCount: results.length, results: results })
    }
    match = /^\/api\/apps\/v1\/catalog\/([a-z]{2})\/apps\/(\d+)\/reviews$/.exec(pathname)
    if (match) {
      const cc = match[1]
      const id = match[2]
      const attempts = (reviewAttempts.get(cc) || 0) + 1
      reviewAttempts.set(cc, attempts)
      if (cc === 'af') return json(404, { errors: [{ id: 'x', title: 'No related resources', detail: 'No related resources found for reviews', status: '404', code: '40403' }] })
      if (cc === 'fr' && attempts === 1) return json(429, { error: 'API capacity exceeded' }, { 'retry-after': '0' })
      const sort = url.searchParams.get('sort') || 'recent'
      const offset = Number(url.searchParams.get('offset') || 0)
      const limit = Number(url.searchParams.get('limit') || 20)
      if (limit > 20) return json(400, { errors: [{ title: 'Bad Request' }] })
      const all = reviewFixture(id, cc, sort)
      const page = all.slice(offset, offset + limit)
      const next = offset + limit < all.length ? '/v1/catalog/' + cc + '/apps/' + id + '/reviews?offset=' + (offset + limit) : undefined
      return json(200, next ? { next: next, data: page } : { data: page })
    }
    match = /^\/api\/apps\/v1\/catalog\/([a-z]{2})\/apps\/(\d+)$/.exec(pathname)
    if (match && url.searchParams.get('extend') === 'versionHistory' && url.searchParams.get('platform') === 'iphone') {
      const cc = match[1]
      const attempts = (versionsAttempts.get(cc) || 0) + 1
      versionsAttempts.set(cc, attempts)
      if (cc === 'af') return json(404, { errors: [{ title: 'No related resources', status: '404' }] })
      if (cc === 'fr' && attempts === 1) return json(429, { error: 'API capacity exceeded' }, { 'retry-after': '0' })
      const history = Array.from({ length: 25 }, function (_, i) {
        return {
          externalVersionId: 900000 - i,
          releaseDate: '2026-' + String(12 - Math.floor(i / 3)).padStart(2, '0') + '-01',
          releaseNotes: i === 0 ? 'Long notes. '.repeat(20) : 'Version ' + (25 - i) + ' notes',
          releaseTimestamp: '2026-12-01T10:00:00Z',
          versionDisplay: (25 - i) + '.0.' + i,
        }
      })
      return json(200, { data: [{ id: match[2], type: 'apps', attributes: { platformAttributes: { ios: { versionHistory: history } } } }] })
    }
    if (pathname === '/translate_a/single') {
      /* Google fixture：固定 500 → 服务标记不可用并回退 MyMemory */
      return json(500, { error: 'unreachable' })
    }
    if (pathname === '/get') {
      const q = url.searchParams.get('q') || ''
      if (q === 'BOOM') return json(200, { responseStatus: 500, responseData: { translatedText: '' }, responseDetails: 'boom' })
      if (/QUOTA/.test(q)) return json(200, { responseStatus: 200, responseData: { translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY' }, responseDetails: '' })
      return json(200, { responseStatus: 200, responseData: { translatedText: 'ZH[' + q.slice(0, 40) + ']' }, responseDetails: '' })
    }
    return json(404, { error: 'unknown route ' + pathname })
  })
  return new Promise(function (resolve) {
    server.listen(0, '127.0.0.1', function () {
      const address = server.address()
      resolve({ server: server, base: 'http://127.0.0.1:' + address.port })
    })
  })
}

/* ─────────────────────────── 1. AppleStoreClient ─────────────────────────── */

async function verifyClient(endpoints) {
  function newClient(overrides) {
    return new AppleStoreClient(Object.assign({
      minIntervalMs: 0, maxPerMinute: 0, timeoutMs: 3000, endpoints: endpoints,
      retryDelaysMs: [5, 5, 5], lookupCacheTtlMs: 0,
    }, overrides || {}))
  }
  const client = newClient()

  /* — RSS v2 top-free：lookup 补齐 + 缺失回退 feed — */
  requestLog.length = 0
  const free = await client.chart('US', 'top-free')
  assert.equal(free.source, 'marketing-tools')
  assert.equal(free.entries.length, 4)
  assert.deepEqual(free.entries.map(function (e) { return e.rank }), [1, 2, 3, 4])
  const e1 = free.entries[0]
  assert.equal(e1.appleId, '100000001')
  assert.equal(e1.name, 'Alpha', 'lookup trackName 覆盖 feed name')
  assert.equal(e1.developer, 'Acme Inc.')
  assert.equal(e1.iconUrl, 'https://cdn.example/100000001/us/512.png', 'lookup artworkUrl512 优先')
  assert.equal(e1.genre, 'Productivity')
  assert.equal(e1.rating, 4.7)
  assert.equal(e1.ratingCount, 12345)
  assert.equal(e1.price, 0)
  assert.equal(e1.priceText, 'Free')
  assert.equal(e1.releaseDate, '2023-05-01')
  assert.equal(e1.storeUrl, 'https://apps.apple.com/us/app/alpha/id100000001?mt=8', '去掉 uo 保留 mt')
  const e2 = free.entries[1]
  assert.equal(e2.appleId, '100000002')
  assert.equal(e2.name, 'Beta')
  assert.equal(e2.price, 5.99)
  assert.equal(e2.priceText, '$5.99')
  const e4 = free.entries[3]
  assert.equal(e4.appleId, GHOST_ID)
  assert.equal(e4.name, 'Ghost App', 'lookup 缺失回退 feed name')
  assert.equal(e4.developer, 'Ghost Dev')
  assert.equal(e4.iconUrl, 'https://cdn.example/ghost/100.png')
  assert.equal(e4.genre, 'Lifestyle')
  assert.equal(e4.rating, 0)
  assert.equal(e4.ratingCount, 0)
  assert.equal(e4.price, 0)
  assert.equal(e4.priceText, '')
  assert.equal(e4.releaseDate, '2024-02-02')
  assert.equal(e4.storeUrl, 'https://apps.apple.com/us/app/ghost/id100000099')
  assert.equal(requestLog.filter(function (r) { return r.pathname === '/api/v2/us/apps/top-free/100/apps.json' }).length, 1)
  let lookupLogs = requestLog.filter(function (r) { return r.pathname === '/lookup' })
  assert.equal(lookupLogs.length, 1, '一个榜只发一次批量 lookup')
  assert.equal(lookupLogs[0].query.get('country'), 'us')
  assert.deepEqual(lookupLogs[0].query.get('id').split(','), ['100000001', '100000002', '100000003', GHOST_ID])

  /* — lookup 字段映射 — */
  const looked = await client.lookup(['100000001'], 'us')
  assert.equal(looked.length, 1)
  const la = looked[0]
  assert.equal(la.appleId, '100000001')
  assert.equal(typeof la.appleId, 'string')
  assert.equal(la.bundleId, 'com.acme.alpha')
  assert.equal(la.name, 'Alpha')
  assert.equal(la.developer, 'Acme Inc.')
  assert.equal(la.description, 'Alpha description in us')
  assert.equal(la.releaseNotes, 'Alpha release notes in us')
  assert.equal(la.rating, 4.7)
  assert.equal(la.ratingCount, 12345)
  assert.equal(la.price, 0)
  assert.equal(la.currency, 'USD')
  assert.equal(la.priceText, 'Free')
  assert.deepEqual(la.genres, ['Productivity', 'Utilities'])
  assert.equal(la.primaryGenre, 'Productivity')
  assert.equal(la.ageRating, '4+')
  assert.equal(la.version, '1.2.3')
  assert.equal(la.releaseDate, '2023-05-01')
  assert.equal(la.updatedAt, '2026-12-01')
  assert.equal(la.sizeBytes, 123456789)
  assert.equal(la.minOS, '16.0')
  assert.deepEqual(la.languageCodes, ['EN', 'ZH'])
  assert.deepEqual(la.screenshotUrls, ['https://cdn.example/100000001/us/1.png', 'https://cdn.example/100000001/us/2.png'])
  assert.deepEqual(la.ipadScreenshotUrls, ['https://cdn.example/100000001/us/ipad.png'])
  assert.equal(la.artworkUrl, 'https://cdn.example/100000001/us/512.png')
  assert.equal(la.trackViewUrl, 'https://apps.apple.com/us/app/alpha/id100000001?mt=8')
  assert.equal(la.sellerName, 'Acme Inc. Seller')

  /* — top-paid 走 Marketing RSS 的 top-paid 路径 — */
  requestLog.length = 0
  const paid = await client.chart('us', 'top-paid')
  assert.equal(paid.source, 'marketing-tools')
  assert.equal(paid.entries.length, 2)
  assert.equal(paid.entries[0].appleId, '100000002')
  assert.equal(paid.entries[1].appleId, '100000003')
  assert.equal(requestLog.filter(function (r) { return r.pathname === '/api/v2/us/apps/top-paid/100/apps.json' }).length, 1)

  /* — legacy top-grossing：entry 为数组 — */
  requestLog.length = 0
  const grossing = await client.chart('us', 'top-grossing')
  assert.equal(grossing.source, 'legacy-rss')
  assert.equal(grossing.entries.length, 3)
  const g1 = grossing.entries[0]
  assert.equal(g1.appleId, '100000001')
  assert.equal(g1.name, 'Alpha')
  assert.equal(g1.developer, 'Acme Inc.')
  assert.equal(g1.genre, 'Productivity')
  assert.equal(g1.rating, 4.7)
  assert.equal(g1.storeUrl, 'https://apps.apple.com/us/app/alpha/id100000001?mt=8')
  const g3 = grossing.entries[2]
  assert.equal(g3.appleId, GHOST_ID)
  assert.equal(g3.name, 'Legacy Ghost')
  assert.equal(g3.developer, 'Ghost Feed Dev')
  assert.equal(g3.iconUrl, 'https://legacy.example/ghost/100.png', 'im:image 取最后一项')
  assert.equal(g3.genre, 'Lifestyle', 'category.attributes.label')
  assert.equal(g3.releaseDate, '2024-03-04', 'im:releaseDate 归一为 YYYY-MM-DD')
  assert.equal(g3.storeUrl, 'https://apps.apple.com/us/app/ghost/id100000099', 'link rel=alternate 去掉 uo')
  assert.equal(g3.rating, 0)
  assert.equal(g3.priceText, '')
  assert.equal(requestLog.filter(function (r) { return r.pathname === '/us/rss/topgrossingapplications/limit=100/json' }).length, 1)
  assert.equal(requestLog.filter(function (r) { return r.pathname === '/lookup' }).length, 1)

  /* — legacy top-grossing：entry 为单个对象 + im:image / link 为单对象 — */
  const jpGross = await client.chart('jp', 'top-grossing')
  assert.equal(jpGross.source, 'legacy-rss')
  assert.equal(jpGross.entries.length, 1)
  const jg = jpGross.entries[0]
  assert.equal(jg.appleId, '100000001')
  assert.equal(jg.name, 'アルファ')
  assert.equal(jg.developer, 'Acme Inc.')
  assert.equal(jg.releaseDate, '2023-05-01')
  assert.equal(jg.storeUrl, 'https://apps.apple.com/jp/app/alpha/id100000001?mt=8')

  /* — 实验性来源失败 / 官方源 4xx 抛错 — */
  await assert.rejects(function () { return client.chart('zz', 'top-grossing') }, /旧版 RSS 返回格式异常/)
  await assert.rejects(function () { return client.chart('zz', 'top-free') }, /HTTP 404/)
  await assert.rejects(function () { return client.chart('us', 'nope') }, /未知的榜单类型/)

  /* — lookup 批量：201 个 id 拆成 200 + 1 两批；无效 id 静默缺失 — */
  requestLog.length = 0
  const batchIds = Array.from({ length: 201 }, function (_, i) { return String(200000000 + i) })
  const batch = await client.lookup(batchIds, 'us')
  assert.deepEqual(batch.map(function (a) { return a.appleId }), ['200000000', '200000200'])
  let batchLogs = requestLog.filter(function (r) { return r.pathname === '/lookup' })
  assert.equal(batchLogs.length, 2)
  assert.equal(batchLogs[0].query.get('id').split(',').length, 200)
  assert.equal(batchLogs[1].query.get('id'), '200000200')
  assert.equal(batchLogs[0].query.get('country'), 'us')
  requestLog.length = 0
  assert.deepEqual(await client.lookup([], 'us'), [])
  assert.equal(requestLog.length, 0)
  const mixed = await client.lookup(['abc', '100000001', '100000001'], 'us')
  assert.deepEqual(mixed.map(function (a) { return a.appleId }), ['100000001'])
  assert.equal(requestLog.filter(function (r) { return r.pathname === '/lookup' }).length, 1)

  /* — search 映射 + 空关键词 + 参数编码 — */
  requestLog.length = 0
  const searched = await client.search('alpha', 'US')
  assert.equal(searched.length, 2)
  const sa = searched[0]
  assert.equal(sa.appleId, '100000001')
  assert.equal(sa.name, 'Alpha')
  assert.equal(sa.developer, 'Acme Inc.')
  assert.equal(sa.iconUrl, 'https://cdn.example/100000001/us/512.png')
  assert.equal(sa.genre, 'Productivity')
  assert.equal(sa.rating, 4.7)
  assert.equal(sa.ratingCount, 12345)
  assert.equal(sa.price, 0)
  assert.equal(sa.priceText, 'Free')
  assert.equal(sa.storeUrl, 'https://apps.apple.com/us/app/alpha/id100000001?mt=8')
  let searchLog = requestLog.filter(function (r) { return r.pathname === '/search' })[0]
  assert.equal(searchLog.query.get('term'), 'alpha')
  assert.equal(searchLog.query.get('country'), 'us')
  assert.equal(searchLog.query.get('media'), 'software')
  assert.equal(searchLog.query.get('entity'), 'software')
  assert.equal(searchLog.query.get('limit'), '25')
  requestLog.length = 0
  await client.search('hello world', 'us')
  assert.ok(requestLog[0].search.indexOf('term=hello%20world') >= 0, 'term 要 encodeURIComponent')
  requestLog.length = 0
  assert.deepEqual(await client.search('   ', 'us'), [])
  assert.equal(requestLog.length, 0, '空 term 不发请求')

  /* — 串行 + 最小间隔限流 — */
  const rateClient = newClient({ minIntervalMs: 70 })
  requestLog.length = 0
  await Promise.all(['alpha', 'alpha', 'beta', 'gamma'].map(term => rateClient.search(term, 'us')))
  assert.deepEqual(requestLog.map(r => r.query.get('term')), ['alpha', 'beta', 'gamma'], '只合并相同的并发查询')
  const searchTimes = requestLog.filter(function (r) { return r.pathname === '/search' }).map(function (r) { return r.at })
  assert.equal(searchTimes.length, 3)
  assert.ok(searchTimes[1] - searchTimes[0] >= 55, 'minIntervalMs 间隔不足：' + (searchTimes[1] - searchTimes[0]))
  assert.ok(searchTimes[2] - searchTimes[1] >= 55, 'minIntervalMs 间隔不足：' + (searchTimes[2] - searchTimes[1]))

  /* — 重试：429 尊重 Retry-After 秒数 — */
  const retryClient = newClient({ retryDelaysMs: [10, 10, 10] })
  let started = Date.now()
  const flaky429 = await retryClient.search('flaky429', 'us')
  let elapsed = Date.now() - started
  assert.equal(flaky429.length, 2)
  assert.equal(searchAttempts.get('flaky429'), 2)
  assert.ok(elapsed >= 900, '应尊重 Retry-After: 1（实际 ' + elapsed + 'ms）')

  /* — 重试：5xx 两次后成功 — */
  started = Date.now()
  const flaky500 = await retryClient.search('flaky500', 'us')
  assert.equal(flaky500.length, 2)
  assert.equal(searchAttempts.get('flaky500'), 3)
  assert.ok(Date.now() - started < 1000)

  /* — 重试：连续 5xx 共 4 次尝试（1 初始 + 3 重试）后抛错 — */
  const failClient = newClient({ retryDelaysMs: [1, 1, 1] })
  await assert.rejects(function () { return failClient.search('always500', 'us') }, /HTTP 500/)
  assert.equal(searchAttempts.get('always500'), 4)

  /* — Retry-After: 0 立即重试 — */
  started = Date.now()
  const retryAfterZero = await retryClient.search('retryafter0', 'us')
  assert.equal(retryAfterZero.length, 2)
  assert.ok(Date.now() - started < 500)
  assert.equal(searchAttempts.get('retryafter0'), 2)

  /* — 评价：分页 / 排序 / 404 空结果 / 429 重试 / 参数 — */
  requestLog.length = 0
  const reviews1 = await client.reviews('100000001', 'us', { sort: 'recent', offset: 0 })
  assert.equal(reviews1.reviews.length, 20)
  assert.equal(reviews1.nextOffset, 20)
  assert.equal(reviews1.reviews[0].id, 'rev-us-1')
  assert.equal(reviews1.reviews[0].author, 'reviewer1')
  assert.equal(reviews1.reviews[0].rating, 1)
  assert.equal(reviews1.reviews[0].title, 'Review title 1')
  assert.equal(reviews1.reviews[0].content, 'Review body 1 for 100000001')
  assert.equal(reviews1.reviews[0].isEdited, true)
  const reviews2 = await client.reviews('100000001', 'us', { sort: 'recent', offset: 20 })
  assert.equal(reviews2.reviews.length, 20)
  assert.equal(reviews2.nextOffset, 40)
  const reviews3 = await client.reviews('100000001', 'us', { sort: 'recent', offset: 40 })
  assert.equal(reviews3.reviews.length, 5)
  assert.equal(reviews3.nextOffset, null)
  const reviewsHelpful = await client.reviews('100000001', 'us', { sort: 'helpful', offset: 0 })
  assert.ok(reviewsHelpful.reviews.every(function (r, i, arr) { return i === 0 || arr[i - 1].rating >= r.rating }), 'helpful 应高分在前')
  const favorable = await client.reviews('100000001', 'us', { sort: 'favorable' })
  assert.ok(favorable.reviews.length > 0 && favorable.reviews.every(function (r) { return r.rating >= 4 }))
  const critical = await client.reviews('100000001', 'us', { sort: 'critical' })
  assert.ok(critical.reviews.length > 0 && critical.reviews.every(function (r) { return r.rating <= 2 }))
  const noReviews = await client.reviews('100000001', 'af')
  assert.equal(noReviews.reviews.length, 0)
  assert.equal(noReviews.nextOffset, null)
  const frReviews = await client.reviews('100000001', 'fr')
  assert.equal(frReviews.reviews.length, 20)
  assert.equal(reviewAttempts.get('fr'), 2, '429 后应重试一次')
  await assert.rejects(function () { return client.reviews('abc', 'us') }, /无效的 App Store ID/)
  const revReq = requestLog.find(function (r) { return r.pathname.indexOf('/reviews') >= 0 && r.query.get('sort') === 'helpful' })
  assert.ok(revReq, '应请求 reviews 路由')
  assert.equal(revReq.query.get('platform'), 'web')
  assert.equal(revReq.query.get('limit'), '20')
  assert.equal(revReq.query.get('offset'), '0')

  console.log('PASS AppleStoreClient：RSS v2 / legacy top-grossing（数组+对象）/ lookup 批量 / search / 评价 / 限流 / 重试')
}

/* ─────────────────────────── 2. ProjectDatabase ─────────────────────────── */

function makeSnapshot(appleId, country, available) {
  return {
    appleId: appleId, country: country, available: available !== false,
    name: available === false ? '' : 'Alpha',
    developer: available === false ? '' : 'Acme Inc.',
    description: available === false ? '' : 'Alpha description',
    releaseNotes: available === false ? '' : 'Alpha release notes',
    rating: available === false ? 0 : 4.7,
    ratingCount: available === false ? 0 : 12345,
    price: available === false ? 0 : 1.99,
    currency: available === false ? '' : 'USD',
    priceText: available === false ? '' : '$1.99',
    genres: available === false ? [] : ['Productivity', 'Utilities'],
    primaryGenre: available === false ? '' : 'Productivity',
    ageRating: available === false ? '' : '4+',
    version: available === false ? '' : '1.2.3',
    releaseDate: available === false ? '' : '2023-05-01',
    updatedAt: available === false ? '' : '2026-12-01',
    sizeBytes: available === false ? 0 : 123456789,
    minOS: available === false ? '' : '16.0',
    languageCodes: available === false ? [] : ['EN', 'ZH'],
    screenshotUrls: available === false ? [] : ['https://x/1.png'],
    ipadScreenshotUrls: available === false ? [] : ['https://x/ipad.png'],
    artworkUrl: available === false ? '' : 'https://x/512.png',
    trackViewUrl: available === false ? '' : 'https://apps.apple.com/us/app/alpha/id500000001',
    sellerName: available === false ? '' : 'Acme Inc. Seller',
    fetchedAt: '2026-12-21T00:00:00.000Z',
  }
}

function makeChartEntry(appleId, rank) {
  return {
    appleId: appleId, rank: rank, name: 'Alpha', developer: 'Acme', iconUrl: 'https://x/100.png',
    genre: 'Productivity', rating: 4.7, ratingCount: 10, price: 0, priceText: 'Free',
    releaseDate: '2023-05-01', storeUrl: 'https://apps.apple.com/us/app/alpha/id' + appleId,
  }
}

function verifySavedAppStorage(db, label) {
  assert.equal(db.listSavedApps().length, 0, label + ': 初始为空')
  const a = db.createSavedApp({ appleId: '500000001', primaryStorefront: 'us', source: { type: 'chart', country: 'us', chart: 'top-free', rank: 3 } })
  assert.match(a.id, /^[0-9a-f-]{36}$/)
  assert.equal(a.appleId, '500000001')
  assert.equal(a.bundleId, '')
  assert.equal(a.primaryStorefront, 'us')
  assert.equal(a.name, '')
  assert.equal(a.developer, '')
  assert.equal(a.iconUrl, '')
  assert.equal(a.note, '')
  assert.deepEqual(a.tags, [])
  assert.deepEqual(a.source, { type: 'chart', country: 'us', chart: 'top-free', rank: 3 })
  assert.equal(a.lastSyncedAt, null)
  assert.equal(a.syncError, null)
  assert.ok(!Number.isNaN(Date.parse(a.addedAt)))
  assert.equal(a.addedAt, a.updatedAt)
  assert.equal(db.getSavedApp(a.id).appleId, '500000001')
  assert.equal(db.getSavedAppByAppleId('500000001').id, a.id)
  assert.equal(db.getSavedApp('missing'), null)
  assert.equal(db.getSavedAppByAppleId('missing'), null)
  assert.throws(function () { db.createSavedApp({ appleId: '500000001', primaryStorefront: 'us', source: { type: 'link' } }) }, /已收藏/)

  const b = db.createSavedApp({ appleId: '500000002', primaryStorefront: 'jp', name: 'Beta', developer: 'Beta Labs', iconUrl: 'https://x/b.png', bundleId: 'com.beta', source: { type: 'link', country: 'jp' } })
  assert.equal(b.name, 'Beta')
  assert.equal(b.bundleId, 'com.beta')
  assert.deepEqual(db.listSavedApps().map(function (x) { return x.appleId }), ['500000002', '500000001'], label + ': addedAt desc（同毫秒后插入优先）')

  const updated = db.updateSavedApp(a.id, { note: '备注', tags: ['AI', '工具'] })
  assert.equal(updated.note, '备注')
  assert.deepEqual(updated.tags, ['AI', '工具'])
  assert.equal(updated.name, '')
  assert.equal(updated.primaryStorefront, 'us')
  assert.ok(updated.updatedAt >= a.updatedAt)
  const cleared = db.updateSavedApp(a.id, { lastSyncedAt: '2026-12-21T00:00:00.000Z', syncError: 'oops' })
  assert.equal(cleared.lastSyncedAt, '2026-12-21T00:00:00.000Z')
  assert.equal(cleared.syncError, 'oops')
  assert.deepEqual(cleared.tags, ['AI', '工具'], label + ': undefined 字段不动')
  const nulled = db.updateSavedApp(a.id, { lastSyncedAt: null, syncError: null })
  assert.equal(nulled.lastSyncedAt, null)
  assert.equal(nulled.syncError, null)
  assert.equal(db.updateSavedApp('missing', { note: 'x' }), null)

  /* 快照 upsert + 未上架占位 */
  const snap = makeSnapshot('500000001', 'us', true)
  db.upsertSavedAppSnapshot(snap)
  assert.deepEqual(db.listSavedAppSnapshots('500000001'), [snap], label + ': 快照往返一致')
  const snap2 = Object.assign({}, snap, { name: 'Alpha v2', rating: 4.9, genres: ['Utilities'], fetchedAt: '2026-12-21T01:00:00.000Z' })
  db.upsertSavedAppSnapshot(snap2)
  assert.equal(db.listSavedAppSnapshots('500000001').length, 1)
  assert.equal(db.listSavedAppSnapshots('500000001')[0].name, 'Alpha v2')
  assert.deepEqual(db.listSavedAppSnapshots('500000001')[0].genres, ['Utilities'])
  db.upsertSavedAppSnapshot(makeSnapshot('500000001', 'jp', false))
  const snaps = db.listSavedAppSnapshots('500000001')
  assert.deepEqual(snaps.map(function (s) { return s.country }), ['jp', 'us'])
  assert.equal(snaps[0].available, false)
  assert.equal(snaps[0].name, '')
  assert.equal(snaps[1].available, true)
  const summaries = db.listSavedAppSnapshotSummaries()
  assert.equal(summaries.length, 2)
  assert.equal(summaries.find(s => s.country === 'jp').available, false)
  assert.ok(summaries.every(s => !('description' in s) && !('screenshotUrls' in s)), '列表不需要完整快照')
  const view = new SavedAppsService(db)
  const { snapshots, ...detailSummary } = view.detail(a.id)
  assert.equal(snapshots.length, 2)
  assert.deepEqual(view.list().find(app => app.id === a.id), detailSummary, '列表与详情使用相同的主市场和排序')
  assert.equal(db.listSavedAppSnapshots('missing').length, 0)
  db.deleteSavedAppSnapshots('500000001')
  assert.equal(db.listSavedAppSnapshots('500000001').length, 0)
  db.upsertSavedAppSnapshot(snap2)

  /* 榜单缓存 + 名次 */
  assert.equal(db.getSavedAppChart('us', 'top-free'), null)
  const chartEntries = [makeChartEntry('500000001', 1), makeChartEntry('500000002', 2)]
  db.putSavedAppChart('us', 'top-free', chartEntries, '2026-12-21T00:00:00.000Z', 'marketing-tools')
  let chart = db.getSavedAppChart('us', 'top-free')
  assert.equal(chart.fetchedAt, '2026-12-21T00:00:00.000Z')
  assert.equal(chart.source, 'marketing-tools')
  assert.deepEqual(chart.entries, chartEntries)
  db.putSavedAppChart('us', 'top-free', chartEntries, '2026-12-21T01:00:00.000Z', 'legacy-rss')
  chart = db.getSavedAppChart('us', 'top-free')
  assert.equal(chart.source, 'legacy-rss')
  assert.equal(chart.fetchedAt, '2026-12-21T01:00:00.000Z')
  assert.equal(db.getSavedAppChart('us', 'top-paid'), null)

  db.replaceSavedAppRanks('us', 'top-free', [{ appleId: '500000001', rank: 1 }, { appleId: '500000002', rank: 2 }], '2026-12-21T01:00:00.000Z')
  assert.deepEqual(db.listSavedAppRanks([]), [])
  let ranks = db.listSavedAppRanks(['500000001', '500000002'])
  assert.equal(ranks.length, 2)
  assert.deepEqual(ranks.map(function (r) { return [r.appleId, r.country, r.chart, r.rank] }), [['500000001', 'us', 'top-free', 1], ['500000002', 'us', 'top-free', 2]])
  db.replaceSavedAppRanks('us', 'top-free', [{ appleId: '500000001', rank: 9 }], '2026-12-21T02:00:00.000Z')
  ranks = db.listSavedAppRanks(['500000001', '500000002'])
  assert.equal(ranks.length, 1, label + ': replace 先删旧行')
  assert.equal(ranks[0].rank, 9)
  assert.equal(ranks[0].fetchedAt, '2026-12-21T02:00:00.000Z')
  db.replaceSavedAppRanks('jp', 'top-free', [{ appleId: '500000001', rank: 3 }], '2026-12-21T02:00:00.000Z')
  assert.equal(db.listSavedAppRanks(['500000001']).length, 2, label + ': 不同 country/chart 互不影响')

  /* IN 分块 ≤ 900：901 个 id 一次查全 */
  const manyIds = Array.from({ length: 901 }, function (_, i) { return String(600000000 + i) })
  db.replaceSavedAppRanks('gb', 'top-paid', manyIds.map(function (id, i) { return { appleId: id, rank: i + 1 } }), '2026-12-21T03:00:00.000Z')
  const manyRanks = db.listSavedAppRanks(manyIds)
  assert.equal(manyRanks.length, 901, label + ': IN 分块返回全部 901 行')
  assert.equal(new Set(manyRanks.map(function (r) { return r.appleId })).size, 901)

  /* 删收藏：同时删快照；charts / ranks 公共缓存保留 */
  db.deleteSavedApp(a.id)
  assert.equal(db.getSavedApp(a.id), null)
  assert.equal(db.listSavedAppSnapshots('500000001').length, 0)
  assert.notEqual(db.getSavedAppChart('us', 'top-free'), null)
  assert.equal(db.listSavedAppRanks(['500000001']).length, 2)

  /* resetAll 不清 saved apps（和素材一样保留） */
  db.resetAll()
  assert.equal(db.listSavedApps().length, 1, label + ': resetAll 保留收藏')
  assert.notEqual(db.getSavedAppChart('us', 'top-free'), null)
  assert.equal(db.listSavedAppRanks(['500000001']).length, 2)
  console.log('PASS ' + label + '：saved apps CRUD / 快照 / 榜单缓存 / 名次 / 901 分块 / resetAll 保留')
}

function makeMemoryDatabase() {
  const Module = require('node:module')
  const originalLoad = Module._load
  const originalWarn = console.warn
  Module._load = function (id) {
    if (id === 'better-sqlite3') throw new Error('memory fixture')
    return originalLoad.apply(this, arguments)
  }
  console.warn = function () {}
  try {
    return new ProjectDatabase(':memory:')
  } finally {
    Module._load = originalLoad
    console.warn = originalWarn
  }
}

function verifyDatabases(tmp) {
  const sqlitePath = path.join(tmp, 'saved-apps.sqlite')
  const sqliteDb = new ProjectDatabase(sqlitePath)
  assert.equal(sqliteDb.kind, 'sqlite', '应使用 sqlite 存储（Electron Node ABI 或本机 ABI 匹配）')
  verifySavedAppStorage(sqliteDb, 'SqliteStorage')
  const reopened = new ProjectDatabase(sqlitePath)
  assert.equal(reopened.listSavedApps().length, 1, 'sqlite 重新打开后数据仍在')
  assert.equal(reopened.getSavedAppChart('us', 'top-free').source, 'legacy-rss')
  assert.equal(reopened.listSavedAppRanks(['500000001']).length, 2)

  const memoryDb = makeMemoryDatabase()
  assert.equal(memoryDb.kind, 'memory')
  verifySavedAppStorage(memoryDb, 'MemoryStorage')
}

/* ─────────────────────────── 3. SavedAppsService ─────────────────────────── */

async function waitIdle(service, timeoutMs) {
  const deadline = Date.now() + (timeoutMs || 10000)
  while (Date.now() < deadline) {
    if (service.list().every(function (item) { return !item.syncing })) return
    await sleep(10)
  }
  throw new Error('等待后台同步超时')
}

async function verifyService(tmp, endpoints, fixture) {
  const db = new ProjectDatabase(path.join(tmp, 'service.sqlite'))
  assert.equal(db.kind, 'sqlite')
  let clock = Date.parse('2026-12-21T10:00:00.000Z')
  let changes = 0
  const client = new AppleStoreClient({
    minIntervalMs: 5, maxPerMinute: 0, timeoutMs: 3000, endpoints: endpoints,
    retryDelaysMs: [5, 5, 5], lookupCacheTtlMs: 10 * 60_000,
  })
  const service = new SavedAppsService(db, { client: client, onChanged: function () { changes += 1 }, now: function () { return clock }, chartTtlMs: 15 * 60_000 })

  /* — 翻译：跳过同语言 / Google 失败回退 MyMemory / 分块 / 缓存 / 配额报错 — */
  const { TranslateService } = require('../dist/main/appstore/translate.js')
  const translator = new TranslateService({
    minIntervalMs: 0, maxPerMinute: 0, timeoutMs: 3000,
    myMemoryBase: fixture.base, googleBase: fixture.base + '/translate_a/single',
  })
  const skip = await translator.translate(['你好世界', ''], 'zh-CN')
  assert.equal(skip[0].skipped, true, '中文目标 + 中文原文 → 跳过')
  assert.equal(skip[0].translated, '你好世界')
  requestLog.length = 0
  const [tr, same] = await Promise.all([
    translator.translate(['Hello world', 'Another sentence. And more.'], 'zh-CN'),
    translator.translate(['Hello world'], 'zh-CN'),
  ])
  assert.deepEqual(same[0], tr[0])
  assert.equal(requestLog.filter(r => r.pathname === '/translate_a/single').length, 1)
  assert.equal(requestLog.filter(r => r.pathname === '/get' && r.query.get('q') === 'Hello world').length, 1)
  assert.equal(tr[0].skipped, false)
  assert.match(tr[0].translated, /^ZH\[Hello world\]$/)
  assert.match(tr[1].translated, /^ZH\[/)
  const trCached = await translator.translate(['Hello world'], 'zh-CN')
  assert.equal(trCached[0].translated, tr[0].translated)
  const longText = Array.from({ length: 30 }, function (_, i) { return 'Sentence number ' + i + ' for chunking.' }).join(' ')
  const trLong = await translator.translate([longText], 'zh-CN')
  assert.ok(trLong[0].translated.includes('ZH['), '长文应分块翻译并合并')
  await assert.rejects(function () { return translator.translate(['BOOM'], 'zh-CN') }, /mymemory error/)
  await assert.rejects(function () { return translator.translate(['QUOTA limit reached'], 'zh-CN') }, /quota exceeded/)
  console.log('PASS TranslateService：同语言跳过 / Google 失败回退 MyMemory / 分块 / 缓存 / 错误与配额')

  assert.deepEqual(service.list(), [])
  assert.equal(service.detail('missing'), null)

  /* — chart：参数校验 / 抓取 / 缓存 TTL / force / ranks — */
  await assert.rejects(function () { return service.chart('zz', 'top-free') }, /未知的 App Store 国家/)
  await assert.rejects(function () { return service.chart('us', 'bogus') }, /未知的榜单类型/)
  changes = 0
  const t0 = clock
  requestLog.length = 0
  const [chart1, sameChart] = await Promise.all([service.chart('US', 'top-free'), service.chart('us', 'top-free')])
  assert.deepEqual(sameChart, chart1)
  assert.equal(requestLog.length, 2, '并发读同一榜单只需一次 RSS 和一次 lookup')
  assert.equal(chart1.country, 'us')
  assert.equal(chart1.chart, 'top-free')
  assert.equal(chart1.fromCache, false)
  assert.equal(chart1.source, 'marketing-tools')
  assert.equal(chart1.fetchedAt, new Date(t0).toISOString())
  assert.equal(chart1.entries.length, 4)
  assert.equal(changes, 1, 'chart 抓取后 onChanged 一次')
  assert.equal(db.getSavedAppChart('us', 'top-free').fetchedAt, chart1.fetchedAt)
  const storedRanks = db.listSavedAppRanks(['100000001', '100000002', '100000003', '100000099'])
  assert.deepEqual(storedRanks.map(function (r) { return [r.appleId, r.rank, r.country, r.chart] }), [
    ['100000001', 1, 'us', 'top-free'], ['100000002', 2, 'us', 'top-free'],
    ['100000003', 3, 'us', 'top-free'], ['100000099', 4, 'us', 'top-free'],
  ])

  requestLog.length = 0
  const chartCached = await service.chart('us', 'top-free')
  assert.equal(chartCached.fromCache, true)
  assert.deepEqual(chartCached.entries, chart1.entries)
  assert.equal(requestLog.length, 0, '缓存命中不发请求')
  clock = t0 + 15 * 60_000 - 1
  assert.equal((await service.chart('us', 'top-free')).fromCache, true)
  clock = t0 + 15 * 60_000
  requestLog.length = 0
  const chartExpired = await service.chart('us', 'top-free')
  assert.equal(chartExpired.fromCache, false, 'TTL 到期后重新抓取')
  assert.equal(chartExpired.fetchedAt, new Date(clock).toISOString())
  assert.ok(requestLog.some(function (r) { return r.pathname === '/api/v2/us/apps/top-free/100/apps.json' }))
  const expiredLookups = requestLog.filter(function (r) { return r.pathname === '/lookup' })
  assert.equal(expiredLookups.length, 1, '10 分钟 lookup 缓存命中：4 个 id 里只补没查到的 ghost')
  assert.equal(expiredLookups[0].query.get('id'), GHOST_ID)
  assert.equal(changes, 2)
  requestLog.length = 0
  clock += 1000
  const forced = await service.chart('us', 'top-free', { force: true })
  assert.equal(forced.fromCache, false, 'force 绕过 TTL')
  assert.equal(forced.fetchedAt, new Date(clock).toISOString())
  assert.ok(requestLog.some(function (r) { return r.pathname === '/api/v2/us/apps/top-free/100/apps.json' }))
  assert.equal(changes, 3)

  /* — search — */
  requestLog.length = 0
  const searched = await service.search('alpha', 'us')
  assert.equal(searched.length, 2)
  assert.equal(searched[0].appleId, '100000001')
  assert.equal(searched[0].name, 'Alpha')
  assert.equal(searched[0].storeUrl, 'https://apps.apple.com/us/app/alpha/id100000001?mt=8')
  assert.deepEqual(await service.search('   ', 'us'), [])
  assert.equal(requestLog.length, 1)
  await assert.rejects(function () { return service.search('alpha', 'zz') }, /未知的 App Store 国家/)

  /* — previewLinks：ok / duplicate / unrecognized / notFound + 按国家分组 lookup + 缓存复用 — */
  const linkText = [
    '  https://apps.apple.com/us/app/alpha/id100000001  ',
    'https://apps.apple.com/jp/app/beta/id100000002',
    'id100000001',
    '这不是链接',
    'https://apps.apple.com/us/app/ghost/id100000099',
    '100000003',
    'https://apps.apple.com/zz/app/unknown/id100000004',
  ].join('\n')
  requestLog.length = 0
  const previews = await service.previewLinks(linkText, 'us')
  assert.equal(previews.length, 7)
  assert.deepEqual(previews.map(function (p) { return p.raw }), [
    'https://apps.apple.com/us/app/alpha/id100000001',
    'https://apps.apple.com/jp/app/beta/id100000002',
    'id100000001', '这不是链接',
    'https://apps.apple.com/us/app/ghost/id100000099',
    '100000003',
    'https://apps.apple.com/zz/app/unknown/id100000004',
  ])
  assert.equal(previews[0].status, 'ok')
  assert.equal(previews[0].appleId, '100000001')
  assert.equal(previews[0].country, 'us')
  assert.equal(previews[0].app.name, 'Alpha')
  assert.equal(previews[0].app.developer, 'Acme Inc.')
  assert.equal(previews[0].app.iconUrl, 'https://cdn.example/100000001/us/512.png')
  assert.equal(previews[0].app.genre, 'Productivity')
  assert.equal(previews[0].app.rating, 4.7)
  assert.equal(previews[0].app.ratingCount, 12345)
  assert.equal(previews[0].app.price, 0)
  assert.equal(previews[0].app.priceText, 'Free')
  assert.equal(previews[0].app.storeUrl, 'https://apps.apple.com/us/app/alpha/id100000001?mt=8')
  assert.equal(previews[1].status, 'ok')
  assert.equal(previews[1].country, 'jp')
  assert.equal(previews[1].app.name, 'ベータ')
  assert.equal(previews[2].status, 'invalid')
  assert.equal(previews[2].errorCode, 'duplicate')
  assert.equal(previews[2].appleId, '100000001')
  assert.equal(previews[2].country, 'us')
  assert.equal(previews[3].status, 'invalid')
  assert.equal(previews[3].errorCode, 'unrecognized')
  assert.equal(previews[3].appleId, undefined)
  assert.equal(previews[4].status, 'invalid')
  assert.equal(previews[4].errorCode, 'notFound')
  assert.equal(previews[4].appleId, '100000099')
  assert.equal(previews[4].country, 'us')
  assert.equal(previews[5].status, 'ok')
  assert.equal(previews[5].country, 'us')
  assert.equal(previews[5].app.name, 'Gamma')
  assert.equal(previews[6].status, 'invalid')
  assert.equal(previews[6].errorCode, 'unrecognized')
  const previewLookups = requestLog.filter(function (r) { return r.pathname === '/lookup' })
  assert.equal(previewLookups.length, 2, 'us / jp 各一次 lookup')
  const usPreviewLookup = previewLookups.find(function (r) { return r.query.get('country') === 'us' })
  assert.equal(usPreviewLookup.query.get('id'), '100000099', '已 lookup 过的 us 结果命中缓存，只查 ghost')
  assert.equal(previewLookups.find(function (r) { return r.query.get('country') === 'jp' }).query.get('id'), '100000002')

  /* previewLinks 最多 50 行 */
  const manyLines = Array.from({ length: 60 }, function (_, i) { return String(400000000 + i) }).join('\n')
  const truncated = await service.previewLinks(manyLines, 'us')
  assert.equal(truncated.length, 50, 'previewLinks 最多 50 行')
  assert.equal(truncated[0].errorCode, 'notFound')
  assert.deepEqual(await service.previewLinks('   \n  ', 'us'), [])

  /* — addMany：校验 / 去重 / 预填 / 立即 syncing / 后台多国同步 — */
  const addItems = [
    { appleId: '100000001', country: 'us', source: { type: 'chart', country: 'us', chart: 'top-free', rank: 1 } },
    { appleId: '100000001', country: 'us', source: { type: 'link' } },
    { appleId: 'abc', country: 'us', source: { type: 'link' } },
    { appleId: '100000005', country: 'zz', source: { type: 'link' } },
    { appleId: '100000006', country: 'us', source: { type: 'bogus' } },
    { appleId: '100000002', country: 'jp', source: { type: 'link', country: 'jp' } },
  ]
  requestLog.length = 0
  changes = 0
  const added = await service.addMany(addItems)
  assert.equal(added.added, 2)
  assert.equal(added.skipped, 4)
  assert.equal(added.addedIds.length, 2)
  assert.ok(changes >= 1, '入队同步应立即 onChanged')
  const immediate = service.list()
  assert.equal(immediate.length, 2)
  assert.ok(immediate.every(function (x) { return x.syncing === true }), 'addMany 返回时已计入 syncing')
  const alpha = immediate.find(function (x) { return x.appleId === '100000001' })
  const beta = immediate.find(function (x) { return x.appleId === '100000002' })
  assert.equal(alpha.name, 'Alpha', 'addMany 用同国 lookup 缓存预填 name')
  assert.equal(alpha.developer, 'Acme Inc.')
  assert.equal(alpha.iconUrl, 'https://cdn.example/100000001/us/512.png')
  assert.equal(alpha.primaryStorefront, 'us')
  assert.deepEqual(alpha.source, { type: 'chart', country: 'us', chart: 'top-free', rank: 1 })
  assert.equal(alpha.note, '')
  assert.deepEqual(alpha.tags, [])
  assert.equal(alpha.lastSyncedAt, null)
  assert.equal(alpha.syncError, null)
  assert.ok(!Number.isNaN(Date.parse(alpha.addedAt)), 'addedAt 为 ISO 时间')
  assert.equal(alpha.addedAt, alpha.updatedAt)
  assert.equal(beta.name, 'ベータ')
  assert.equal(beta.primaryStorefront, 'jp')
  assert.deepEqual(beta.source, { type: 'link', country: 'jp' })

  await waitIdle(service)
  const afterSync = service.list()
  assert.equal(afterSync.length, 2)
  assert.ok(afterSync.every(function (x) { return x.syncing === false }))
  const alphaS = afterSync.find(function (x) { return x.appleId === '100000001' })
  const betaS = afterSync.find(function (x) { return x.appleId === '100000002' })
  assert.deepEqual(alphaS.storefronts, ['us', 'cn', 'jp', 'kr', 'gb', 'de'], 'storefronts 常用市场优先')
  assert.deepEqual(alphaS.attemptedCountries, ['us', 'cn', 'jp', 'kr', 'gb', 'de'])
  assert.deepEqual(betaS.storefronts, ['us', 'jp', 'gb'])
  assert.deepEqual(betaS.attemptedCountries, ['us', 'cn', 'jp', 'kr', 'gb', 'de'], '未上架也计入 attemptedCountries')
  assert.equal(alphaS.name, 'Alpha')
  assert.equal(alphaS.developer, 'Acme Inc.')
  assert.equal(alphaS.iconUrl, 'https://cdn.example/100000001/us/512.png')
  assert.equal(alphaS.bundleId, 'com.acme.alpha')
  assert.equal(alphaS.primaryGenre, 'Productivity')
  assert.equal(alphaS.rating, 4.7)
  assert.equal(alphaS.ratingCount, 12345)
  assert.equal(alphaS.price, 0)
  assert.equal(alphaS.priceText, 'Free')
  assert.equal(alphaS.version, '1.2.3')
  assert.equal(alphaS.primaryUpdatedAt, '2026-12-01')
  assert.deepEqual(alphaS.names, ['Alpha', '阿尔法', 'アルファ', '알파', 'Alpha UK', 'Alpha DE'])
  assert.equal(alphaS.lastSyncedAt, new Date(clock).toISOString())
  assert.equal(alphaS.syncError, null)
  assert.deepEqual(alphaS.ranks.map(function (r) { return { country: r.country, chart: r.chart, rank: r.rank } }), [{ country: 'us', chart: 'top-free', rank: 1 }])
  assert.equal('appleId' in alphaS.ranks[0], false, 'summary.ranks 不含 appleId')
  assert.equal(betaS.name, 'ベータ', '主国家快照（jp）决定展示名')
  assert.equal(betaS.developer, 'Beta Labs')
  assert.equal(betaS.iconUrl, 'https://cdn.example/100000002/jp/512.png')
  assert.equal(betaS.bundleId, 'com.beta.labs')
  assert.equal(betaS.primaryGenre, 'Utilities')
  assert.equal(betaS.rating, 4.2)
  assert.equal(betaS.ratingCount, 678)
  assert.equal(betaS.price, 800, 'jp 价格来自 jp 快照')
  assert.equal(betaS.priceText, '¥800')
  assert.equal(betaS.version, '2.0.0')
  assert.equal(betaS.primaryUpdatedAt, '2026-11-15')
  assert.deepEqual(betaS.names, ['Beta', 'ベータ', 'Beta UK'])
  assert.equal(betaS.lastSyncedAt, new Date(clock).toISOString())
  assert.equal(betaS.syncError, null)
  assert.deepEqual(betaS.ranks.map(function (r) { return { country: r.country, chart: r.chart, rank: r.rank } }), [{ country: 'us', chart: 'top-free', rank: 2 }])

  const syncLookups = requestLog.filter(function (r) { return r.pathname === '/lookup' })
  assert.equal(syncLookups.length, 6, '同步来源国 + 常用市场共 6 国')
  assert.deepEqual(syncLookups.map(function (r) { return r.query.get('country') }), ['us', 'jp', 'cn', 'kr', 'gb', 'de'], 'item.country ∪ pinned，保持顺序')
  for (const log of syncLookups) assert.equal(log.query.get('id'), '100000001,100000002')

  /* detail：全部快照（含未上架占位） */
  const detailA = service.detail(alphaS.id)
  assert.equal(detailA.snapshots.length, 6)
  assert.deepEqual(detailA.snapshots.map(function (s) { return s.country }), ['us', 'cn', 'jp', 'kr', 'gb', 'de'])
  const usSnap = detailA.snapshots.find(function (s) { return s.country === 'us' })
  assert.equal(usSnap.available, true)
  assert.equal(usSnap.name, 'Alpha')
  assert.equal(usSnap.description, 'Alpha description in us')
  assert.equal(usSnap.releaseNotes, 'Alpha release notes in us')
  assert.equal(usSnap.rating, 4.7)
  assert.equal(usSnap.ratingCount, 12345)
  assert.equal(usSnap.price, 0)
  assert.equal(usSnap.currency, 'USD')
  assert.equal(usSnap.priceText, 'Free')
  assert.deepEqual(usSnap.genres, ['Productivity', 'Utilities'])
  assert.equal(usSnap.primaryGenre, 'Productivity')
  assert.equal(usSnap.ageRating, '4+')
  assert.equal(usSnap.version, '1.2.3')
  assert.equal(usSnap.releaseDate, '2023-05-01')
  assert.equal(usSnap.updatedAt, '2026-12-01')
  assert.equal(usSnap.sizeBytes, 123456789)
  assert.equal(usSnap.minOS, '16.0')
  assert.deepEqual(usSnap.languageCodes, ['EN', 'ZH'])
  assert.deepEqual(usSnap.screenshotUrls, ['https://cdn.example/100000001/us/1.png', 'https://cdn.example/100000001/us/2.png'])
  assert.deepEqual(usSnap.ipadScreenshotUrls, ['https://cdn.example/100000001/us/ipad.png'])
  assert.equal(usSnap.artworkUrl, 'https://cdn.example/100000001/us/512.png')
  assert.equal(usSnap.trackViewUrl, 'https://apps.apple.com/us/app/alpha/id100000001?mt=8')
  assert.equal(usSnap.sellerName, 'Acme Inc. Seller')
  assert.equal(usSnap.fetchedAt, new Date(clock).toISOString())
  const detailB = service.detail(betaS.id)
  assert.equal(detailB.snapshots.length, 6)
  const cnSnap = detailB.snapshots.find(function (s) { return s.country === 'cn' })
  assert.equal(cnSnap.available, false)
  assert.equal(cnSnap.name, '')
  assert.equal(cnSnap.rating, 0)
  assert.deepEqual(cnSnap.genres, [])
  assert.equal(cnSnap.fetchedAt, new Date(clock).toISOString())
  const jpSnap = detailB.snapshots.find(function (s) { return s.country === 'jp' })
  assert.equal(jpSnap.available, true)
  assert.equal(jpSnap.price, 800)
  assert.equal(jpSnap.priceText, '¥800')
  assert.equal(jpSnap.currency, 'JPY')

  /* — refresh：某国失败不覆盖旧快照、记 syncError，成功国家照常落库 — */
  clock = Date.parse('2026-12-21T11:00:00.000Z')
  failCountries = new Set(['kr'])
  const beforeKr = service.detail(alphaS.id).snapshots.find(function (s) { return s.country === 'kr' })
  requestLog.length = 0
  const afterFail = await service.refresh(alphaS.id, ['kr', 'jp'])
  assert.ok(afterFail)
  assert.ok(afterFail.syncError && afterFail.syncError.indexOf('kr') >= 0 && afterFail.syncError.indexOf('500') >= 0, 'syncError 应含失败国家与原因：' + afterFail.syncError)
  assert.equal(afterFail.lastSyncedAt, new Date(clock).toISOString(), '有成功国家时仍更新 lastSyncedAt')
  const krAfter = afterFail.snapshots.find(function (s) { return s.country === 'kr' })
  assert.equal(krAfter.fetchedAt, beforeKr.fetchedAt, '失败国家不覆盖旧快照')
  assert.equal(krAfter.name, beforeKr.name)
  const jpAfter = afterFail.snapshots.find(function (s) { return s.country === 'jp' })
  assert.equal(jpAfter.fetchedAt, new Date(clock).toISOString(), '成功国家照常落库')
  assert.equal(afterFail.syncing, false)
  const failLookups = requestLog.filter(function (r) { return r.pathname === '/lookup' })
  assert.deepEqual(failLookups.map(function (r) { return r.query.get('country') }), ['kr', 'kr', 'kr', 'kr', 'jp'], 'refresh 指定国家只抓这两国；kr 失败重试 4 次（1 初始 + 3 重试）')

  /* refresh 未传 countries → 已尝试国家（全部 6 国）；成功后 syncError 清空 */
  failCountries = new Set()
  clock = Date.parse('2026-12-21T11:30:00.000Z')
  requestLog.length = 0
  const refreshed = await service.refresh(alphaS.id)
  assert.equal(refreshed.syncError, null, '刷新成功后 syncError 清空')
  assert.equal(refreshed.lastSyncedAt, new Date(clock).toISOString())
  for (const snap of refreshed.snapshots) assert.equal(snap.fetchedAt, new Date(clock).toISOString())
  assert.deepEqual(requestLog.filter(function (r) { return r.pathname === '/lookup' }).map(function (r) { return r.query.get('country') }), ['us', 'cn', 'jp', 'kr', 'gb', 'de'])

  /* refresh 传了 countries → 校验后使用（非法 / 重复被忽略） */
  requestLog.length = 0
  const filteredRefresh = await service.refresh(alphaS.id, ['zz', 'jp', 'jp'])
  assert.equal(filteredRefresh.syncError, null)
  assert.equal(requestLog.filter(function (r) { return r.pathname === '/lookup' }).length, 1)
  assert.equal(requestLog.filter(function (r) { return r.pathname === '/lookup' })[0].query.get('country'), 'jp')

  /* 全部国家失败：不改 lastSyncedAt / 旧快照，syncError 为最后一条错误 */
  failCountries = new Set(['us', 'jp'])
  const beforeAllFail = service.detail(betaS.id)
  clock = Date.parse('2026-12-21T12:00:00.000Z')
  const allFail = await service.refresh(betaS.id, ['us', 'jp'])
  assert.ok(allFail.syncError && allFail.syncError.indexOf('jp') >= 0, 'syncError 为最后一条错误：' + allFail.syncError)
  assert.equal(allFail.lastSyncedAt, beforeAllFail.lastSyncedAt, '全部失败不改 lastSyncedAt')
  assert.equal(allFail.snapshots.find(function (s) { return s.country === 'us' }).fetchedAt, beforeAllFail.snapshots.find(function (s) { return s.country === 'us' }).fetchedAt)
  failCountries = new Set()
  assert.equal(await service.refresh('missing'), null, 'refresh 不存在的 id 返回 null')

  /* — previewApp：未收藏 App 临时详情，不写库；复用 lookup 缓存 — */
  clock = Date.parse('2026-12-21T13:00:00.000Z')
  requestLog.length = 0
  const gammaPreview = await service.previewApp('100000003', 'us')
  assert.ok(gammaPreview)
  assert.equal(requestLog.length, 0, 'previewApp 复用榜单 lookup 缓存，不再请求')
  assert.equal(gammaPreview.id, '')
  assert.equal(gammaPreview.appleId, '100000003')
  assert.equal(gammaPreview.bundleId, 'com.gamma.studio')
  assert.equal(gammaPreview.primaryStorefront, 'us')
  assert.equal(gammaPreview.name, 'Gamma')
  assert.equal(gammaPreview.developer, 'Gamma Studio')
  assert.equal(gammaPreview.iconUrl, 'https://cdn.example/100000003/us/512.png')
  assert.equal(gammaPreview.note, '')
  assert.deepEqual(gammaPreview.tags, [])
  assert.deepEqual(gammaPreview.source, { type: 'link', country: 'us' })
  assert.equal(gammaPreview.addedAt, '')
  assert.equal(gammaPreview.updatedAt, '')
  assert.equal(gammaPreview.lastSyncedAt, null)
  assert.equal(gammaPreview.syncError, null)
  assert.deepEqual(gammaPreview.storefronts, ['us'])
  assert.deepEqual(gammaPreview.attemptedCountries, ['us'])
  assert.equal(gammaPreview.syncing, false)
  assert.equal(gammaPreview.primaryGenre, 'Games')
  assert.equal(gammaPreview.rating, 3.9)
  assert.equal(gammaPreview.ratingCount, 42)
  assert.equal(gammaPreview.price, 0)
  assert.equal(gammaPreview.priceText, 'Free')
  assert.equal(gammaPreview.version, '0.9.1')
  assert.equal(gammaPreview.primaryUpdatedAt, '2026-10-01')
  assert.deepEqual(gammaPreview.names, ['Gamma'])
  assert.equal(gammaPreview.snapshots.length, 1)
  assert.equal(gammaPreview.snapshots[0].country, 'us')
  assert.equal(gammaPreview.snapshots[0].available, true)
  assert.equal(gammaPreview.snapshots[0].description, 'Gamma description in us')
  assert.equal(gammaPreview.snapshots[0].fetchedAt, new Date(clock).toISOString())
  assert.equal(gammaPreview.ranks.length, 1, '未收藏 App 也带已加载榜单名次')
  assert.equal(gammaPreview.ranks[0].rank, 3)
  assert.equal(db.getSavedAppByAppleId('100000003'), null, 'previewApp 不写收藏')
  assert.equal(db.listSavedAppSnapshots('100000003').length, 0, 'previewApp 不写快照')

  /* previewApp 未缓存过的新 App：会 lookup 一次，且再次调用命中缓存 */
  requestLog.length = 0
  const deltaPreview = await service.previewApp('100000004', 'us')
  assert.ok(deltaPreview)
  assert.equal(deltaPreview.name, 'Delta')
  assert.equal(deltaPreview.bundleId, 'com.delta.works')
  assert.equal(deltaPreview.primaryGenre, 'Finance')
  assert.deepEqual(deltaPreview.ranks, [])
  assert.equal(requestLog.filter(function (r) { return r.pathname === '/lookup' }).length, 1)
  requestLog.length = 0
  await service.previewApp('100000004', 'us')
  assert.equal(requestLog.length, 0, '第二次 previewApp 命中内存缓存')
  assert.equal(await service.previewApp(GHOST_ID, 'us'), null, 'lookup 找不到 → null')
  requestLog.length = 0
  assert.equal(await service.previewApp('abc', 'us'), null, '非法 appleId → null')
  assert.equal(await service.previewApp('100000004', 'zz'), null, '非法 country → null')
  assert.equal(requestLog.length, 0, '非法参数不发请求')

  /* — 无快照时 refresh 走 pinned 国家（直接建库的 App） — */
  const gammaRow = db.createSavedApp({ appleId: '100000003', primaryStorefront: 'us', source: { type: 'link', country: 'us' } })
  requestLog.length = 0
  clock = Date.parse('2026-12-21T13:30:00.000Z')
  const gammaDetail = await service.refresh(gammaRow.id)
  assert.equal(gammaDetail.snapshots.length, 6, '没有快照时 refresh 抓 pinned 6 国')
  assert.deepEqual(requestLog.filter(function (r) { return r.pathname === '/lookup' }).map(function (r) { return r.query.get('country') }), ['us', 'cn', 'jp', 'kr', 'gb', 'de'])
  assert.deepEqual(gammaDetail.storefronts, ['us'])
  assert.equal(gammaDetail.name, 'Gamma', 'name 为空 → 用主国家快照补')
  assert.equal(gammaDetail.bundleId, 'com.gamma.studio')
  assert.equal(gammaDetail.syncError, null)
  assert.equal(gammaDetail.lastSyncedAt, new Date(clock).toISOString())
  assert.equal(gammaDetail.ranks.length, 1)
  assert.equal(gammaDetail.ranks[0].rank, 3)
  assert.deepEqual(gammaDetail.names, ['Gamma'])

  /* — update：note / tags 清洗 — */
  changes = 0
  const updated = await service.update(alphaS.id, { note: '  重要竞品  ', tags: ['  AI  ', 'AI', '', '   ', 'x'.repeat(30), ' 工具 '] })
  assert.equal(updated.note, '  重要竞品  ')
  assert.deepEqual(updated.tags, ['AI', 'x'.repeat(24), '工具'], 'tags trim / 去重 / 去空 / 最长 24 字符')
  assert.equal(changes, 1)
  const noteOnly = await service.update(alphaS.id, { note: '只改备注' })
  assert.equal(noteOnly.note, '只改备注')
  assert.deepEqual(noteOnly.tags, ['AI', 'x'.repeat(24), '工具'], '未传 tags 不动')
  assert.equal(await service.update('missing', { note: 'x' }), null)
  assert.deepEqual(service.detail(alphaS.id).tags, ['AI', 'x'.repeat(24), '工具'])

  /* — reviews：参数校验 / 30 分钟缓存 / TTL / force / 分页 / 404 空结果 — */
  await assert.rejects(function () { return service.reviews('abc', 'us') }, /无效的 App Store ID/)
  await assert.rejects(function () { return service.reviews('100000001', 'zz') }, /未知的 App Store 国家/)
  requestLog.length = 0
  const reviewCount = function () { return requestLog.filter(function (r) { return r.pathname.indexOf('/reviews') >= 0 }).length }
  const [rev1, samePage] = await Promise.all([
    service.reviews('100000001', 'us', { sort: 'recent' }),
    service.reviews('100000001', 'US', { offset: 0 }),
  ])
  assert.deepEqual(samePage, rev1)
  assert.equal(rev1.reviews.length, 20)
  assert.equal(rev1.nextOffset, 20)
  assert.equal(rev1.offset, 0)
  assert.equal(reviewCount(), 1)
  const rev1Cached = await service.reviews('100000001', 'us', { sort: 'recent' })
  assert.equal(rev1Cached, rev1, '30 分钟内命中内存缓存')
  assert.equal(reviewCount(), 1)
  let attempts = 0
  const transient = new SavedAppsService(db, { now: () => clock, client: { reviews: async () => {
    if (++attempts === 1) throw new Error('offline')
    return rev1
  } } })
  assert.deepEqual(await transient.reviews('100000001', 'us'), rev1, '新服务从数据库读取已保存的评价')
  assert.equal(attempts, 0)
  await assert.rejects(transient.reviews('100000001', 'us', { force: true }), /offline/)
  assert.deepEqual(await transient.reviews('100000001', 'us'), rev1, '刷新失败保留上次数据')
  assert.equal(await transient.reviews('100000001', 'us', { force: true }), rev1, '失败不缓存，重新刷新可重试')
  assert.equal(attempts, 2)
  clock += 30 * 60_000 + 1
  await service.reviews('100000001', 'us', { sort: 'recent' })
  assert.equal(reviewCount(), 2, 'TTL 过期重新抓取')
  await service.reviews('100000001', 'us', { sort: 'recent', force: true })
  assert.equal(reviewCount(), 3, 'force 跳过缓存')
  const revPage2 = await service.reviews('100000001', 'us', { sort: 'recent', offset: 20 })
  assert.equal(revPage2.reviews.length, 20)
  assert.equal(revPage2.nextOffset, 40)
  assert.equal(reviewCount(), 4)
  const revEmpty = await service.reviews('100000001', 'af')
  assert.equal(revEmpty.reviews.length, 0)
  assert.equal(revEmpty.nextOffset, null)
  const revHelpful = await service.reviews('100000001', 'us', { sort: 'helpful' })
  assert.ok(revHelpful.reviews.length > 0 && revHelpful.reviews.every(function (r, i, arr) { return i === 0 || arr[i - 1].rating >= r.rating }))
  const revCritical = await service.reviews('100000001', 'us', { sort: 'critical' })
  assert.ok(revCritical.reviews.length > 0 && revCritical.reviews.every(function (r) { return r.rating <= 2 }))

  /* — versions：参数校验 / 缓存 / TTL / force / 404 空列表 — */
  await assert.rejects(function () { return service.versions('abc', 'us') }, /无效的 App Store ID/)
  await assert.rejects(function () { return service.versions('100000001', 'zz') }, /未知的 App Store 国家/)
  requestLog.length = 0
  const versionsCount = function () { return requestLog.filter(function (r) { return r.query.get('extend') === 'versionHistory' }).length }
  const [vh1, vh2] = await Promise.all([service.versions('100000001', 'us'), service.versions('100000001', 'us')])
  assert.equal(vh1, vh2, '版本历史要复用同一次解析')
  assert.equal(vh1.versions.length, 25)
  assert.equal(vh1.versions[0].version, '25.0.0')
  assert.equal(vh1.versions[0].releaseDate, '2026-12-01')
  assert.ok(vh1.versions[0].releaseNotes.length > 100)
  assert.equal(versionsCount(), 1)
  assert.equal(await service.versions('100000001', 'us'), vh1, '30 分钟内命中缓存')
  clock += 30 * 60_000 + 1
  await service.versions('100000001', 'us')
  assert.equal(versionsCount(), 2, 'TTL 过期重新抓取')
  await service.versions('100000001', 'us', { force: true })
  assert.equal(versionsCount(), 3, 'force 跳过缓存')
  const vhEmpty = await service.versions('100000001', 'af')
  assert.equal(vhEmpty.versions.length, 0)
  const vhRetry = await service.versions('100000001', 'fr')
  assert.equal(vhRetry.versions.length, 25)
  assert.equal(versionsAttempts.get('fr'), 2, '429 后应重试一次')

  /* — remove：删收藏 + 快照；charts / ranks 公共缓存保留 — */
  changes = 0
  const removed = await service.remove(alphaS.id)
  assert.deepEqual(removed, { ok: true })
  assert.equal(db.getSavedApp(alphaS.id), null)
  assert.equal(db.listSavedAppSnapshots('100000001').length, 0)
  assert.notEqual(db.getSavedAppChart('us', 'top-free'), null, 'charts 公共缓存不删')
  assert.equal(db.listSavedAppRanks(['100000001']).length, 1, 'ranks 公共缓存不删')
  assert.equal(changes, 1)
  assert.equal(service.detail(alphaS.id), null)
  assert.deepEqual(await service.remove('missing'), { ok: true })
  const finalList = service.list()
  assert.equal(finalList.length, 2, '剩 beta + gamma')
  assert.ok(finalList.every(function (x) { return x.syncing === false }))

  console.log('PASS SavedAppsService：chart 缓存 / ranks / previewLinks / addMany 去重 + 多国同步 / detail / update / refresh / previewApp / reviews / versions / remove')
}

/* ─────────────────────────── main ─────────────────────────── */

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-saved-apps-'))
  const fixture = await startFixtureServer()
  try {
    const endpoints = { marketingBase: fixture.base + '/api/v2', legacyBase: fixture.base, lookupBase: fixture.base, reviewsBase: fixture.base + '/api/apps' }
    await verifyClient(endpoints)
    verifyDatabases(tmp)
    await verifyService(tmp, endpoints, fixture)
    console.log('PASS saved-apps: AppleStoreClient + SqliteStorage/MemoryStorage + SavedAppsService 全部通过')
  } finally {
    await new Promise(function (resolve) { fixture.server.close(resolve) })
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

main().catch(function (error) {
  console.error('FAIL saved-apps:', error && error.stack ? error.stack : error)
  process.exitCode = 1
})
