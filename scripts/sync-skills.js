/* 把仓库 skills/ 同步到本机技能目录：仓库是唯一来源，个人技能不受影响
 * 用法：pnpm skills:sync [--check]（--check 只比对不写入，退出码 1 表示有差异）
 */
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const repoSkills = path.resolve(__dirname, '..', 'skills')
const targetRoot = process.env.FISHBONE_SKILLS_DIR || path.join(os.homedir(), '.agents', 'skills')
const checkOnly = process.argv.includes('--check')

function listSkillDirs(root) {
  if (!fs.existsSync(root)) return []
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => fs.existsSync(path.join(root, name, 'SKILL.md')))
}

function sameFile(left, right) {
  return fs.existsSync(right) && fs.readFileSync(left).equals(fs.readFileSync(right))
}

const changed = []
const added = []
for (const name of listSkillDirs(repoSkills)) {
  const source = path.join(repoSkills, name, 'SKILL.md')
  const targetDir = path.join(targetRoot, name)
  const target = path.join(targetDir, 'SKILL.md')
  if (!fs.existsSync(target)) added.push(name)
  else if (!sameFile(source, target)) changed.push(name)
  if (checkOnly || sameFile(source, target)) continue
  fs.mkdirSync(targetDir, { recursive: true })
  fs.copyFileSync(source, target)
}

if (checkOnly && !fs.existsSync(targetRoot)) {
  console.log(`本机没有技能目录（${targetRoot}），跳过一致性检查`)
  process.exitCode = 0
} else if (checkOnly) {
  if (added.length || changed.length) {
    console.error(`技能目录与仓库不一致：新增 ${added.join(', ') || '无'}；有改动 ${changed.join(', ') || '无'}`)
    console.error('执行 pnpm skills:sync 同步后再提交')
    process.exitCode = 1
  } else {
    console.log(`技能已同步：${repoSkills} → ${targetRoot}`)
  }
} else {
  console.log(`同步完成：新增 ${added.length} 个（${added.join(', ') || '无'}），更新 ${changed.length} 个（${changed.join(', ') || '无'}）`)
  console.log(`目标：${targetRoot}`)
}
