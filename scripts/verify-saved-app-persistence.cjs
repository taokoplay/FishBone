'use strict'

// Run after tsc. Only fixture data and a temporary SQLite profile are used.
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { ProjectDatabase } = require('../dist/main/db/project-database')
const { SavedAppsService } = require('../dist/main/appstore/saved-apps')
const { SavedAppImages } = require('../dist/main/appstore/app-images')
const { TranslateService } = require('../dist/main/appstore/translate')

const appleId = '123456789'
const country = 'us'
const cdn = 'https://is1-ssl.mzstatic.com/image/'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xL5kAAAAASUVORK5CYII=', 'base64')
const fixture = {
  appleId, name: 'Example', bundleId: 'org.example', developer: 'Demo', description: 'Hello', releaseNotes: 'Notes',
  rating: 5, ratingCount: 7, price: 0, priceText: 'Free', currency: 'USD', primaryGenre: 'Games', genres: [],
  ageRating: '4+', version: '3', releaseDate: '2025-01-01', updatedAt: '2026-01-01', sizeBytes: 150, minOS: '17',
  languageCodes: ['EN'], artworkUrl: cdn + 'icon.png', screenshotUrls: [cdn + 'one.png', cdn + 'two.png'],
  ipadScreenshotUrls: [cdn + 'pad.png'], trackViewUrl: '', sellerName: 'Example',
}
const client = {
  lookup: async (_, cc) => cc === country ? [fixture] : [],
  reviews: async (id, cc, {sort, offset}) => ({ appleId: id, country: cc, sort, offset, nextOffset: offset ? null : 20,
    reviews: [{ id: 'r' + offset, title: 'Title', author: 'A', content: 'Body', rating: 4, date: '2026-01-01', isEdited: false }] }),
  versions: async (id, cc) => ({ appleId: id, country: cc, versions: [{ version: '3', releaseDate: '2026-01-01', releaseNotes: 'Notes' }] }),
}

async function run(tmp) {
  let root = path.join(tmp, 'App')
  const file = path.join(tmp, 'profile.sqlite')
  let db = new ProjectDatabase(file)
  assert.equal(db.kind, 'sqlite')
  let now = Date.now()
  const downloads = []
  const fetchImage = async url => { downloads.push(url); return new Response(png) }
  let images = new SavedAppImages(db, () => root, fetchImage)
  const service = new SavedAppsService(db, { client, images, now: () => now })
  const page = await service.reviews(appleId, country)
  const history = await service.versions(appleId, country)
  assert.equal(db.getSavedAppVersions(appleId, country), null)
  assert.equal(db.getSavedAppReviews(appleId, country, 'recent', 0), null)
  assert.equal((await service.previewApp(appleId, country)).iconUrl, fixture.artworkUrl)
  assert.equal(downloads.length, 0)
  const added = await service.addMany([{ appleId, country, source: { type: 'link' } }])
  const id = added.addedIds[0]
  await service.syncQueue
  await images.idle()
  assert.equal(downloads.length, 4, 'only saved assets, one icon, ordered iPhone and iPad screenshots')
  const second = await service.reviews(appleId, country, { offset: 20 })
  assert.deepEqual(db.getSavedAppReviews(appleId, country, 'recent', 0).value, page)
  assert.deepEqual(db.getSavedAppVersions(appleId, country).value, history)
  assert.equal(db.getSavedApp(id).iconUrl, fixture.artworkUrl)
  const translator = new TranslateService({ database: db, fetchImpl: async () => Response.json([[['translated', 'Body']]]) })
  const translated = await translator.translate(['Body'], 'zh-CN')
  db.storage.db.close()

  db = new ProjectDatabase(file)
  let unexpected = 0
  const offline = async () => { unexpected++; throw new Error('offline') }
  const offlineClient = { reviews: offline, versions: offline, lookup: offline }
  images = new SavedAppImages(db, () => root, offline)
  const restored = new SavedAppsService(db, { client: offlineClient, images, now: () => now, isOnline: () => false })
  assert.deepEqual(await restored.reviews(appleId, country), page)
  assert.deepEqual(await restored.reviews(appleId, country, { offset: page.nextOffset }), second)
  assert.deepEqual(await restored.versions(appleId, country), history)
  const saved = new TranslateService({ database: db, fetchImpl: offline })
  assert.deepEqual(await saved.translate(['Body'], 'zh-CN'), translated)
  now += 31 * 60000
  assert.equal((await restored.reviews(appleId, country)).stale, true)
  assert.equal((await restored.versions(appleId, country)).stale, true)
  const details = restored.detail(id)
  const snap = details.snapshots.find(s => s.country === country)
  const paths = [restored.list()[0].iconUrl, ...snap.screenshotUrls, ...snap.ipadScreenshotUrls]
  assert.equal(snap.artworkUrl, paths[0])
  assert.equal((await images.response(new URL('fishbone-media://saved-app/123456789/icon-aaaaaaaaaaaaaaaaaaaa'))).status, 404)
  const moved = path.join(tmp, 'moved')
  await images.copyTo(moved)
  root = moved
  images.backfill()
  await images.idle()
  for (const src of paths) {
    assert.ok(src.startsWith('fishbone-media://saved-app/' + appleId + '/'))
    const response = await images.response(new URL(src))
    assert.equal(response.status, 200)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), png)
  }
  assert.equal(unexpected, 0, 'reopened profile must work completely offline')
  console.log('PASS SQLite reopen: preview promotion, saved pages, versions, translations, offline image reads and relocation')

  const shot = path.join(root, new URL(paths[1]).pathname.slice(1) + '.png')
  assert.ok(shot.startsWith(path.join(tmp, 'moved', appleId, 'us', 'iphone') + path.sep))
  await fs.unlink(shot)
  const repaired = new SavedAppImages(db, () => root, fetchImage)
  repaired.backfill()
  await repaired.idle()
  assert.equal(downloads.length, 5)
  assert.equal(downloads[4], fixture.screenshotUrls[0])
  assert.deepEqual(await fs.readFile(shot), png)
  const note = path.join(root, appleId, 'keep.txt')
  await fs.writeFile(note, 'user file')
  const deletion = new SavedAppsService(db, { client: offlineClient, images: repaired })
  await deletion.remove(id)
  await repaired.idle()
  assert.equal(await fs.readFile(note, 'utf8'), 'user file')
  await assert.rejects(fs.access(shot), { code: 'ENOENT' })
  assert.equal(db.getSavedAppReviews(appleId, country, 'recent', 0), null)
  assert.equal(db.getSavedAppVersions(appleId, country), null)
  console.log('PASS selective image repair and scoped removal')

  let finishLookup, finishVersions
  const slow = new SavedAppsService(db, { images: repaired, client: {
    lookup: () => new Promise(resolve => { finishLookup = resolve }),
    versions: () => new Promise(resolve => { finishVersions = resolve }),
  } })
  const fresh = await slow.addMany([{ appleId, country, source: { type: 'link' } }])
  const loading = slow.versions(appleId, country)
  await slow.remove(fresh.addedIds[0])
  finishLookup([fixture])
  finishVersions(history)
  await Promise.all([slow.syncQueue, loading])
  await repaired.idle()
  assert.equal(db.listSavedAppSnapshots(appleId).length, 0)
  assert.equal(db.getSavedAppVersions(appleId, country), null)
  db.storage.db.close()
  console.log('PASS in-flight responses cannot recreate removed records')
}

async function main() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-app-storage-'))
  try { await run(root) } finally { await fs.rm(root, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
