import sheet0Url from './art/production/illustrated/greeting-0.webp'
import sheet1Url from './art/production/illustrated/greeting-1.webp'
import manifestJson from './art/production/illustrated/greeting.json?raw'
import { greetingFrameCount, motionTime } from './motion'
import { WIDTH, HEIGHT, type Matrix } from './rig'

interface GreetingManifest {
  fps: number
  frames: number
  durationMs: number
  columns: number
  framesPerSheet: number
  cellWidth: number
  cellHeight: number
  eyeMatrices: number[][]
}

// A half-resolution atlas matches the hit raster, while the eyes use logical
// 420 × 720 coordinates. Only the active frame is ever copied to the canvas.
export async function loadGreeting(canvas: HTMLCanvasElement) {
  const data: GreetingManifest = JSON.parse(manifestJson)
  if (data.frames !== greetingFrameCount || data.durationMs !== motionTime.wave || data.fps * data.durationMs !== 1000 * data.frames ||
      data.cellWidth !== WIDTH / 2 || data.cellHeight !== HEIGHT / 2 || !Number.isInteger(data.columns) || data.columns < 1 ||
      data.framesPerSheet !== greetingFrameCount / 2 || data.eyeMatrices.length !== data.frames ||
      !data.eyeMatrices.every(row => row.length === 6 && row.every(Number.isFinite))) {
    throw new Error('挥手帧的注册信息无效')
  }
  const { cellWidth, cellHeight, columns, framesPerSheet } = data
  const sheets = await Promise.all([sheet0Url, sheet1Url].map(async url => {
    const sheet = new Image()
    sheet.src = url
    await sheet.decode()
    if (sheet.naturalWidth !== cellWidth * columns || sheet.naturalHeight !== cellHeight * Math.ceil(framesPerSheet / columns)) {
      throw new Error('挥手图集尺寸不符')
    }
    return sheet
  }))
  canvas.width = cellWidth
  canvas.height = cellHeight
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('无法绘制挥手动画')
  const masks = new Map<number, Uint8Array>()
  const eyeMatrices: Matrix[] = data.eyeMatrices.map(([a,b,c,d,tx,ty]) => ({ a,b,c,d,tx,ty }))
  let last = -1
  return {
    eyeMatrices,
    draw(index: number) {
      if (index !== last) {
        const local = index % framesPerSheet
        context.clearRect(0, 0, cellWidth, cellHeight)
        context.drawImage(sheets[Math.floor(index / framesPerSheet)], (local % columns) * cellWidth,
          Math.floor(local / columns) * cellHeight, cellWidth, cellHeight, 0, 0, cellWidth, cellHeight)
        last = index
      }
      let mask = masks.get(index)
      if (!mask) {
        const pixels = context.getImageData(0, 0, cellWidth, cellHeight).data
        mask = new Uint8Array(cellWidth * cellHeight)
        for (let i = 0; i < mask.length; i++) mask[i] = pixels[4*i + 3]
        masks.set(index, mask)
      }
      return mask
    },
  }
}
