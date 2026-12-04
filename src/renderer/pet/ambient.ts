import timing from './art/production/ambient/timing.json?raw'
import { WIDTH, HEIGHT } from './rig'

import { settleFrameMs } from '../../shared/pet-ambient'
import settle from './art/production/ambient/settle.webp'
export type AmbientArt = 'gentle' | 'affection' | 'twig' | 'settle'
const keys: AmbientArt[] = ['gentle', 'affection', 'twig', 'settle']
import gentle from './art/production/ambient/gentle.webp'
import affection from './art/production/ambient/affection.webp'
import twig from './art/production/ambient/twig.webp'
const resources = { gentle, affection, twig, settle }
const durations: Record<AmbientArt, number[]> = { ...JSON.parse(timing), settle: Array(24).fill(settleFrameMs) }
export async function loadAmbient(root: HTMLElement) {
  const sheets = {} as Record<AmbientArt, HTMLImageElement>
  await Promise.all(keys.map(async key => {
    const url = resources[key]
    if (!url) return
    const sheet = new Image()
    sheet.src = url
    await sheet.decode()
    if (sheet.width !== 1344 || sheet.height !== 1344 || durations[key]?.length !== 24 || durations[key].some(ms => !Number.isFinite(ms) || ms <= 0)) throw new Error(`Invalid ambient atlas: ${key}`)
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
        const height = canvas.width * 336 / 224
        ctx.drawImage(sheets[key], index%6*224, Math.floor(index/6)*336, 224,336, 0,canvas.height-height,canvas.width,height)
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
