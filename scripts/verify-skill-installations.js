/*
 * 已安装技能副本的探测与更新：node scripts/verify-skill-installations.js（需先 build）
 * 覆盖四类副本：装过且最新、装过但落后、装后被手改、没有侧车；再验证覆盖后能自证为最新。
 */
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { listBundledSkills } = require('../dist/main/mcp/mcp-skills.js')
const { skillInstallRoots, inspectSkillInstallations, applySkillUpdate } = require('../dist/main/skills/skill-installations.js')

const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex')

async function main() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fishbone-skill-installs-'))
  const bundled = await listBundledSkills(path.resolve(__dirname, '../skills'))
  const target = bundled.find((skill) => skill.name === 'fishbone-skills')
  assert.ok(target, '仓库里应该有 fishbone-skills')
  const latest = fs.readFileSync(target.file, 'utf8')
  // 「旧版」内容：版本号降一级并加一行，保证 sha 与内置不同
  const older = latest.replace(/^version: \d+$/m, `version: ${target.version - 1}`).replace(/\n## 0\.1/, '\n旧内容占位\n\n## 0.1')
  assert.notEqual(sha(older), target.sha256, '旧内容必须与内置不同')

  const writeSkill = (relative, text, sidecar) => {
    const dir = path.join(home, relative)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(path.join(dir, 'SKILL.md'), text, 'utf8')
    if (sidecar) fs.writeFileSync(path.join(dir, '.fishbone-skill.json'), JSON.stringify(sidecar), 'utf8')
    return dir
  }

  // 1) 装过且最新：内容与侧车都对得上
  writeSkill('.codex/skills/fishbone-skills', latest, {
    skill: 'fishbone-skills', version: target.version, sha256: target.sha256,
    installedAt: '2026-12-06T00:00:00.000Z', appVersion: '0.7.0',
  })
  // 2) 装过但落后：侧车记录旧内容 → 允许一键更新
  writeSkill('.agents/skills/fishbone-skills', older, {
    skill: 'fishbone-skills', version: target.version - 1, sha256: sha(older),
    installedAt: '2026-12-01T00:00:00.000Z', appVersion: '0.6.0',
  })
  // 3) 装后被手改：内容与内置不同，侧车还记着内置的 sha
  writeSkill('.cursor/skills/fishbone-skills', older, {
    skill: 'fishbone-skills', version: target.version, sha256: target.sha256,
    installedAt: '2026-12-02T00:00:00.000Z', appVersion: '0.7.0',
  })
  // 4) 没有侧车：来源未知
  writeSkill('.claude/skills/fishbone-skills', older, null)
  // 5) 内置没有的同名技能只展示
  writeSkill('.agents/skills/demo-skill', '---\nname: demo-skill\nversion: 1\ndescription: 演示\n---\n', null)
  // 6) 只有目录没有 SKILL.md 的忽略
  fs.mkdirSync(path.join(home, '.agents/skills/empty-dir'), { recursive: true })

  const roots = skillInstallRoots(home)
  assert.deepEqual(roots.map((root) => root.id), ['claude-code', 'codex', 'agents', 'cursor'], '默认扫描四个客户端目录')

  const items = inspectSkillInstallations({ roots, bundled })
  const find = (rootId, name) => items.find((item) => item.rootId === rootId && item.name === name)
  const cases = [
    ['codex', 'fishbone-skills', 'managed', 'current', false],
    ['agents', 'fishbone-skills', 'managed', 'outdated', true],
    ['cursor', 'fishbone-skills', 'modified', 'outdated', false],
    ['claude-code', 'fishbone-skills', 'foreign', 'outdated', false],
  ]
  for (const [rootId, name, ownership, state, updatable] of cases) {
    const item = find(rootId, name)
    assert.ok(item, `应扫到 ${rootId}/${name}`)
    assert.equal(item.ownership, ownership, `${rootId}/${name} 归属`)
    assert.equal(item.state, state, `${rootId}/${name} 状态`)
    assert.equal(item.updatable, updatable, `${rootId}/${name} 是否可一键更新`)
  }
  assert.equal(items.filter((item) => item.name === 'empty-dir').length, 0, '没有 SKILL.md 的目录不算副本')
  // 用户自己的技能（无内置版本、无侧车）默认不列出来，否则设置页会被上百个无关技能刷屏
  assert.equal(find('agents', 'demo-skill'), undefined, '无关技能默认不展示')
  const all = inspectSkillInstallations({ roots, bundled, includeUnrelated: true })
  const demo = all.find((item) => item.name === 'demo-skill')
  assert.equal(demo.bundledVersion, null)
  assert.equal(demo.state, 'no-bundled')

  // 覆盖落后的那一份：写完必须自证为最新，且侧车指向内置 sha
  const stale = find('agents', 'fishbone-skills')
  const updated = applySkillUpdate({ target: stale, bundled: target, appVersion: '0.7.0', now: '2026-12-06T01:00:00.000Z' })
  assert.equal(updated.ok, true, updated.error)
  assert.equal(fs.readFileSync(path.join(stale.dir, 'SKILL.md'), 'utf8'), latest, '覆盖后内容与内置一致')
  const sidecar = JSON.parse(fs.readFileSync(path.join(stale.dir, '.fishbone-skill.json'), 'utf8'))
  assert.equal(sidecar.version, target.version)
  assert.equal(sidecar.sha256, target.sha256)
  assert.equal(sidecar.installedAt, '2026-12-06T01:00:00.000Z')
  assert.equal(sidecar.appVersion, '0.7.0')
  const after = inspectSkillInstallations({ roots, bundled }).find((item) => item.rootId === 'agents' && item.name === 'fishbone-skills')
  assert.equal(after.ownership, 'managed', '覆盖后归属回到 managed')
  assert.equal(after.state, 'current', '覆盖后不再落后')
  assert.equal(after.updatable, false, '一致之后不再提示更新')

  fs.rmSync(home, { recursive: true, force: true })
  console.log('skill installations verified: 4 类归属 + 覆盖后自证最新')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
