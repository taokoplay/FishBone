'use strict'

const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { EventEmitter } = require('node:events')
const { mkdtemp, readdir, readFile, rm, writeFile } = require('node:fs/promises')
const { createServer } = require('node:http')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { addMacParallelDownload } = require('../dist/main/mac-update-download.js')

const partSize = 8 * 1024 * 1024
const payload = Buffer.alloc(partSize * 4 + 13)
for (let index = 0; index < payload.length; index++) {
  payload[index] = (index + Math.floor(index / partSize) * 19) % 251
}
const hash = createHash('sha512').update(payload).digest('base64')
const url = new URL('https://github.com/taokoplay/FishBone/releases/download/v0.3.0/FishBone-0.3.0-arm64-mac.zip')

async function main() {
  const dir = await mkdtemp(join(tmpdir(), 'fishbone-update-test-'))
  let mode = 'retry'
  let active = 0
  let maxActive = 0
  let observed
  let observations = new Map()
  const server = createServer(async (request, response) => {
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '')?.map(Number) ?? []
    observations.set(start, (observations.get(start) ?? 0) + 1)
    if (mode === 'unsupported') { response.writeHead(200).end(); return }
    active++
    maxActive = Math.max(active, maxActive)
    try {
      if (end !== 0) observed?.()
      await delay(mode === 'cancel' && end !== 0 ? 150 : 30)
      if (response.destroyed) return
      if (mode === 'retry' && start === partSize && observations.get(start) === 1) {
        response.writeHead(503).end()
        return
      }
      response.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${payload.length}`,
        'Content-Length': end - start + 1,
      })
      const data = payload.subarray(start, end + 1)
      if (mode === 'corrupt' && start === partSize) {
        response.end(Buffer.concat([Buffer.from([data[0] ^ 1]), data.subarray(1)]))
      } else {
        response.end(data)
      }
    } finally {
      active--
    }
  })
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    let fallbackCalls = 0
    const executor = {
      async download(_url, destination, options) {
        assert.ok((await readdir(dir)).every(name => !name.startsWith('.update-parts-')), 'remove staging before fallback')
        if (options.cancellationToken.cancelled) throw new Error('cancelled')
        fallbackCalls++
        await writeFile(destination, payload)
        return destination
      },
    }
    addMacParallelDownload(executor, (_url, init) => fetch(`http://127.0.0.1:${server.address().port}`, init),
      sha512 => sha512 === hash ? payload.length : undefined)
    const download = async (name, token = Object.assign(new EventEmitter(), { cancelled: false })) => {
      const progress = []
      const destination = join(dir, `${name}.zip`)
      assert.equal(await executor.download(url, destination, {
        sha512: hash, cancellationToken: token, onProgress: event => progress.push(event),
      }), destination)
      assert.deepEqual(await readFile(destination), payload)
      return progress
    }
    const progress = await download('retry')
    assert.equal(fallbackCalls, 0)
    assert.equal(maxActive, 4)
    assert.equal(observations.get(partSize), 2)
    assert.equal(progress.at(-1).percent, 100)
    assert.equal(progress.at(-1).transferred, payload.length)
    assert.ok(progress.slice(0, -1).every(event => event.percent <= 99))

    mode = 'unsupported'
    observations = new Map()
    await download('unsupported')
    assert.equal(observations.get(0), 1)
    assert.equal(observations.size, 1)
    assert.equal(fallbackCalls, 1)

    mode = 'corrupt'
    await download('corrupt')
    assert.equal(fallbackCalls, 2)

    mode = 'cancel'
    const token = Object.assign(new EventEmitter(), { cancelled: false })
    observed = () => {
      observed = undefined
      token.cancelled = true
      token.emit('cancel')
    }
    await assert.rejects(() => download('cancel', token), /cancelled/)
    assert.equal(token.listenerCount('cancel'), 0)
    assert.equal(fallbackCalls, 2)
    assert.deepEqual((await readdir(dir)).sort(), ['corrupt.zip', 'retry.zip', 'unsupported.zip'])
    console.log('macOS update downloads verified: four concurrent ranges, isolated retry, integrity fallback, cancellation and cleanup.')
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await rm(dir, { recursive: true, force: true })
  }
}

main().catch(error => { console.error(error); process.exitCode = 1 })
