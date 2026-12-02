'use strict'

const assert = require('assert')
const { parseReleaseAtom } = require('../dist/shared/release-notes.js')

const atom = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <id>tag:github.com,2008:Repository/1/v0.1.6</id>
    <updated>2026-12-01T13:52:40Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/taokoplay/FishBone/releases/tag/v0.1.6"/>
    <title>FishBone v0.1.6</title>
    <content type="html">&lt;p&gt;本版新增：&lt;/p&gt;&lt;ul&gt;&lt;li&gt;标题导航&lt;/li&gt;&lt;li&gt;&lt;code&gt;latest-mac.yml&lt;/code&gt; 回退&lt;/li&gt;&lt;/ul&gt;</content>
  </entry>
  <entry>
    <id>tag:github.com,2008:Repository/1/v0.1.5</id>
    <updated>2026-12-01T12:17:06Z</updated>
    <link rel="alternate" type="text/html" href="https://github.com/taokoplay/FishBone/releases/tag/v0.1.5"/>
    <title>FishBone v0.1.5</title>
    <content type="html">&lt;p&gt;修复更新 403&lt;/p&gt;</content>
  </entry>
</feed>`

const entries = parseReleaseAtom(atom)
assert.equal(entries.length, 2)
assert.equal(entries[0].version, '0.1.6')
assert.equal(entries[0].title, 'FishBone v0.1.6')
assert.equal(entries[0].url, 'https://github.com/taokoplay/FishBone/releases/tag/v0.1.6')
assert.equal(entries[0].publishedAt, '2026-12-01T13:52:40Z')
assert.match(entries[0].notes, /标题导航/)
assert.match(entries[0].notes, /• latest-mac\.yml 回退/)
assert.doesNotMatch(entries[0].notes, /<[^>]+>/)
assert.equal(entries[1].version, '0.1.5')
assert.equal(parseReleaseAtom(atom, 1).length, 1, 'limit is honored')
console.log('Release notes verified: Atom parsed, version/link/date extracted, HTML converted to plain list notes.')
