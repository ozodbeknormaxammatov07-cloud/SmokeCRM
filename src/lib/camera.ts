import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url'

prepareZXingModule({ overrides: { locateFile: () => wasmUrl } })

export async function decode(frame: ImageData) {
  const results = await readBarcodes(frame, {
    formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'ITF', 'DataMatrix'],
    maxNumberOfSymbols: 2,
    textMode: 'Plain',
  })
  // Never pick an arbitrary product when two labels are visible.
  return results.length === 1 ? results[0].text : undefined
}
