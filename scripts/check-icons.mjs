#!/usr/bin/env node
/**
 * 校验应用图标的落地形态，避免「Dock/任务栏里是方角」「Windows 用了旧配色」这类问题回潮。
 *
 *   node scripts/check-icons.mjs
 *
 * 检查项：
 * - src/renderer/public/branding/app-icon.png       满幅主稿：1024、方角不透明（只给打包脚本用）
 * - src/renderer/public/branding/app-icon-dock.png  运行时图标：1024、四角透明（Dock / 窗口 / 托盘）
 * - build/icon.png                                  macOS/Linux 打包图标：1024、四角透明
 * - build/icon.ico                                  Windows 图标：16/24/32/48/64/128/256，256 帧四角透明
 * - build/icon.icns                                 macOS 图标：16…1024 全覆盖，大帧四角透明
 *
 * 只依赖 node 内置 zlib，三端 runner 都能跑。
 */
import { readFileSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const failures = []

function fail(message) {
  failures.push(message)
}

/** 解 8bit RGB/RGBA、非隔行 PNG，返回尺寸与取 alpha 的函数。 */
function decodePng(buffer) {
  if (buffer.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('不是 PNG')
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 0
  const idat = []
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii')
    const data = buffer.subarray(offset + 8, offset + 8 + length)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      const bitDepth = data[8]
      colorType = data[9]
      if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
        throw new Error(`只支持 8bit RGB/RGBA，实际 ${bitDepth}bit/${colorType}`)
      }
      if (data[12] !== 0) throw new Error('不支持隔行 PNG')
    } else if (type === 'IDAT') {
      idat.push(data)
    } else if (type === 'IEND') {
      break
    }
    offset += 12 + length
  }
  const bpp = colorType === 6 ? 4 : 3
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * bpp
  const pixels = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const out = pixels.subarray(y * stride, (y + 1) * stride)
    for (let x = 0; x < stride; x += 1) {
      const raw0 = row[x]
      const left = x >= bpp ? out[x - bpp] : 0
      const up = y > 0 ? pixels[y * stride - stride + x] : 0
      const upLeft = x >= bpp && y > 0 ? pixels[y * stride - stride + x - bpp] : 0
      let value
      switch (filter) {
        case 0: value = raw0; break
        case 1: value = raw0 + left; break
        case 2: value = raw0 + up; break
        case 3: value = raw0 + ((left + up) >> 1); break
        case 4: {
          const p = left + up - upLeft
          const pa = Math.abs(p - left)
          const pb = Math.abs(p - up)
          const pc = Math.abs(p - upLeft)
          value = raw0 + (pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft)
          break
        }
        default: throw new Error(`未知 PNG 过滤器 ${filter}`)
      }
      out[x] = value & 0xff
    }
  }
  return {
    width,
    height,
    alpha(x, y) { return colorType === 6 ? pixels[(y * width + x) * 4 + 3] : 255 },
  }
}

function readPng(file) {
  return decodePng(readFileSync(path.join(ROOT, file)))
}

function checkSize(name, png) {
  if (png.width !== 1024 || png.height !== 1024) fail(`${name}：期望 1024×1024，实际 ${png.width}×${png.height}`)
}

function checkRounded(name) {
  const png = readPng(name)
  checkSize(name, png)
  if (png.alpha(2, 2) !== 0 || png.alpha(1021, 1021) !== 0) fail(`${name}：四角应当透明，否则 Dock/任务栏里会显示成方角`)
  if (png.alpha(512, 512) === 0) fail(`${name}：画面中心不应透明`)
}

function checkMaster(name) {
  const png = readPng(name)
  checkSize(name, png)
  if (png.alpha(2, 2) !== 255) fail(`${name}：这是打包用满幅主稿，四角应当不透明`)
}

function checkIco(name) {
  const buffer = readFileSync(path.join(ROOT, name))
  if (buffer.readUInt16LE(0) !== 0 || buffer.readUInt16LE(2) !== 1) {
    fail(`${name}：不是 ICO 文件`)
    return
  }
  const count = buffer.readUInt16LE(4)
  const sizes = []
  let frame256 = null
  for (let i = 0; i < count; i += 1) {
    const entry = 6 + i * 16
    const width = buffer[entry] === 0 ? 256 : buffer[entry]
    const bytes = buffer.readUInt32LE(entry + 8)
    const frameOffset = buffer.readUInt32LE(entry + 12)
    sizes.push(width)
    if (width === 256) frame256 = buffer.subarray(frameOffset, frameOffset + bytes)
  }
  for (const expected of [16, 24, 32, 48, 64, 128, 256]) {
    if (!sizes.includes(expected)) fail(`${name}：缺少 ${expected}px 帧（Windows 任务栏与资源管理器会用这些尺寸）`)
  }
  if (!frame256) {
    fail(`${name}：缺少 256px 帧`)
    return
  }
  const png = decodePng(frame256)
  if (png.width !== 256) fail(`${name}：256 帧实际是 ${png.width}px`)
  if (png.alpha(1, 1) !== 0) fail(`${name}：256 帧四角应当透明（Windows 上会显示成白方块）`)
}

function checkIcns(name) {
  const buffer = readFileSync(path.join(ROOT, name))
  if (buffer.subarray(0, 4).toString('ascii') !== 'icns') {
    fail(`${name}：不是 ICNS 文件`)
    return
  }
  // iconutil 用 ic04/ic05 存 16/32 的原始位图，其余尺寸是 PNG
  const typeSizes = {
    ic04: 16, ic05: 32, icp4: 16, icp5: 32, icp6: 64,
    ic07: 128, ic08: 256, ic09: 512, ic10: 1024,
    ic11: 32, ic12: 64, ic13: 256, ic14: 512,
  }
  const found = new Set()
  let biggest = null
  let offset = 8
  while (offset + 8 <= buffer.length) {
    const type = buffer.subarray(offset, offset + 4).toString('ascii')
    const length = buffer.readUInt32BE(offset + 4)
    if (length < 8) break
    const data = buffer.subarray(offset + 8, offset + length)
    const expected = typeSizes[type]
    if (expected) {
      found.add(expected)
      if (data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
        const png = decodePng(data)
        if (png.width !== expected) fail(`${name}：${type} 帧实际是 ${png.width}px，应为 ${expected}px`)
        if (expected >= 512) biggest = png
      }
    }
    offset += length
  }
  for (const size of [16, 32, 64, 128, 256, 512, 1024]) {
    if (!found.has(size)) fail(`${name}：缺少 ${size}px 帧`)
  }
  if (biggest && biggest.alpha(2, 2) !== 0) fail(`${name}：大帧四角应当透明（macOS Dock 会显示成方角）`)
}

checkMaster('src/renderer/public/branding/app-icon.png')
checkRounded('src/renderer/public/branding/app-icon-dock.png')
checkRounded('build/icon.png')
checkIco('build/icon.ico')
checkIcns('build/icon.icns')

if (failures.length) {
  console.error('图标校验失败：')
  for (const message of failures) console.error(` - ${message}`)
  process.exit(1)
}
console.log('图标校验通过：主稿 / 运行时 Dock 图标 / Windows ico / macOS icns 均已就位且形状正确')
