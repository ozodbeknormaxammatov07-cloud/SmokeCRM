import { readFileSync } from 'node:fs'
import { prepareZXingModule, writeBarcode } from 'zxing-wasm/writer'
import assert from 'node:assert/strict'

prepareZXingModule({ overrides: {
  wasmBinary: readFileSync(new URL(import.meta.resolve('zxing-wasm/writer/zxing_writer.wasm'))),
} })

async function camera(page, format, code) {
  const { image, error } = await writeBarcode(code, { format, scale: 4 })
  assert.ok(image, error)
  const png = Buffer.from(await image.arrayBuffer()).toString('base64')
  await page.evaluate(async png => {
    const label = new Image()
    label.src = 'data:image/png;base64,' + png
    await label.decode()
    const canvas = document.createElement('canvas')
    canvas.width = 800
    canvas.height = 480
    const ctx = canvas.getContext('2d')
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = canvas.captureStream(10)
      window.testTrack = stream.getVideoTracks()[0]
      const paint = () => {
        if (!stream.active) return
        ctx.fillStyle = 'white'
        ctx.fillRect(0, 0, 800, 480)
        ctx.drawImage(label, (800-label.width)/2, (480-label.height)/2)
        requestAnimationFrame(paint)
      }
      paint()
      return stream
    }
  }, png)
}

export async function checkCamera(page, nav) {
  const open = page.getByRole('button', {name:'Kamerada skanerlash'})
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Denied','NotAllowedError') }
  })
  await open.click()
  await page.getByText(/kameraga ruxsat/).waitFor()
  await camera(page, 'EAN13', '4006381333931')
  await page.getByRole('button', {name:'Qayta urinish'}).click()
  await page.getByText('Yangi shtrix-kod').waitFor()
  await page.locator('span.font-mono.font-semibold').filter({hasText:'4006381333931'}).waitFor()
  assert.equal(await page.evaluate(() => window.testTrack.readyState), 'ended')
  await page.getByPlaceholder('Mahsulot nomi yoki brend…').fill('Winston Blue')
  await page.keyboard.press('Enter')
  const cancel = page.getByRole('button', {name:'Bekor',exact:true})
  await cancel.click()
  await nav('Kirim')
  await camera(page, 'DataMatrix', '010400638133393121ABC123')
  await open.click()
  await cancel.waitFor()
  assert.equal(await page.evaluate(() => window.testTrack.readyState), 'ended')
  await cancel.click()
  await nav('Sotuv')
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const stream = document.createElement('canvas').captureStream()
      window.testTrack = stream.getVideoTracks()[0]
      return stream
    }
  })
  await open.click()
  await page.waitForFunction(() => window.testTrack.readyState === 'live')
  await page.getByRole('button', { name: 'Yopish' }).click()
  await page.waitForFunction(() => window.testTrack.readyState === 'ended')
  console.log('PASS camera denial, retry, EAN-13 linking, DataMatrix lookup and track cleanup')
}
