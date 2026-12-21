#!/usr/bin/env node
'use strict'

// 直接运行源码：node --experimental-strip-types scripts/verify-saved-app-image-files.cjs
// 已编译时也可用 node scripts/verify-saved-app-image-files.cjs。
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { isAppImageUrl, ensureAppImage, hasAppImage, readAppImage, copyAppImage, deleteAppImage } = process.features.typescript
  ? require('../src/main/appstore/app-image-files.ts')
  : require('../dist/main/appstore/app-image-files.js')

const url = 'https://is1-ssl.mzstatic.com/image/abc.jpg'
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xL5kAAAAASUVORK5CYII=', 'base64')
const hash = '1234567890abcdefabcd'
const icon = `123456/icon-${hash}`
const shot = `123456/cn/iphone/01-${hash}`
const neverFetch = async () => assert.fail('unexpected network request')

async function verify(tmp) {
  const root = path.join(tmp, 'images')
  const dest = path.join(tmp, 'dest')
  const file = path.join(root, `${icon}.png`)
  assert.ok(isAppImageUrl(url))
  assert.ok(isAppImageUrl('https://mzstatic.com:443/a'))
  for (const value of ['file:///a', 'http://mzstatic.com', 'https://notmzstatic.com', 'https://mzstatic.com.bad',
    'https://user@mzstatic.com', 'https://:secret@mzstatic.com', 'https://mzstatic.com:444', 'https://mzstatic.com@host']) {
    assert.equal(isAppImageUrl(value), false)
    await assert.rejects(ensureAppImage(root, icon, value, neverFetch), /URL/)
  }
  for (const bad of [`../${icon}`, `/${icon}`, `${icon}.png`, `12345/../../${icon}`, `12345\\icon-${hash}`,
    `12345/us/ipad/00-${hash}`, `12345/CN/iphone/01-${hash}`, `12345/us/mac/01-${hash}`]) {
    await assert.rejects(ensureAppImage(root, bad, url, neverFetch), /path/)
    await assert.rejects(deleteAppImage(root, bad), /path/)
  }

  assert.equal(await hasAppImage(root, icon), false)
  assert.equal(await readAppImage(root, icon), null)
  assert.equal(await copyAppImage(root, dest, icon), false)
  await deleteAppImage(root, icon)
  const fetch = async (input, init) => {
    assert.equal(input, url)
    assert.equal(init.redirect, 'error')
    assert.ok(init.signal instanceof AbortSignal)
    return new Response(png, { headers: { 'content-type': 'image/jpeg' } })
  }
  await Promise.all([ensureAppImage(root, icon, url, fetch), ensureAppImage(root, icon, url, fetch)])
  assert.deepEqual(await fs.readdir(path.dirname(file)), [path.basename(file)])
  assert.equal(await hasAppImage(root, icon), true)
  await fs.chmod(path.dirname(file), 0o555)
  try {
    const hit = await ensureAppImage(root, icon, url, neverFetch)
    assert.equal(hit.mime, 'image/png')
    assert.deepEqual(Buffer.from(hit.bytes), png)
  } finally { await fs.chmod(path.dirname(file), 0o755) }
  for (const [stem, ext, bytes] of [
    [shot, 'jpg', Buffer.from('ffd8ffe000104a46494600ffd9', 'hex')],
    [`123456/us/ipad/100-${hash}`, 'webp', Buffer.from('RIFF0000WEBPVP8 ')],
    [`123456/us/iphone/9999-${hash}`, 'avif', Buffer.from('0000ftypavif')],
  ]) {
    const image = await ensureAppImage(root, stem, url, async () => new Response(bytes))
    assert.equal(image.mime, ext === 'jpg' ? 'image/jpeg' : `image/${ext}`)
    assert.deepEqual(await fs.readFile(path.join(root, `${stem}.${ext}`)), bytes)
    assert.ok(await hasAppImage(root, stem))
  }

  assert.ok(await copyAppImage(root, dest, icon))
  assert.ok(await copyAppImage(root, dest, icon))
  const conflict = path.join(dest, `${icon}.png`)
  await fs.writeFile(conflict, 'user file')
  assert.equal(await copyAppImage(root, dest, icon), false)
  await assert.rejects(ensureAppImage(dest, icon, url, fetch), /already in use/)
  await deleteAppImage(dest, icon)
  assert.equal(await fs.readFile(conflict, 'utf8'), 'user file')
  assert.deepEqual(await fs.readdir(path.dirname(conflict)), [path.basename(conflict)])
  await deleteAppImage(root, icon)
  await deleteAppImage(root, icon)
  assert.equal(await hasAppImage(root, icon), false)
  assert.ok(await hasAppImage(root, shot))

  const rejectResponse = (response, reason) => assert.rejects(ensureAppImage(root, icon, url, async () => response), reason)
  await rejectResponse(Response.redirect('https://example.com/'), /response/)
  await rejectResponse(new Response('<svg/>', { headers: { 'content-type': 'image/png' } }), /format/)
  await rejectResponse(new Response(png, { headers: { 'content-length': '99999999' } }), /too large/)
  let cancelled = false
  const chunk = new Uint8Array(1024 * 1024)
  await rejectResponse(new Response(new ReadableStream({
    pull(controller) { controller.enqueue(chunk) },
    cancel() { cancelled = true },
  })), /too large/)
  assert.ok(cancelled)
  assert.equal(await hasAppImage(root, icon), false)

  // 文件、子目录及根目录链接都不能被读取、覆盖、复制或删除。
  const other = path.join(tmp, 'other')
  await ensureAppImage(other, icon, url, fetch)
  const alias = path.join(tmp, 'alias')
  const nested = path.join(tmp, 'nested')
  await fs.mkdir(nested)
  await fs.symlink(other, alias, 'junction')
  await assert.rejects(ensureAppImage(nested, shot, url, async () => {
    await fs.symlink(path.join(other, '123456'), path.join(nested, '123456'), 'junction')
    return new Response(png)
  }), /Unsafe/)
  assert.deepEqual(await fs.readdir(path.join(other, '123456')), [path.basename(file)])
  await ensureAppImage(path.join(alias, 'subdir'), icon, url, fetch)
  assert.ok(await hasAppImage(path.join(other, 'subdir'), icon))
  await fs.symlink(path.join(other, `${icon}.png`), file)
  for (const unsafe of [root, alias, nested]) {
    await assert.rejects(readAppImage(unsafe, icon), /Unsafe/)
    await assert.rejects(hasAppImage(unsafe, icon), /Unsafe/)
    await assert.rejects(ensureAppImage(unsafe, icon, url, neverFetch), /Unsafe/)
    await assert.rejects(copyAppImage(other, unsafe, icon), /Unsafe/)
    await assert.rejects(copyAppImage(unsafe, dest, icon), /Unsafe/)
    await assert.rejects(deleteAppImage(unsafe, icon), /Unsafe/)
  }
  assert.ok((await fs.lstat(file)).isSymbolicLink())
  assert.deepEqual(await fs.readFile(path.join(other, `${icon}.png`)), png)
}

async function main() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'fishbone-app-images-'))
  try { await verify(tmp) } finally { await fs.rm(tmp, { recursive: true, force: true }) }
  console.log('Saved App image files: OK')
}

main().catch(error => { console.error(error); process.exitCode = 1 })
