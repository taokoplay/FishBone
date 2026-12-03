import pagesUrl from './art/production/knowledge-writing/pages.webp'
import durationsJson from './art/production/knowledge-writing/pages.json?raw'
import { WIDTH, HEIGHT } from './rig'

export async function loadWritingPose(root: HTMLElement) {
  const sheet = new Image()
  sheet.src = pagesUrl
  await sheet.decode()
  const sprite = document.createElement('canvas')
  sprite.className = 'knowledge-writing'
  sprite.hidden = true
  sprite.width = WIDTH / 2
  sprite.height = HEIGHT / 2
  sprite.setAttribute('aria-hidden', 'true')
  const ctx = sprite.getContext('2d', { willReadFrequently: true })!
  const cellWidth = sheet.naturalWidth / 6, cellHeight = sheet.naturalHeight / 4
  const height = sprite.width * cellHeight / cellWidth
  const durations: number[] = JSON.parse(durationsJson)
  const masks = new Map<number, Uint8Array>()
  let currentMask = new Uint8Array(sprite.width * sprite.height)
  function draw(frame: number) {
    ctx.clearRect(0, 0, sprite.width, sprite.height)
    ctx.drawImage(sheet, frame % 6 * cellWidth, Math.floor(frame / 6) * cellHeight,
      cellWidth, cellHeight, 0, sprite.height - height, sprite.width, height)
    let mask = masks.get(frame)
    if (!mask) {
      const rgba = ctx.getImageData(0, 0, sprite.width, sprite.height).data
      mask = new Uint8Array(currentMask.length)
      for (let i = 0; i < mask.length; i++) mask[i] = rgba[i * 4 + 3]
      masks.set(frame, mask)
    }
    currentMask.set(mask)
    sprite.dataset.frame = String(frame)
    window.dispatchEvent(new Event('pet-activity-layout'))
  }
  draw(0)
  root.append(sprite)
  let timer: number | undefined, staticMode = false
  function step(frame: number) {
    draw(frame)
    if (!staticMode && frame + 1 < durations.length) timer = window.setTimeout(() => step(frame + 1), durations[frame])
  }
  function hide() { clearTimeout(timer); sprite.hidden = true }
  return {
    mask: currentMask,
    show(reduced: boolean) {
      if (!sprite.hidden && reduced === staticMode) return
      clearTimeout(timer); staticMode = reduced; sprite.hidden = false; step(0)
    },
    hide,
    dispose() { hide(); sprite.remove() },
  }
}
