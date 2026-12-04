// Run after the Vite build. Detect old baked 3D layers even if filenames change.
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const root = path.resolve(__dirname, '..')
const art = path.join(root, 'src/renderer/pet/art/production')
const dist = path.join(root, 'dist/renderer/assets')
const baked = fs.readdirSync(art).filter(name => /\.(png|webp)$/.test(name))
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex')
const legacy = new Set(baked.map(name => digest(fs.readFileSync(path.join(art, name)))))
const bundled = new Set()
for (const name of fs.readdirSync(dist)) {
  const bytes = fs.readFileSync(path.join(dist, name))
  const hash = digest(bytes)
  assert.ok(!legacy.has(hash), `Old pet artwork shipped in ${name}`)
  bundled.add(hash)
  if (name.endsWith('.js')) {
    for (const match of bytes.toString('utf8').matchAll(/data:image\/[\w.+-]+;base64,([A-Za-z0-9+/=]+)/g)) {
      const embedded = digest(Buffer.from(match[1], 'base64'))
      assert.ok(!legacy.has(embedded), `Old pet artwork embedded in ${name}`)
      bundled.add(embedded)
    }
  }
}
const illustrated = path.join(art, 'illustrated')
for (const name of fs.readdirSync(illustrated).filter(name => /\.(png|webp)$/.test(name))) {
  assert.ok(bundled.has(digest(fs.readFileSync(path.join(illustrated, name)))), `Missing illustrated asset: ${name}`)
}
console.log(`PASS illustrated pet build, ${baked.length} legacy asset fingerprints excluded`)
