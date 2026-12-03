import atlasUrl from './art/production/version-celebration/atlas.webp'
import timingJson from './art/production/version-celebration/timing.json?raw'
import { WIDTH, HEIGHT } from './rig'

export type VersionCreated = { id: string; version: string }
const timing = JSON.parse(timingJson) as {
  size: [number, number]; cols: number; rows: number; count: number; durationMs: number[]
}
const [cellWidth, cellHeight] = timing.size
const last = timing.count - 1
const fadeMs = 180
const readMs = 1900
const ends = timing.durationMs.reduce<number[]>((times, duration, index) => {
  times.push((times[index - 1] ?? 0) + duration)
  return times
}, [])
const finalStartsAt = ends[last - 1]
export const versionDurationMs = Math.max(ends[last], finalStartsAt + fadeMs + readMs)

// The source drawing's final (standing) sign spans x=78..153, y=242..283.
// The lower blank strip clears the hands at the edges and the fish in the upper right.
const sign = { x: 116, y: 269, width: 56, height: 16 }
export async function loadVersionCelebration(root: HTMLElement) {
  const atlas = new Image()
  atlas.src = atlasUrl
  await atlas.decode()
  if (atlas.naturalWidth !== cellWidth * timing.cols || atlas.naturalHeight !== cellHeight * timing.rows ||
      timing.count !== 26 || timing.durationMs.length !== timing.count || timing.durationMs.some(ms => !Number.isFinite(ms) || ms <= 0)) {
    throw new Error('版本庆祝图集与时序不符')
  }
  const canvas = document.createElement('canvas')
  canvas.dataset.layer = 'versionCelebration'
  canvas.width = cellWidth
  canvas.height = cellHeight
  canvas.setAttribute('aria-hidden', 'true')
  // Use a uniform scale, then center the sprite horizontally in the registered character frame.
  const normalizedWidth = WIDTH / HEIGHT * cellHeight
  const spriteScale = normalizedWidth / cellWidth
  const drawnHeight = cellHeight * spriteScale
  const top = cellHeight - drawnHeight
  const ctx = canvas.getContext('2d')
  const hitCanvas = document.createElement('canvas')
  hitCanvas.width = WIDTH / 2
  hitCanvas.height = HEIGHT / 2
  const hitCtx = hitCanvas.getContext('2d', { willReadFrequently: true })
  if (!ctx || !hitCtx) throw new Error('无法绘制版本庆祝')
  const maskCache = new Map<number, Uint8Array>()
  const label = document.createElement('span')
  label.className = 'version-sign-label'
  label.setAttribute('aria-hidden', 'true')
  label.style.left = `${100 * sign.x / cellWidth}%`
  label.style.top = `${100 * (top + sign.y * spriteScale) / cellHeight}%`
  label.style.width = `${100 * sign.width / cellWidth}%`
  label.style.height = `${100 * sign.height * spriteScale / cellHeight}%`
  const ink = document.createElement('span')
  label.append(ink)
  canvas.hidden = label.hidden = true
  root.append(canvas, label)
  let lastDrawn = -1
  let display = ''
  return {
    draw(elapsed: number, version: string, reduced: boolean) {
      const index = reduced || elapsed >= finalStartsAt ? last : ends.findIndex(end => end > elapsed)
      if (lastDrawn !== index) {
        const sx = (index % timing.cols) * cellWidth, sy = Math.floor(index / timing.cols) * cellHeight
        ctx.clearRect(0, 0, cellWidth, cellHeight)
        ctx.drawImage(atlas, sx, sy, cellWidth, cellHeight, 0, top, cellWidth, drawnHeight)
        lastDrawn = index
      }
      let mask = maskCache.get(index)
      if (!mask) {
        hitCtx.clearRect(0, 0, hitCanvas.width, hitCanvas.height)
        hitCtx.drawImage(canvas, 0, 0, hitCanvas.width, hitCanvas.height)
        const rgba = hitCtx.getImageData(0, 0, hitCanvas.width, hitCanvas.height).data
        mask = new Uint8Array(hitCanvas.width * hitCanvas.height)
        for (let i = 0; i < mask.length; i++) mask[i] = rgba[i * 4 + 3]
        maskCache.set(index, mask)
      }
      canvas.hidden = false
      if (index === last && display !== version) {
        display = version
        ink.textContent = version
        label.hidden = false
        const bounds = label.getBoundingClientRect()
        const scale = Math.min(bounds.width / ink.offsetWidth, bounds.height / ink.offsetHeight)
        ink.style.transform = `translate(-50%, -50%) scale(${scale})`
        label.title = version
      }
      const opacity = index === last ? reduced ? 1 : Math.min(1, (elapsed - finalStartsAt) / fadeMs) : 0
      label.hidden = index !== last
      label.style.opacity = String(opacity)
      document.body.dataset.versionFrame = String(index + 1)
      const remaining = reduced ? readMs - elapsed : versionDurationMs - elapsed
      const untilNext = index === last ? opacity < 1 ? 16 : remaining : ends[index] - elapsed
      return { mask, untilNext: Math.max(1, untilNext) }
    },
    hide() {
      canvas.hidden = label.hidden = true
      label.style.opacity = '0'
      ink.textContent = display = ''
      delete document.body.dataset.versionFrame
    },
    dispose() { canvas.remove(); label.remove(); maskCache.clear() },
  }
}

export const reducedVersionDurationMs = readMs
