'use strict'

// After building: electron scripts/verify-material-native.cjs --bench-drag
// Measures renderer work through DOM/style update, not native cursor FPS or disk I/O.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')

module.exports = async function benchDrag({ root, ui, click, until }) {
  for (let i = 0; i < 10; i++) {
    for (let j = 0; j < 3; j++) fs.mkdirSync(path.join(root, `dir-${i}`, `sub-${j}`), { recursive: true })
  }
  for (let i = 0; i < 120; i++) {
    const fixture = i < 8 ? 'app-icon.png' : 'app-icon-small.png'
    fs.copyFileSync(path.join(__dirname, '../src/renderer/public/branding', fixture), path.join(root, `${i}.png`))
  }
  await ui(`localStorage.setItem('fb.materialSort', JSON.stringify({ key: 'name', dir: 'asc' }))`)
  await click('.fn-collections')
  await until(`document.querySelectorAll('.mat-card img').length === 120 && document.querySelectorAll('.mat-tree .kb-dir-group').length === 40`)

  // Run in the isolated renderer so IPC and the time spent waiting for frames aren't counted.
  async function measure(mode, selector) {
    const targets = [...document.querySelectorAll(selector)].slice(0, 8)
    if (targets.length !== 8) throw new Error(`Expected 8 targets for ${mode}`)
    const start = mode.startsWith('start')
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve))
    if (start) {
      await Promise.all(targets.map(el => {
        const image = el.querySelector('img')
        image.loading = 'eager'
        return image.decode()
      }))
    }
    await nextFrame()
    await nextFrame()
    const transfer = new DataTransfer()
    const mime = 'application/x-fishbone-material'
    transfer.setData(mime, targets[0].dataset.materialId || 'test-asset')
    const send = (node, type, relatedTarget = null) => node.dispatchEvent(new DragEvent(type, {
      bubbles: true, cancelable: true, dataTransfer: transfer, relatedTarget,
    }))
    const samples = []
    const dispatch = []
    let previous = null
    let preview = null
    const nativeImage = transfer.setDragImage.bind(transfer)
    transfer.setDragImage = (node, x, y) => { preview = node; nativeImage(node, x, y) }
    for (let i = 0; i < 96; i++) {
      await nextFrame()
      const target = targets[i % targets.length]
      let elapsed
      if (start) {
        preview = null
        const t = performance.now()
        send(target, 'dragstart')
        const handlerMs = performance.now() - t
        const width = preview?.getBoundingClientRect().width
        elapsed = performance.now() - t
        if (i >= 16) dispatch.push(handlerMs)
        if (!width || !transfer.getData(mime)) throw new Error(`Missing preview or payload in ${mode}`)
        if (preview.querySelectorAll('.mat-drag-tile').length !== (mode === 'startSingle' ? 1 : 2)) throw new Error('Wrong drag preview')
        send(target, 'dragend')
      } else {
        const updated = new Promise(resolve => {
          const observer = new MutationObserver(() => {
            if (!target.classList.contains('drop-target')) return
            observer.disconnect()
            resolve()
          })
          observer.observe(target, { attributes: true, attributeFilter: ['class'] })
        })
        const t = performance.now()
        if (previous) send(previous, 'dragleave', target)
        send(target, 'dragover', previous)
        await updated
        const width = target.getBoundingClientRect().width
        elapsed = performance.now() - t
        if (!width || previous?.classList.contains('drop-target')) throw new Error(`Invalid target in ${mode}`)
        previous = target
      }
      if (i >= 16) samples.push(elapsed)
    }
    if (previous) send(previous, 'dragleave')
    await nextFrame()
    samples.sort((a, b) => a - b)
    const ms = value => Number(value.toFixed(3))
    const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length
    const timing = { n: samples.length, meanMs: ms(mean(samples)), medianMs: ms((samples[39] + samples[40]) / 2), p95Ms: ms(samples[75]) }
    if (start) Object.assign(timing, { dispatchMs: ms(mean(dispatch)), layoutMs: ms(mean(samples) - mean(dispatch)) })
    return timing
  }
  const run = async (key, selector) => {
    const stats = await ui(`(${measure.toString()})(${JSON.stringify(key)}, ${JSON.stringify(selector)})`)
    assert.equal(stats.n, 80)
    console.log(key, JSON.stringify(stats))
  }
  console.log('Material drag: 120 assets, 40 folders, 8 rotating targets, 16 warmup events per scenario')
  await run('startSingle', '.mat-card')
  await ui(`document.querySelectorAll('.mat-card')[0].dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }))`)
  await ui(`document.querySelectorAll('.mat-card')[23].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }))`)
  await until(`document.querySelectorAll('.mat-card.selected').length === 24`)
  await run('startGroup', '.mat-card.selected')
  await run('gridTarget', '.mat-folder-card')
  await run('treeTarget', '.mat-tree .kb-dir-group > .kb-dir')
  await click('.collections-toolbar button[title="视图与筛选偏好"]')
  await click('.mat-pref-row:first-child .mat-pref-seg:nth-child(2)')
  await until(`document.querySelectorAll('.mat-list-row[data-material-id]').length === 120`)
  await run('listTarget', '.mat-list-folder-row')
}
