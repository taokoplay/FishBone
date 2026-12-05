import timing from './art/production/ambient/timing.json?raw'
import { WIDTH, HEIGHT } from './rig'

import { pickupFrameTimes, rubFrameMs } from '../../shared/pet-ambient'
import settle from './art/production/ambient/pickup.webp'
export type AmbientArt = 'gentle' | 'affection' | 'twig' | 'settle'
const keys: AmbientArt[] = ['gentle', 'affection', 'twig', 'settle']
import gentle from './art/production/ambient/gentle.webp'
import affection from './art/production/ambient/affection.webp'
import twig from './art/production/ambient/ground-rub.webp'
const resources = { gentle, affection, twig, settle }
const durations: Record<AmbientArt, number[]> = { ...JSON.parse(timing), settle: pickupFrameTimes, twig: Array(6).fill(rubFrameMs) }
const layouts = {
  gentle: { columns: 6, rows: 4, width: 224, height: 336 },
  affection: { columns: 6, rows: 4, width: 224, height: 336 },
  settle: { columns: 7, rows: 1, width: 350, height: 420 },
  twig: { columns: 6, rows: 1, width: 350, height: 420 },
}
export async function loadAmbient(root: HTMLElement) {
  const sheets = {} as Record<AmbientArt, HTMLImageElement>
  await Promise.all(keys.map(async key => {
    const url = resources[key]
    if (!url) return
    const sheet = new Image()
    sheet.src = url
    await sheet.decode()
    const { columns, rows, width, height } = layouts[key]
    if (sheet.width !== columns * width || sheet.height !== rows * height || durations[key]?.length !== columns * rows || durations[key].some(ms => !Number.isFinite(ms) || ms <= 0)) throw new Error(`Invalid ambient atlas: ${key}`)
    sheets[key] = sheet
  }))
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH / 2; canvas.height = HEIGHT / 2
  canvas.hidden = true; canvas.dataset.layer = 'ambient'; canvas.setAttribute('aria-hidden', 'true')
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  root.append(canvas)
  const masks = new Map<string,Uint8Array>()
  let last = ''
  return {
    supports(key: AmbientArt) { return Boolean(sheets[key]) },
    duration(key: AmbientArt) { return durations[key].reduce((a,b)=>a+b,0) },
    draw(key: AmbientArt, elapsed: number) {
      const times = durations[key], total = times.reduce((a,b)=>a+b,0)
      let remaining = key === 'settle' ? Math.min(Math.max(0, elapsed), total - 1) : Math.max(0, elapsed) % total, index = 0
      while (index < times.length - 1 && remaining >= times[index]) remaining -= times[index++]
      const id = `${key}:${index}`
      if (last !== id) {
        last = id
        ctx.clearRect(0,0,canvas.width,canvas.height)
        const layout = layouts[key]
        const unit = canvas.width / 224
        const pickup = key === 'settle' || key === 'twig'
        // Both pickup sheets use the same 350x420 camera. Map the sole at y=390
        // to the standing rig's floor (y=329); retain the wide tail and twig.
        const scale = unit * (pickup ? 0.83 : 1)
        const left = pickup ? -48 * unit : 0
        const top = canvas.height - (pickup ? 7 * unit + 390 * scale : 336 * unit)
        ctx.drawImage(sheets[key], (index % layout.columns) * layout.width,
          Math.floor(index / layout.columns) * layout.height, layout.width, layout.height,
          left, top, layout.width * scale, layout.height * scale)
        canvas.dataset.frame = String(index)
        if (!masks.has(id)) {
          const rgba = ctx.getImageData(0,0,canvas.width,canvas.height).data
          const mask = new Uint8Array(rgba.length/4)
          for (let i=0;i<mask.length;i++) mask[i]=rgba[i*4+3]
          masks.set(id,mask)
        }
      }
      canvas.hidden = false
      return { mask: masks.get(id)!, next: key === 'settle' && index === times.length - 1 ? times[index] : times[index]-remaining }
    },
    hide() { canvas.hidden = true },
    dispose() { canvas.remove(); masks.clear() },
  }
}
