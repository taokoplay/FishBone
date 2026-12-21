'use strict'

// After tsc: ELECTRON_RUN_AS_NODE=1 ./node_modules/.bin/electron scripts/verify-saved-app-db-cache.cjs
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { ProjectDatabase } = require('../dist/main/db/project-database.js')
const { TranslateService } = require('../dist/main/appstore/translate.js')

const appleId = '111111'
const other = '222222'
const review = { id: 'r1', author: 'A', rating: 4, title: 'Good', content: 'Works.', date: '2026-10-03', isEdited: false }
const page = { appleId, country: 'us', sort: 'recent', offset: 0, nextOffset: 20, reviews: [review] }
const history = { appleId, country: 'us', versions: [{ version: '2.1', releaseDate: '2026-10-01', releaseNotes: 'Faster.' }] }
const source = 'A'.repeat(450) + 'B'
const hash = text => createHash('sha256').update(text).digest('hex')

async function seed(db) {
  for (const id of [appleId, other]) {
    db.createSavedApp({ appleId: id, primaryStorefront: 'us', source: { type: 'link' } })
  }
  db.putSavedAppReviews({ ...page, reviews: [], nextOffset: null }, 1)
  db.putSavedAppReviews(structuredClone(page), 11)
  db.putSavedAppReviews({ ...page, offset: 20, nextOffset: null, reviews: [] }, 12)
  db.putSavedAppReviews({ ...page, sort: 'helpful' }, 13)
  db.putSavedAppReviews({ ...page, country: 'ca' }, 14)
  db.putSavedAppReviews({ ...page, appleId: other }, 15)
  db.putSavedAppVersions({ ...history, versions: [] }, 1)
  db.putSavedAppVersions(structuredClone(history), 21)
  db.putSavedAppVersions({ ...history, country: 'ca', versions: [] }, 22)
  db.putSavedAppVersions({ ...history, appleId: other }, 23)

  const calls = []
  const service = new TranslateService({
    database: db, minIntervalMs: 0,
    fetchImpl: async url => {
      const q = new URL(url).searchParams.get('q')
      calls.push(q)
      if (url.includes('/translate_a/single')) throw new Error('force fallback')
      if (q === 'error') throw new Error('offline')
      const translatedText = q === 'quota' ? 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS' : `ok:${q.length}`
      return { ok: true, json: async () => ({ responseStatus: 200, responseData: { translatedText } }) }
    },
  })
  const result = await service.translate([source, '中文', ''], 'zh-CN')
  assert.equal(result[0].translated, 'ok:450ok:1')
  assert.deepEqual(result.map(x => x.skipped), [false, true, true])
  assert.deepEqual(calls, ['A'.repeat(450), 'A'.repeat(450), 'B'])
  assert.equal(db.getSavedAppTranslation(hash('A'.repeat(450)), 'zh-CN'), null)
  assert.equal(db.getSavedAppTranslation(hash('中文'), 'zh-CN'), null)
  assert.equal(db.getSavedAppTranslation(hash(source), 'en'), null)
  db.putSavedAppTranslation(hash(source), 'en', 'other language')
  for (const text of ['error', 'A'.repeat(450) + 'quota']) {
    await assert.rejects(service.translate([text], 'zh-CN'), /offline|quota exceeded/)
    assert.equal(db.getSavedAppTranslation(hash(text), 'zh-CN'), null)
  }
  db.resetAll()
}

async function verify(db) {
  const read = () => db.getSavedAppReviews(appleId, 'us', 'recent', 0)
  const versions = () => db.getSavedAppVersions(appleId, 'us')
  read().value.reviews[0].content = 'mutated'
  versions().value.versions[0].releaseNotes = 'mutated'
  assert.deepEqual(read(), { at: 11, value: page })
  assert.deepEqual(versions(), { at: 21, value: history })
  assert.deepEqual(db.getSavedAppReviews(appleId, 'us', 'recent', 20), {
    at: 12, value: { ...page, offset: 20, nextOffset: null, reviews: [] },
  })
  assert.equal(db.getSavedAppReviews(appleId, 'us', 'helpful', 0).at, 13)
  assert.equal(db.getSavedAppReviews(appleId, 'ca', 'recent', 0).at, 14)
  assert.deepEqual(db.getSavedAppVersions(appleId, 'ca').value.versions, [])
  assert.equal(db.getSavedAppTranslation(hash(source), 'en'), 'other language')
  const service = new TranslateService({ database: db, fetchImpl: async () => assert.fail('must hit database') })
  assert.equal((await service.translate([source], 'zh-CN'))[0].translated, 'ok:450ok:1')

  const { id } = db.getSavedAppByAppleId(appleId)
  if (db.kind === 'sqlite') {
    const sql = db.storage.db
    sql.prepare('UPDATE db_saved_app_reviews SET reviews = ? WHERE country = ?').run('{', 'ca')
    sql.prepare('UPDATE db_saved_app_versions SET versions = ? WHERE country = ?').run('[null]', 'ca')
    assert.equal(db.getSavedAppReviews(appleId, 'ca', 'recent', 0), null)
    assert.equal(db.getSavedAppVersions(appleId, 'ca'), null)
    sql.exec(`CREATE TEMP TRIGGER stop_delete BEFORE DELETE ON db_saved_app_versions
              BEGIN SELECT RAISE(ABORT, 'rollback test'); END`)
    assert.throws(() => db.deleteSavedApp(id), /rollback test/)
    sql.exec('DROP TRIGGER stop_delete')
    assert.ok(db.getSavedApp(id) && read() && versions())
  }
  db.deleteSavedApp(id)
  assert.equal(read(), null)
  assert.equal(versions(), null)
  assert.equal(db.getSavedAppReviews(appleId, 'us', 'recent', 20), null)
  assert.equal(db.getSavedAppReviews(appleId, 'us', 'helpful', 0), null)
  assert.equal(db.getSavedAppReviews(other, 'us', 'recent', 0).at, 15)
  assert.equal(db.getSavedAppVersions(other, 'us').at, 23)
  assert.equal(db.getSavedAppTranslation(hash(source), 'zh-CN'), 'ok:450ok:1')
  console.log(`PASS ${db.kind}: review pages, versions, translations, reset and removal`)
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-saved-app-cache-'))
  const file = path.join(dir, 'cache.sqlite')
  let db
  try {
    db = new ProjectDatabase(file)
    assert.equal(db.kind, 'sqlite')
    await seed(db)
    db.storage.db.close()
    db = new ProjectDatabase(file)
    assert.equal(db.kind, 'sqlite')
    await verify(db)
    // Missing parent directory intentionally exercises the native fallback.
    const memory = new ProjectDatabase(path.join(dir, 'missing', 'cache.sqlite'))
    assert.equal(memory.kind, 'memory')
    await seed(memory)
    await verify(memory)
  } finally {
    if (db?.storage.db?.open) db.storage.db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
