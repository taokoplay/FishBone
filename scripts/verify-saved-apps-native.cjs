'use strict'

/**
 * 项目收藏 · App Store 排行与收录 —— 原生 Electron 端到端探针。
 * 构建后运行：
 *   env -u ELECTRON_RUN_AS_NODE ./node_modules/.bin/electron scripts/verify-saved-apps-native.cjs
 * 仅使用临时 userData；用假 fetch 提供 Apple RSS / Lookup / Search 的确定性响应，不联网。
 * 可选：FISHBONE_SAVED_APPS_SCREENSHOTS=<dir> 保存界面截图。
 */

const { app, BrowserWindow, session } = require('electron')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { setTimeout: wait } = require('node:timers/promises')

const OUT = process.env.FISHBONE_SAVED_APPS_SCREENSHOTS || ''
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-saved-apps-native-'))
const profile = path.join(tmp, 'profile')
const projects = path.join(tmp, 'projects')
fs.mkdirSync(profile)
fs.mkdirSync(projects)
app.setPath('userData', profile)
Object.assign(process.env, {
  HOME: profile, USERPROFILE: profile, FISHBONE_USER_DATA: profile,
  FISHBONE_ALLOW_MULTI: '1', FISHBONE_TELEMETRY: 'off',
  FISHBONE_APPSTORE_MIN_INTERVAL_MS: '20', FISHBONE_APPSTORE_MAX_PER_MINUTE: '1000',
})
delete process.env.VITE_DEV_SERVER_URL
fs.writeFileSync(path.join(profile, 'settings.json'), JSON.stringify({ language: 'zh-CN', defaultProjectDir: projects }))
fs.writeFileSync(path.join(profile, 'mcp.json'), JSON.stringify({ enabled: false, http: { enabled: false } }))
if (process.platform === 'darwin') app.setActivationPolicy('prohibited')

/* ────────────────────────── fixtures ────────────────────────── */

const APPS = {
  a: {
    appleId: '1000000001', bundleId: 'com.fixture.alpha-notes', name: 'Alpha Notes', developer: 'Alpha Labs',
    genre: 'Productivity', rating: 4.7, ratingCount: 12000, price: 0,
    priceText: { default: 'Free', cn: '免费', jp: '無料' }, version: '1.2.0', releaseDate: '2025-03-01',
    updatedAt: '2026-12-18', sizeBytes: 42000000, minOS: '17.0', age: '4+', hue: 212,
    description: 'Alpha Notes 是一款面向独立开发者的笔记工具：支持 Markdown、双向链接与离线搜索。\n\n这是一段用于测试「展开全部」的长描述。它应该在被截断后提供展开按钮，展开后能看到完整内容。',
    releaseNotes: '• 修复同步问题\n• 新增搜索筛选',
  },
  b: {
    appleId: '1000000002', bundleId: 'com.fixture.beta-chat', name: 'Beta Chat', developer: 'Beta Inc.',
    genre: 'Social Networking', rating: 4.5, ratingCount: 50000, price: 0,
    priceText: { default: 'Free', cn: '免费', jp: '無料' }, version: '3.0.1', releaseDate: '2024-11-11',
    updatedAt: '2026-12-20', sizeBytes: 118000000, minOS: '16.0', age: '12+', hue: 145,
    names: { cn: '贝塔聊天', jp: 'ベータチャット', kr: '베타 채팅' },
    description: 'Beta Chat — a cross-region chat app used to verify localized names and multi-country comparison.',
    releaseNotes: 'Bug fixes and performance improvements.',
  },
  c: {
    appleId: '1000000003', bundleId: 'com.fixture.gamma-photos', name: 'Gamma Photos', developer: 'Gamma Studio',
    genre: 'Photo & Video', rating: 4.8, ratingCount: 800, price: 2.99,
    priceText: { default: '$2.99', jp: '¥600', gb: '£2.99', de: '2,99 €' }, version: '2.0', releaseDate: '2025-06-01',
    updatedAt: '2026-12-15', sizeBytes: 88000000, minOS: '17.4', age: '4+', hue: 32,
    description: 'Gamma Photos is a paid photo editor for testing the paid filter and localized prices.',
    releaseNotes: 'New film filters.',
  },
  d: {
    appleId: '1000000004', bundleId: 'com.fixture.delta-mail', name: 'Delta Mail', developer: 'Delta Works',
    genre: 'Utilities', rating: 4.2, ratingCount: 3000, price: 0,
    priceText: { default: 'Free', cn: '免费' }, version: '1.0.5', releaseDate: '2025-01-10',
    updatedAt: '2026-12-12', sizeBytes: 56000000, minOS: '16.4', age: '4+', hue: 280,
    description: 'Delta Mail is a China-only mail client built for this fixture. It supports offline drafts, smart folders, scheduled sending and end-to-end encryption for teams.',
    releaseNotes: '稳定性提升。',
  },
  e: {
    appleId: '1000000005', bundleId: 'com.fixture.echo-todo', name: 'Echo Todo', developer: 'Echo Software',
    genre: 'Productivity', rating: 4.9, ratingCount: 900, price: 0,
    priceText: { default: 'Free', cn: '免费', jp: '無料' }, version: '0.9.3', releaseDate: '2025-09-09',
    updatedAt: '2026-12-19', sizeBytes: 21000000, minOS: '17.0', age: '4+', hue: 88,
    description: 'Echo Todo — a minimal todo app used for sorting and filter assertions.',
    releaseNotes: 'Initial release.',
  },
}
const APP_KEYS = Object.keys(APPS)

/** 每个国家可售的 App（顺序即免费榜顺序）。 */
const AVAIL = {
  us: ['a', 'b', 'c', 'e'], cn: ['d', 'b', 'e'], jp: ['a', 'b', 'c', 'e'], kr: ['a', 'b', 'e'],
  gb: ['a', 'b', 'c', 'e'], de: ['a', 'b', 'c', 'e'], fr: ['a', 'b', 'e'], ca: ['a', 'b', 'e'],
  au: ['a', 'b', 'e'], sg: ['a', 'b', 'e'], hk: ['a', 'b', 'e'], tw: ['a', 'b', 'e'], in: ['a', 'b', 'e'],
}
function availFor(country) { return AVAIL[country] || ['a', 'b'] }
function topFree(country) { return country === 'cn' ? ['d', 'b', 'e'] : ['a', 'b', 'c', 'e'].filter((k) => availFor(country).includes(k)) }
function topPaid(country) { return availFor(country).includes('c') ? ['c'] : [] }
function topGrossing(country) { return ['b', 'a'].filter((k) => availFor(country).includes(k)) }
function chartIds(country, chart) {
  if (chart === 'top-paid') return topPaid(country)
  if (chart === 'top-grossing') return topGrossing(country)
  return topFree(country)
}
function localName(key, country) { const app = APPS[key]; return (app.names && app.names[country]) || app.name }
function priceTextFor(key, country) { const app = APPS[key]; return (app.priceText && app.priceText[country]) || app.priceText.default }

function xmlEscape(value) { return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }
const iconCache = new Map()
function iconDataUrl(key) {
  if (iconCache.has(key)) return iconCache.get(key)
  const app = APPS[key]
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(' + app.hue + ',70%,84%)"/><stop offset="1" stop-color="hsl(' + app.hue + ',62%,62%)"/></linearGradient></defs><rect width="512" height="512" rx="112" fill="url(#g)"/><text x="256" y="330" text-anchor="middle" font-family="-apple-system,PingFang SC,sans-serif" font-size="240" font-weight="700" fill="#ffffff">' + xmlEscape(app.name[0]) + '</text></svg>'
  const url = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
  iconCache.set(key, url)
  return url
}
const shotCache = new Map()
function shotDataUrl(key, country, index, ipad) {
  const cacheKey = key + ':' + country + ':' + index + ':' + (ipad ? 'i' : 'p')
  if (shotCache.has(cacheKey)) return shotCache.get(cacheKey)
  const app = APPS[key]
  const w = ipad ? 640 : 320
  const h = ipad ? 480 : 480
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="hsl(' + app.hue + ',75%,94%)"/><stop offset="1" stop-color="hsl(' + app.hue + ',55%,76%)"/></linearGradient></defs><rect width="' + w + '" height="' + h + '" fill="url(#g)"/><rect x="18" y="24" width="' + (w - 36) + '" height="' + (h - 48) + '" rx="22" fill="rgba(255,255,255,.72)"/><text x="' + (w / 2) + '" y="' + (h / 2 - 8) + '" text-anchor="middle" font-family="-apple-system,PingFang SC,sans-serif" font-size="22" font-weight="700" fill="#1a1c1f">' + xmlEscape(localName(key, country)) + '</text><text x="' + (w / 2) + '" y="' + (h / 2 + 24) + '" text-anchor="middle" font-family="-apple-system,PingFang SC,sans-serif" font-size="14" fill="#666666">' + (ipad ? 'iPad' : 'iPhone') + ' 截图 ' + (index + 1) + '</text></svg>'
  const url = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
  shotCache.set(cacheKey, url)
  return url
}
function shotsFor(key, country, ipad) {
  const count = ipad ? 2 : 3
  if (key === 'd') return Array.from({ length: count }, (_, i) => `https://is1-ssl.mzstatic.com/image/${country}/${ipad ? 'ipad' : 'iphone'}/${i}.png`)
  return Array.from({ length: count }, (_, i) => shotDataUrl(key, country, i, ipad))
}

function rawLookup(key, country) {
  const app = APPS[key]
  const name = localName(key, country)
  return {
    trackId: Number(app.appleId), trackName: name, artistName: app.developer,
    artworkUrl512: key === 'd' ? 'https://is1-ssl.mzstatic.com/image/icon.png' : iconDataUrl(key),
    artworkUrl100: iconDataUrl(key), bundleId: app.bundleId,
    description: app.description, releaseNotes: app.releaseNotes,
    averageUserRating: app.rating, userRatingCount: app.ratingCount,
    price: app.price, currency: country === 'us' ? 'USD' : country === 'cn' ? 'CNY' : 'USD',
    formattedPrice: priceTextFor(key, country), genres: [app.genre], primaryGenreName: app.genre,
    contentAdvisoryRating: app.age, version: app.version,
    currentVersionReleaseDate: app.updatedAt + 'T00:00:00Z', releaseDate: app.releaseDate + 'T00:00:00Z',
    fileSizeBytes: app.sizeBytes, minimumOsVersion: app.minOS,
    languageCodesISO2A: ['EN', 'ZH', 'JA'],
    screenshotUrls: shotsFor(key, country, false), ipadScreenshotUrls: shotsFor(key, country, true),
    trackViewUrl: 'https://apps.apple.com/' + country + '/app/id' + app.appleId, sellerName: app.developer,
  }
}
function feedEntry(key, country) {
  const app = APPS[key]
  return {
    id: app.appleId, name: localName(key, country), artistName: app.developer,
    artworkUrl100: iconDataUrl(key), url: 'https://apps.apple.com/' + country + '/app/id' + app.appleId,
    releaseDate: app.updatedAt, genres: [],
  }
}
function legacyEntry(key, country) {
  const app = APPS[key]
  return {
    'im:name': { label: localName(key, country) },
    'im:image': [{ label: iconDataUrl(key) }],
    'im:artist': { label: app.developer },
    id: { attributes: { 'im:id': app.appleId } },
    category: { attributes: { label: app.genre } },
    'im:releaseDate': { label: app.updatedAt },
    link: [{ attributes: { rel: 'alternate', href: 'https://apps.apple.com/' + country + '/app/id' + app.appleId } }],
  }
}

const fetchLog = []
function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } })
}

/** 25 条评价 fixture：rating 1..5 循环；sort 行为与 Apple 网页端 catalog 代理同形。 */
function reviewRows(appleId, country, sort) {
  let rows = Array.from({ length: 25 }, (_, i) => {
    const rating = (i % 5) + 1
    const day = String(20 - Math.floor(i / 2)).padStart(2, '0')
    const hour = String(10 + (i % 10)).padStart(2, '0')
    return {
      id: 'rev-' + appleId + '-' + country + '-' + (i + 1),
      type: 'user-reviews',
      attributes: {
        date: '2026-12-' + day + 'T' + hour + ':15:00Z',
        isEdited: i === 0,
        rating,
        review: i === 0 ? '这是一条很长的评价，用来验证展开全文按钮。'.repeat(12) : 'Review body ' + (i + 1) + ' for ' + country,
        title: 'Review title ' + (i + 1),
        userName: 'reviewer' + (i + 1),
      },
    }
  })
  if (sort === 'helpful') rows = rows.slice().sort((a, b) => b.attributes.rating - a.attributes.rating || a.id.localeCompare(b.id))
  if (sort === 'favorable') rows = rows.filter((r) => r.attributes.rating >= 4)
  if (sort === 'critical') rows = rows.filter((r) => r.attributes.rating <= 2)
  return rows
}

globalThis.fetch = async (input) => {
  const url = new URL(String(input))
  if (url.hostname === 'is1-ssl.mzstatic.com') {
    fetchLog.push({ kind: 'image', path: url.pathname })
    const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xL5kAAAAASUVORK5CYII=', 'base64')
    return new Response(bytes, { headers: { 'content-type': 'image/png' } })
  }
  const country = (url.searchParams.get('country') || '').toLowerCase()
  if (url.hostname === 'rss.marketingtools.apple.com') {
    const m = /^\/api\/v2\/([a-z]{2})\/apps\/(top-free|top-paid)\/100\/apps\.json$/.exec(url.pathname)
    if (!m) return new Response('not found', { status: 404 })
    fetchLog.push({ kind: 'chart', chart: m[2], country: m[1] })
    return jsonResponse({ feed: { results: chartIds(m[1], m[2]).map((k) => feedEntry(k, m[1])) } })
  }
  if (url.hostname === 'itunes.apple.com') {
    if (/\/rss\/topgrossingapplications\/limit=100\/json$/.test(url.pathname)) {
      const cc = url.pathname.split('/')[1]
      fetchLog.push({ kind: 'chart', chart: 'top-grossing', country: cc })
      return jsonResponse({ feed: { entry: chartIds(cc, 'top-grossing').map((k) => legacyEntry(k, cc)) } })
    }
    if (url.pathname === '/lookup') {
      const ids = (url.searchParams.get('id') || '').split(',').filter(Boolean)
      fetchLog.push({ kind: 'lookup', country, count: ids.length })
      const results = ids.filter((id) => availFor(country).some((k) => APPS[k].appleId === id))
        .map((id) => rawLookup(APP_KEYS.find((k) => APPS[k].appleId === id), country))
      return jsonResponse({ resultCount: results.length, results })
    }
    if (url.pathname === '/search') {
      const term = (url.searchParams.get('term') || '').trim().toLowerCase()
      fetchLog.push({ kind: 'search', country, term })
      const results = availFor(country).filter((k) => {
        const app = APPS[k]
        return !term || (localName(k, country) + ' ' + app.developer + ' ' + app.bundleId).toLowerCase().includes(term)
      }).slice(0, 25).map((k) => rawLookup(k, country))
      return jsonResponse({ resultCount: results.length, results })
    }
  }
  if (url.hostname === 'apps.apple.com') {
    const m = /^\/api\/apps\/v1\/catalog\/([a-z]{2})\/apps\/(\d+)\/reviews$/.exec(url.pathname)
    if (m) {
    const cc = m[1]
    const id = m[2]
    const sort = url.searchParams.get('sort') || 'recent'
    const offset = Number(url.searchParams.get('offset') || 0)
    const limit = Number(url.searchParams.get('limit') || 20)
    fetchLog.push({ kind: 'reviews', country: cc, id, sort, offset })
    const key = APP_KEYS.find((k) => APPS[k].appleId === id)
    if (!key || !availFor(cc).includes(key) || limit > 20) {
      return new Response(JSON.stringify({ errors: [{ title: 'No related resources', status: '404' }] }), { status: 404, headers: { 'content-type': 'application/json' } })
    }
    const rows = reviewRows(id, cc, sort)
    const page = rows.slice(offset, offset + limit)
    const next = offset + limit < rows.length ? '/v1/catalog/' + cc + '/apps/' + id + '/reviews?offset=' + (offset + limit) : undefined
    return jsonResponse(next ? { next, data: page } : { data: page })
    }
  }
  if (url.hostname === 'apps.apple.com') {
    const m = /^\/api\/apps\/v1\/catalog\/([a-z]{2})\/apps\/(\d+)$/.exec(url.pathname)
    if (m && url.searchParams.get('extend') === 'versionHistory' && url.searchParams.get('platform') === 'iphone') {
      const cc = m[1]
      const id = m[2]
      fetchLog.push({ kind: 'versions', country: cc, id })
      const key = APP_KEYS.find((k) => APPS[k].appleId === id)
      if (!key || !availFor(cc).includes(key)) {
        return new Response(JSON.stringify({ errors: [{ title: 'No related resources', status: '404' }] }), { status: 404, headers: { 'content-type': 'application/json' } })
      }
      const history = Array.from({ length: 12 }, (_, i) => ({
        externalVersionId: 900000 - i,
        releaseDate: '2026-12-' + String(20 - i).padStart(2, '0'),
        releaseNotes: i === 0 ? '这是一条很长的版本说明，用来验证展开全文按钮。'.repeat(10) : 'Version ' + (12 - i) + ' notes for ' + cc,
        releaseTimestamp: '2026-12-20T10:00:00Z',
        versionDisplay: (12 - i) + '.' + i + '.0',
      }))
      return jsonResponse({ data: [{ id, type: 'apps', attributes: { platformAttributes: { ios: { versionHistory: history } } } }] })
    }
  }
  if (url.hostname === 'translate.googleapis.com') {
    return new Response('unreachable', { status: 500 })
  }
  if (url.hostname === 'api.mymemory.translated.net' && url.pathname === '/get') {
    const q = url.searchParams.get('q') || ''
    fetchLog.push({ kind: 'translate' })
    return jsonResponse({ responseStatus: 200, responseData: { translatedText: 'ZH[' + q.slice(0, 40) + ']' }, responseDetails: '' })
  }
  return new Response('not found', { status: 404 })
}

app.whenReady().then(() => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://*/*', 'http://*/*'] }, (_details, done) => done({ cancel: true }))
})
require('../dist/main/main.js')

/* ────────────────────────── probe helpers ────────────────────────── */

async function until(label, read, ms = 20000) {
  const deadline = Date.now() + ms
  let lastError = null
  while (Date.now() < deadline) {
    try {
      const value = await read()
      if (value) return value
    } catch (error) { lastError = error }
    await wait(60)
  }
  throw new Error('TIMEOUT ' + label + (lastError ? ' :: ' + lastError.message : ''))
}

;(async () => {
  await app.whenReady()
  const main = await until('main window', () => BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html') && !win.webContents.isLoading()))
  const ui = (script) => main.webContents.executeJavaScript(script)
  const shot = async (name) => {
    if (!OUT) return
    fs.mkdirSync(OUT, { recursive: true })
    await ui('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))')
    await wait(120)
    fs.writeFileSync(path.join(OUT, name + '.png'), (await main.webContents.capturePage()).toPNG())
  }
  const click = async (selector) => {
    await until('clickable ' + selector, () => ui('(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); return !!el && !el.disabled })()'))
    await ui('document.querySelector(' + JSON.stringify(selector) + ').click()')
  }
  const clickText = async (selector, text) => {
    const ok = await ui('(() => { const nodes = [...document.querySelectorAll(' + JSON.stringify(selector) + ')]; const node = nodes.find((n) => (n.innerText || "").includes(' + JSON.stringify(text) + ')); if (!node || node.disabled) return false; node.click(); return true })()')
    assert.ok(ok, 'clickText not found: ' + selector + ' :: ' + text)
  }
  const setInput = async (selector, value) => {
    const ok = await ui('(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); if (!el) return false; const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ' + JSON.stringify(value) + '); el.dispatchEvent(new Event("input", { bubbles: true })); return true })()')
    assert.ok(ok, 'setInput missing: ' + selector)
  }
  const text = async (selector) => (await ui('document.querySelector(' + JSON.stringify(selector) + ')?.innerText || ""')).trim()
  const savedList = () => ui('window.desktopApi.savedApps.list()')
  const waitAllSynced = (label) => until('all synced ' + label, async () => {
    const list = await savedList()
    return list.length > 0 && list.every((item) => !item.syncing)
  }, 30000)

  /* 1) 进入 收藏 → 项目收藏 */
  await until('app nav', () => ui('!!document.querySelector(".fn-collections")'))
  await click('.fn-collections')
  await until('collections rail', () => ui('!!document.querySelector(".collections-rail")'))
  await click('.collections-view-bar .kb-vault-switch')
  await until('view menu', () => ui('[...document.querySelectorAll(".dropdown-menu .menu-item")].some((n) => n.innerText.includes("项目收藏"))'))
  await ui('[...document.querySelectorAll(".dropdown-menu .menu-item")].find((n) => n.innerText.includes("项目收藏")).click()')
  await until('saved apps root', () => ui('!!document.querySelector(".sa-root")'))
  await until('us chart rows', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 4'), 30000)
  const rankNames = await ui('[...document.querySelectorAll(".sa-rank-row:not(.sa-skel-row) .sa-rank-name")].map((n) => n.innerText)')
  assert.deepEqual(rankNames, ['Alpha Notes', 'Beta Chat', 'Gamma Photos', 'Echo Todo'])
  assert.match(await text('.sa-list-summary'), /美国 · 免费榜 · 共 4 个/)
  await shot('01-ranking-us-free')
  console.log('PASS 排行榜：US 免费榜 4 条（RSS + 同国 lookup 补齐）')

  /* 本榜内搜索：名称 / 分类 / 无结果 / 清除 / 筛选下全选 */
  await setInput('.sa-rank-search-box input', 'beta')
  await until('chart search beta', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 1'))
  assert.equal(await text('.sa-rank-row:not(.sa-skel-row) .sa-rank-name'), 'Beta Chat')
  assert.match(await text('.sa-list-summary'), /找到 1 \/ 4 个/)
  await setInput('.sa-rank-search-box input', '效率')
  await until('chart search genre', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 2'))
  assert.deepEqual(await ui('[...document.querySelectorAll(".sa-rank-row:not(.sa-skel-row) .sa-rank-name")].map((n) => n.innerText)'), ['Alpha Notes', 'Echo Todo'])
  await setInput('.sa-rank-search-box input', 'zzz')
  await until('chart search empty', () => ui('!!document.querySelector(".sa-search-empty")'))
  assert.match(await text('.sa-search-empty'), /本榜没有匹配的 App/)
  assert.match(await text('.sa-list-summary'), /找到 0 \/ 4 个/)
  await shot('01b-ranking-search-empty')
  await click('.sa-search-clear')
  await until('chart search cleared', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 4'))
  await setInput('.sa-rank-search-box input', 'alpha')
  await until('chart search alpha', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 1'))
  await click('.sa-check-line')
  await until('filtered select all', () => ui('document.querySelector(".sa-selection-bar")?.innerText.includes("已选 1 个")'))
  await click('.sa-search-clear')
  await until('search cleared keeps selection', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 4 && document.querySelector(".sa-selection-bar")?.innerText.includes("已选 1 个")'))
  await clickText('.sa-selection-bar .sa-btn-ghost', '取消')
  await until('selection cleared after search test', () => ui('!document.querySelector(".sa-selection-bar")'))
  await shot('01c-ranking-search')
  console.log('PASS 排行榜搜索：名称 / 分类 / 无结果空态 / 清除 / 筛选下全选')

  /* 全选 / 取消全选 */
  await click('.sa-check-line')
  await until('select all 4', () => ui('document.querySelector(".sa-selection-bar")?.innerText.includes("已选 4 个")'))
  await click('.sa-check-line')
  await until('select all cleared', () => ui('!document.querySelector(".sa-selection-bar")'))

  /* 2) 榜单切换 + 国家切换 */
  await clickText('.sa-chart-tab', '畅销榜')
  await until('grossing rows', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 2'))
  assert.deepEqual(await ui('[...document.querySelectorAll(".sa-rank-row:not(.sa-skel-row) .sa-rank-name")].map((n) => n.innerText)'), ['Beta Chat', 'Alpha Notes'])
  await clickText('.sa-chart-tab', '付费榜')
  await until('paid rows', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 1'))
  assert.equal(await text('.sa-rank-row:not(.sa-skel-row) .sa-rank-name'), 'Gamma Photos')
  assert.equal(await text('.sa-rank-row:not(.sa-skel-row) .sa-rank-price'), '$2.99')
  await clickText('.sa-chart-tab', '免费榜')
  await until('free rows back', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 4'))
  await click('.sa-ctrl-country')
  await until('country pop', () => ui('!!document.querySelector(".sa-country-pop")'))
  await setInput('.sa-country-pop input', '中国')
  await until('CN option', () => ui('[...document.querySelectorAll(".sa-country-item")].some((n) => n.querySelector(".sa-country-item-code")?.innerText === "CN")'))
  await ui('[...document.querySelectorAll(".sa-country-item")].find((n) => n.querySelector(".sa-country-item-code")?.innerText === "CN").click()')
  await until('cn chart rows', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 3'), 30000)
  assert.deepEqual(await ui('[...document.querySelectorAll(".sa-rank-row:not(.sa-skel-row) .sa-rank-name")].map((n) => n.innerText)'), ['Delta Mail', '贝塔聊天', 'Echo Todo'])
  assert.match(await text('.sa-list-summary'), /中国 · 免费榜 · 共 3 个/)
  await shot('02-ranking-cn-free')
  console.log('PASS 排行榜：付费榜 / 国家切换（CN）与本地化名称')

  /* 3) 多选 → 收藏所选 → 后台抓取来源国 + pinned */
  await ui('document.querySelector(".sa-rank-row:not(.sa-skel-row) .sa-cbx").click()')
  await until('selection bar', () => ui('!!document.querySelector(".sa-selection-bar")'))
  assert.match(await text('.sa-selection-bar'), /已选 1 个/)
  await ui('document.querySelector(".sa-selection-bar .sa-btn-primary").click()')
  await until('saved count 1', async () => (await savedList()).length === 1, 20000)
  await waitAllSynced('after selected save')
  const afterSave = await savedList()
  assert.equal(afterSave[0].name, 'Delta Mail')
  assert.equal(afterSave[0].storefronts.length, 1, 'Delta Mail 只在 CN 上架')
  assert.equal(afterSave[0].attemptedCountries.length, 6, '来源国 + 5 个 pinned 市场')
  assert.equal(afterSave[0].ranks[0].rank, 1)
  assert.equal(await ui('document.querySelector(".sa-rank-row:not(.sa-skel-row) .sa-save-btn")?.classList.contains("saved")'), true)
  console.log('PASS 收藏：多选收藏所选 + 来源国与 6 个常用市场抓取 + 未上架快照')

  /* 4) 我的收藏 + 详情：概览 / 多国对比 / 拉取常用市场 / 添加国家 / 标签备注 */
  await clickText('.sa-side-nav', '全部收藏')
  await until('saved rows 1', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 1'))
  assert.equal(await text('.sa-saved-row:not(.sa-skel-row) .sa-saved-name'), 'Delta Mail')
  assert.match(await text('.sa-saved-row:not(.sa-skel-row) .sa-saved-meta'), /已抓取 1 国/)
  assert.match(await text('.sa-saved-row:not(.sa-skel-row) .sa-saved-ranks'), /CN 免费 #1/)
  await shot('03-saved-list')
  await ui('document.querySelector(".sa-saved-row:not(.sa-skel-row)").click()')
  await until('drawer name', () => ui('document.querySelector(".sa-detail-name")?.innerText === "Delta Mail"'), 15000)
  assert.match(await text('.sa-detail-body'), /3 种 · 含中文/)
  const hasLocalImage = selector => ui('(() => { const img = document.querySelector(' + JSON.stringify(selector) + '); return img?.src.startsWith("fishbone-media://saved-app/") && img.naturalWidth === 1 })()')
  await until('local saved icon', () => hasLocalImage('.sa-saved-row .sa-app-icon img'))
  await until('local detail screenshot', () => hasLocalImage('.sa-shot img'))
  const appRoot = path.join(projects, 'Asset', 'App', APPS.d.appleId)
  const pngCount = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => n.endsWith('.png')).length : 0
  await until('all screenshots persisted', () => pngCount(path.join(appRoot, 'cn', 'iphone')) === 3 && pngCount(path.join(appRoot, 'cn', 'ipad')) === 2)
  assert.equal(pngCount(appRoot), 1)
  const relocated = path.join(tmp, 'relocated-apps')
  const migrated = await ui('window.desktopApi.collections.setPath("projects", ' + JSON.stringify(relocated) + ')')
  assert.equal(migrated.ok, true, migrated.error)
  assert.equal(pngCount(path.join(relocated, APPS.d.appleId, 'cn', 'iphone')), 3)
  assert.equal(pngCount(path.join(relocated, APPS.d.appleId, 'cn', 'ipad')), 2)
  assert.equal(pngCount(path.join(relocated, APPS.d.appleId)), 1)
  console.log('PASS 本地图标与截图：自定义协议解码、双设备图片落盘与设置切换目录')
  await shot('04-detail-overview')
  await clickText('.sa-detail-tab', '多国对比')
  await until('compare table', () => ui('document.querySelectorAll(".sa-compare-table tbody tr").length === 6'))
  assert.match(await text('.sa-compare-summary'), /已抓取 1 \/ 尝试 6/)
  await clickText('.sa-compare-toolbar .sa-btn', '拉取常用市场')
  await until('common fetched', async () => { const d = await ui('window.desktopApi.savedApps.detail(' + JSON.stringify(afterSave[0].id) + ')'); return d && d.attemptedCountries.length === 12 }, 30000)
  await until('compare 12 rows', () => ui('document.querySelectorAll(".sa-compare-table tbody tr").length === 12'))
  await shot('05-detail-compare-12')
  await click('.sa-country-add')
  await until('detail country picker', () => ui('!!document.querySelector(".sa-country-pop")'))
  await setInput('.sa-country-pop input', '印度')
  await until('IN option', () => ui('[...document.querySelectorAll(".sa-country-item")].some((n) => n.querySelector(".sa-country-item-code")?.innerText === "IN")'))
  await ui('[...document.querySelectorAll(".sa-country-item")].find((n) => n.querySelector(".sa-country-item-code")?.innerText === "IN").click()')
  await until('IN fetched', async () => { const d = await ui('window.desktopApi.savedApps.detail(' + JSON.stringify(afterSave[0].id) + ')'); return !!d && d.attemptedCountries.includes('in') }, 30000)
  await clickText('.sa-detail-tab', '多国对比')
  await until('compare 13 rows', () => ui('document.querySelectorAll(".sa-compare-table tbody tr").length === 13'), 10000)
  console.log('PASS 详情：多国对比、拉取常用市场（12 国）、添加国家（IN）')
  await ui('[...document.querySelectorAll(".sa-country-chip")].find((n) => n.innerText.includes("中国") && !n.innerText.includes("香港")).click()')
  await until('back to CN snapshot', () => ui('document.querySelector(".sa-detail-name")?.innerText === "Delta Mail"'))
  await clickText('.sa-detail-tab', '概览')
  await until('overview note', () => ui('!!document.querySelector(".sa-note-area")'))
  await click('.sa-tag-add-btn')
  await setInput('.sa-tag-input', 'AI')
  await ui('document.querySelector(".sa-tag-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))')
  await until('tag added', () => ui('[...document.querySelectorAll(".sa-tag-chip")].some((n) => n.innerText.includes("AI"))'))
  await setInput('.sa-note-area', '关注订阅与评分变化')
  await ui('document.querySelector(".sa-note-area").blur()')
  await until('note saved', async () => { const d = await ui('window.desktopApi.savedApps.detail(' + JSON.stringify(afterSave[0].id) + ')'); return d && d.note === '关注订阅与评分变化' && d.tags.includes('AI') }, 15000)
  await shot('06-detail-tag-note')

  /* — 评价 tab：分页 / 展开全文 / 排序 / 切换国家空态 — */
  await clickText('.sa-detail-tab', '评价')
  await until('reviews first page', () => ui('document.querySelectorAll(".sa-review-card:not(.sa-review-skel)").length === 20'), 30000)
  assert.equal(await text('.sa-review-card:not(.sa-review-skel) .sa-review-title'), 'Review title 1')
  assert.match(await text('.sa-review-by'), /reviewer1/)
  assert.match(await text('.sa-review-by'), /已编辑/)
  assert.equal(await ui('document.querySelector(".sa-review-card:not(.sa-review-skel) .sa-review-stars").querySelectorAll(".on").length'), 1)
  assert.equal(await ui('!!document.querySelector(".sa-review-card:not(.sa-review-skel) .sa-review-text.clamp")'), true)
  await click('.sa-review-card:not(.sa-review-skel) .sa-more-link')
  await until('review expanded', () => ui('!document.querySelector(".sa-review-card:not(.sa-review-skel) .sa-review-text.clamp")'))
  assert.match(await text('.sa-reviews-foot'), /已加载 20 条/)
  await clickText('.sa-reviews-foot .sa-btn', '加载更多评价')
  await until('reviews second page', () => ui('document.querySelectorAll(".sa-review-card:not(.sa-review-skel)").length === 25'), 30000)
  assert.match(await text('.sa-reviews-foot'), /已显示全部 25 条/)
  await shot('06b-reviews-list')
  await clickText('.sa-review-sort', '好评优先')
  await until('favorable 10', () => ui('document.querySelectorAll(".sa-review-card:not(.sa-review-skel)").length === 10'))
  assert.equal(await ui('[...document.querySelectorAll(".sa-review-card:not(.sa-review-skel) .sa-review-stars")].every((s) => s.querySelectorAll(".on").length >= 4)'), true)
  await clickText('.sa-review-sort', '差评优先')
  await until('critical 10', () => ui('document.querySelectorAll(".sa-review-card:not(.sa-review-skel)").length === 10'))
  assert.equal(await ui('[...document.querySelectorAll(".sa-review-card:not(.sa-review-skel) .sa-review-stars")].every((s) => s.querySelectorAll(".on").length <= 2)'), true)
  await clickText('.sa-review-sort', '最有帮助')
  await until('helpful first page', () => ui('document.querySelectorAll(".sa-review-card:not(.sa-review-skel)").length === 20'))
  assert.equal(await ui('document.querySelector(".sa-review-card:not(.sa-review-skel) .sa-review-stars").querySelectorAll(".on").length'), 5)
  await clickText('.sa-review-sort', '最新')
  await until('recent first page', () => ui('document.querySelectorAll(".sa-review-card:not(.sa-review-skel)").length === 20'))
  assert.equal(await ui('document.querySelector(".sa-review-card:not(.sa-review-skel) .sa-review-stars").querySelectorAll(".on").length'), 1)
  await ui('[...document.querySelectorAll(".sa-country-chip")].find((n) => n.innerText.includes("美国"))?.click()')
  await until('US overview after chip', () => ui('document.querySelector(".sa-detail-tab.active")?.innerText.includes("概览")'), 10000)
  await clickText('.sa-detail-tab', '评价')
  await until('reviews empty US', () => ui('!!document.querySelector(".sa-reviews-empty")'), 20000)
  assert.match(await text('.sa-reviews-empty'), /这个地区还没有评价/)
  await shot('06c-reviews-empty')
  await ui('[...document.querySelectorAll(".sa-country-chip")].find((n) => n.innerText.includes("中国") && !n.innerText.includes("香港"))?.click()')
  await until('CN overview back', () => ui('document.querySelector(".sa-detail-tab.active")?.innerText.includes("概览")'), 10000)
  await clickText('.sa-detail-tab', '评价')
  await until('reviews CN again', () => ui('document.querySelectorAll(".sa-review-card:not(.sa-review-skel)").length === 20'), 30000)
  console.log('PASS 评价：分页 20→25 / 展开全文 / 4 种排序 / 无评价空态 / 切国家重载')

  /* — 翻译：概览简介 / 评价标题与内容 / 原文切换 — */
  await clickText('.sa-detail-tab', '概览')
  await until('overview desc', () => ui('!!document.querySelector(".sa-desc-text")'))
  await clickText('.sa-drawer-foot .sa-btn', '翻译')
  await until('desc translated', () => ui('document.querySelector(".sa-desc-text")?.innerText.startsWith("ZH[")'), 30000)
  assert.match(await text('.sa-desc-text'), /^ZH\[/)
  assert.ok(await ui('!!document.querySelector(".sa-translated-badge")'), '应显示已翻译徽标')
  await shot('06e-translate-desc')
  await clickText('.sa-drawer-foot .sa-btn', '关闭翻译')
  await until('desc original restored', () => ui('!document.querySelector(".sa-desc-text")?.innerText.startsWith("ZH[")'), 20000)
  await clickText('.sa-drawer-foot .sa-btn', '翻译')
  await until('desc translated again', () => ui('document.querySelector(".sa-desc-text")?.innerText.startsWith("ZH[")'), 20000)
  const reviewStart = performance.now()
  await clickText('.sa-detail-tab', '评价')
  await until('review titles translated', () => ui('[...document.querySelectorAll(".sa-review-card:not(.sa-review-skel) .sa-review-title")][0]?.innerText.startsWith("ZH[")'), 30000)
  console.log('PERF 20 条评价首条译文可见 (ms):', Math.round(performance.now() - reviewStart))
  assert.equal(await ui('document.querySelectorAll(".sa-review-title")[19].innerText'), 'Review title 20', '首条译文不应等待整页')
  assert.ok(await ui('!!document.querySelector(".sa-drawer-foot button[aria-busy=true]:enabled")'), '翻译过程中可以停止')
  await until('review text translated', () => ui('[...document.querySelectorAll(".sa-review-card:not(.sa-review-skel) .sa-review-text")].some((n) => n.innerText.startsWith("ZH["))'), 20000)
  assert.equal(await ui('[...document.querySelectorAll(".sa-review-card:not(.sa-review-skel) .sa-review-text")].some((n) => n.innerText.startsWith("ZH["))'), true)
  await shot('06f-translate-reviews')
  await clickText('.sa-review-card:not(.sa-review-skel) .sa-more-link', '查看原文')
  await until('first review original back', () => ui('document.querySelector(".sa-review-title")?.innerText === "Review title 1"'), 15000)
  await clickText('.sa-drawer-foot .sa-btn', '关闭翻译')
  await until('cancel mid-page', () => ui('document.querySelectorAll(".sa-review-title")[1]?.innerText === "Review title 2"'))
  await clickText('.sa-drawer-foot .sa-btn', '翻译')
  await until('resume translated reviews', () => ui('document.querySelector(".sa-review-title")?.innerText.startsWith("ZH[")'))
  const translationCalls = () => fetchLog.filter(item => item.kind === 'translate').length
  const atTabSwitch = translationCalls()
  console.log('PASS 翻译：概览简介 / 评价标题内容 / 关闭恢复 / 单条原文切换')

  /* — 版本 tab：列表 / 展开说明 / 刷新 — */
  await clickText('.sa-detail-tab', '版本')
  await until('versions 12 rows', () => ui('document.querySelectorAll(".sa-version-row:not(.sa-version-skel)").length === 12'), 30000)
  assert.equal(await text('.sa-version-row:not(.sa-version-skel) .sa-version-tag'), '版本 12.0.0')
  assert.equal(await ui('!!document.querySelector(".sa-version-row:not(.sa-version-skel) .sa-version-notes.clamp")'), true)
  await click('.sa-version-row:not(.sa-version-skel) .sa-more-link')
  await until('version notes expanded', () => ui('!document.querySelector(".sa-version-row:not(.sa-version-skel) .sa-version-notes.clamp")'))
  assert.match(await text('.sa-reviews-note, .sa-versions .sa-reviews-note'), /已加载 12 个版本/)
  await shot('06d-versions')
  await until('translation no longer busy', () => ui('!!document.querySelector(".sa-drawer-foot button[aria-pressed=true][aria-busy=false]")'))
  console.log('PASS 版本：12 条历史 / 展开说明 / 计数提示')

  await click('.sa-drawer-bar .sa-icon-btn')
  await until('drawer closed', () => ui('!document.querySelector(".sa-drawer")'))
  console.log('PASS 详情：标签与备注自动保存')

  /* 5) 链接导入：填入示例 → 预览 → 收藏 3 个 */
  await click('.sa-page-actions .sa-btn-primary')
  await until('import modal', () => ui('!!document.querySelector(".sa-import-modal")'))
  assert.ok(await ui('!!document.querySelector(".sa-linklike")'), '应提供填入示例入口')
  await setInput('.sa-link-area', [
    'https://apps.apple.com/us/app/alpha-notes/id1000000001',
    'https://apps.apple.com/cn/app/beta-chat/id1000000002',
    'https://apps.apple.com/us/app/gamma-photos/id1000000003',
    'not a link',
    'id1000000001',
  ].join(String.fromCharCode(10)))
  await until('preview 5 rows', () => ui('document.querySelectorAll(".sa-preview-row").length === 5'), 30000)
  await until('link stats hint', () => ui('document.querySelector(".sa-import-foot-hint")?.innerText.includes("可收藏 3")'), 10000).catch(async (error) => {
    console.log('DEBUG import foot:', JSON.stringify(await ui('document.querySelector(".sa-import-foot")?.innerText || "NO FOOT"')))
    throw error
  })
  assert.match(await text('.sa-import-foot-hint'), /共 5 行 · 可收藏 3 · 已收藏 0 · 无效 2/)
  await shot('07-import-link-preview')
  await clickText('.sa-import-foot .sa-btn-primary', '收藏 3 个 App')
  await until('saved count 4', async () => (await savedList()).length === 4, 20000)
  await waitAllSynced('after link import')
  assert.match(await text('.sa-page-title'), /我的收藏/)
  await shot('08-saved-after-link-import')
  console.log('PASS 链接导入：示例校验、预览统计、确认导入 3 个 App')

  /* 6) 搜索导入：beta 已收藏提示；echo 收藏 */
  await click('.sa-page-actions .sa-btn-primary')
  await until('import modal 2', () => ui('!!document.querySelector(".sa-import-modal")'))
  await clickText('.sa-import-tab', '搜索 App Store')
  await until('search input', () => ui('!!document.querySelector(".sa-search-input-wrap input")'))
  await setInput('.sa-search-input-wrap input', 'beta')
  await until('search beta result', () => ui('document.querySelectorAll(".sa-result-row").length === 1'), 20000)
  assert.match(await text('.sa-result-row'), /已收藏/)
  await setInput('.sa-search-input-wrap input', 'echo')
  await until('search echo result', () => ui('document.querySelectorAll(".sa-result-row").length === 1'), 20000)
  await click('.sa-result-row .sa-btn-primary')
  await until('saved count 5', async () => (await savedList()).length === 5, 20000)
  await waitAllSynced('after search import')
  await shot('09-import-search')
  await clickText('.sa-import-foot .sa-btn-primary', '查看我的收藏')
  await until('saved rows 5', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 5'))
  console.log('PASS 搜索导入：已收藏徽标、收藏后同步并回到我的收藏')

  /* 7) 搜索 / 筛选 / 排序 */
  await setInput('.sa-search-box input', '贝塔')
  await until('search by localized name', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 1'))
  assert.equal(await text('.sa-saved-row:not(.sa-skel-row) .sa-saved-name'), '贝塔聊天')
  await setInput('.sa-search-box input', '')
  await until('all 5 rows', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 5'))
  await click('.sa-filter-btn')
  await until('filter pop', () => ui('!!document.querySelector(".sa-filter-pop")'))
  await clickText('.sa-filter-pop .sa-fchip', '效率')
  await until('productivity 2 rows', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 2'))
  await clickText('.sa-filter-pop .sa-fchip', '≥ 4.8')
  await until('productivity 4.8 1 row', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 1'))
  assert.equal(await text('.sa-saved-row:not(.sa-skel-row) .sa-saved-name'), 'Echo Todo')
  await clickText('.sa-filter-foot .sa-btn-primary', '完成')
  await until('active chips', () => ui('document.querySelectorAll(".sa-filter-chip").length === 2'))
  await shot('10-saved-filtered')
  await click('.sa-clear-all')
  await until('filter cleared', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 5'))
  await click('.sa-sort-btn')
  await until('sort menu', () => ui('!!document.querySelector(".sa-menu-pop")'))
  await clickText('.sa-menu-pop .sa-pop-item', '评分最高')
  await until('sorted by rating', () => ui('document.querySelector(".sa-saved-row:not(.sa-skel-row) .sa-saved-name")?.innerText === "Echo Todo"'))
  await click('.sa-sort-btn')
  await until('sort menu 2', () => ui('!!document.querySelector(".sa-menu-pop")'))
  await clickText('.sa-menu-pop .sa-pop-item', '名称')
  await until('sorted by name', () => ui('document.querySelector(".sa-saved-row:not(.sa-skel-row) .sa-saved-name")?.innerText === "贝塔聊天"'))
  console.log('PASS 我的收藏：本地搜索（含多国名称）、筛选、排序')

  /* 8) Beta Chat 多国对比 + 名称本地化 + 点击行切国家 */
  await setInput('.sa-search-box input', 'Beta Chat')
  await until('beta row', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 1'))
  await ui('document.querySelector(".sa-saved-row:not(.sa-skel-row)").click()')
  await until('beta drawer', () => ui('document.querySelector(".sa-detail-name")?.innerText === "贝塔聊天"'), 15000)
  await clickText('.sa-detail-tab', '多国对比')
  await until('beta compare 6', () => ui('document.querySelectorAll(".sa-compare-table tbody tr").length === 6'))
  const compareText = await text('.sa-compare-table')
  assert.match(compareText, /Beta Chat/)
  assert.match(compareText, /贝塔聊天/)
  assert.match(compareText, /ベータチャット/)
  assert.match(compareText, /베타 채팅/)
  await shot('11-beta-compare')
  await ui('[...document.querySelectorAll(".sa-compare-table tbody tr")].find((n) => n.innerText.includes("日本"))?.click()')
  await until('switched to JP overview', () => ui('document.querySelector(".sa-detail-name")?.innerText === "ベータチャット"'))
  console.log('PASS 多国对比：6 国本地化名称、点行切国家概览')
  await click('.sa-drawer-bar .sa-icon-btn')
  await until('drawer closed 2', () => ui('!document.querySelector(".sa-drawer")'))
  await setInput('.sa-search-box input', '')
  await until('all rows again', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 5'))

  /* 9) 行菜单 → 移除收藏 */
  await ui('(() => { const row = [...document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)")].find((n) => n.innerText.includes("Delta Mail")); row.querySelector(".sa-saved-more").click() })()')
  await until('row menu', () => ui('!!document.querySelector(".sa-row-layer .sa-menu-pop")'))
  await clickText('.sa-row-layer .sa-pop-item', '移除收藏')
  await until('confirm dialog', () => ui('!!document.querySelector(".modal .btn-danger")'))
  await shot('12-remove-confirm')
  await ui('document.querySelector(".modal .btn-danger").click()')
  await until('saved count 4 after remove', async () => (await savedList()).length === 4, 15000)
  await until('saved rows 4', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 4'))
  assert.equal((await savedList()).some((a) => a.name === 'Delta Mail'), false)
  console.log('PASS 移除收藏：确认弹窗、列表与数据库同步删除')

  /* 9.5) 未收藏行 → previewApp 预览 → 收藏 → 切到正式详情 */
  await clickText('.sa-side-nav', '各国排行榜')
  await until('cn chart back', () => ui('document.querySelectorAll(".sa-rank-row:not(.sa-skel-row)").length === 3'), 30000)
  await ui('document.querySelector(".sa-rank-row:not(.sa-skel-row)").click()')
  await until('preview drawer', () => ui('!!document.querySelector(".sa-drawer .sa-preview-hint")'), 15000)
  assert.equal(await text('.sa-detail-name'), 'Delta Mail')
  await shot('13-preview-drawer')
  await click('.sa-drawer-foot .sa-btn-primary')
  await until('saved count 5 via preview', async () => (await savedList()).length === 5, 20000)
  await until('drawer switched to saved detail', () => ui('!!document.querySelector(".sa-drawer .sa-badge-ok")'), 15000)
  await waitAllSynced('after preview save')
  await shot('14-preview-saved')
  await click('.sa-drawer-bar .sa-icon-btn')
  await until('drawer closed 3', () => ui('!document.querySelector(".sa-drawer")'))
  console.log('PASS 未收藏预览：previewApp → 收藏 → 切正式详情并同步')

  /* 10) 榜单缓存：第二次调用命中 fromCache；force 刷新重抓 */
  const cache1 = await ui('window.desktopApi.savedApps.chart("us", "top-free").then((r) => ({ fromCache: r.fromCache, n: r.entries.length }))')
  assert.equal(cache1.n, 4)
  const cache2 = await ui('window.desktopApi.savedApps.chart("us", "top-free").then((r) => r.fromCache)')
  assert.equal(cache2, true, '榜单 15 分钟缓存应命中')
  const forced = await ui('window.desktopApi.savedApps.chart("us", "top-free", { force: true }).then((r) => r.fromCache)')
  assert.equal(forced, false, 'force 刷新应重新抓取')
  console.log('PASS 榜单缓存：TTL 命中 / force 刷新')

  /* 11) 刷新窗口后数据仍在（SQLite 持久化） */
  main.reload()
  await until('reloaded window', () => ui('!!document.querySelector(".fn-collections")'), 20000)
  await click('.fn-collections')
  await until('rail after reload', () => ui('!!document.querySelector(".collections-rail")'))
  await click('.collections-view-bar .kb-vault-switch')
  await until('menu after reload', () => ui('[...document.querySelectorAll(".dropdown-menu .menu-item")].some((n) => n.innerText.includes("项目收藏"))'))
  await ui('[...document.querySelectorAll(".dropdown-menu .menu-item")].find((n) => n.innerText.includes("项目收藏")).click()')
  await until('root after reload', () => ui('!!document.querySelector(".sa-root")'))
  await until('saved count persisted 5', async () => (await savedList()).length === 5, 15000)
  await clickText('.sa-side-nav', '全部收藏')
  await until('saved rows persisted 5', () => ui('document.querySelectorAll(".sa-saved-row:not(.sa-skel-row)").length === 5'))
  console.log('PASS 重启窗口后收藏仍在（SQLite 持久化）')
  assert.ok(translationCalls() <= atTabSwitch + 2, '离开评价后，除已提交的两段外不应再翻译旧页面')
  console.log('PASS 翻译：首卡增量展示、翻译中关闭、切页停止追加请求')

  console.log('PASS saved-apps native: 排行 / 导入 / 抓取 / 详情 / 筛选搜索 / 移除 / 持久化 全部通过')
  console.log('fetch calls:', JSON.stringify(fetchLog.reduce((acc, item) => { acc[item.kind] = (acc[item.kind] || 0) + 1; return acc }, {})))
  app.exit(0)
})().catch((error) => {
  console.error('FAIL saved-apps native:', error && error.stack || error)
  app.exit(1)
})
