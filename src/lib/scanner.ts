import { useEffect, useRef } from 'react'
import type { Product } from './types'

/**
 * USB / Bluetooth 2D scanners in "keyboard mode" type the code very fast and finish with Enter.
 * Nothing to install: the app just has to recognise that burst and look the code up.
 */

/**
 * The PRODUCT identity inside whatever was scanned.
 *
 * Packs carry two codes: the line barcode (EAN-13, same on every pack of a product) and the
 * "Asl belgisi" DataMatrix marking code, which is unique PER PACK: `01` + 14-digit GTIN + `21` +
 * serial + crypto tail. Linking the full marking code would make every pack look like a new
 * product, so we take the GTIN out of it — and drop GTIN-14's leading 0 so it equals the
 * EAN-13 printed on the same pack. Either code then finds the same product.
 */
export function cleanCode(raw: string): string {
  const s = raw.replace(/[\s\u0000-\u001f]/g, '')
  // Some scanners emit an AIM symbology identifier before the data.
  const data = s.replace(/^\](?:E[04]|d2|C1|Q3)/, '')
  const m = /^(?:01|\(01\))(\d{14})/.exec(data)
  if (m) return m[1].startsWith('0') ? m[1].slice(1) : m[1]
  return data
}

/** A typed name ("Winston") is not a barcode; a run of 6+ digits/letters without spaces is. */
export function looksLikeBarcode(raw: string): boolean {
  const s = cleanCode(raw)
  return /^[0-9A-Za-z\-]{6,}$/.test(s) && /\d{4,}/.test(s)
}

// Only standard GTIN widths can be alternate representations of the same number.
// Never strip a nonzero packaging indicator, or match an arbitrary suffix.
function gtin(code: string): string | undefined {
  return /^(?:\d{8}|\d{12,14})$/.test(code) ? code.padStart(14, '0') : undefined
}

export function sameBarcode(a: string, b: string): boolean {
  const x = cleanCode(a), y = cleanCode(b)
  return !!x && (x === y || (!!gtin(x) && gtin(x) === gtin(y)))
}

export function packsPerScan(p: Product, raw: string): number {
  const code = cleanCode(raw)
  if (!p.block_barcode || cleanCode(p.barcode ?? '') === code) return 1
  return sameBarcode(p.block_barcode, code) ? p.packs_per_block ?? 1 : 1
}

export function findByBarcode(products: Product[], raw: string): Product | undefined {
  const code = cleanCode(raw)
  if (!code) return undefined
  const exact = products.find(p => p.active && !p.deleted_at &&
    (cleanCode(p.barcode ?? '') === code || cleanCode(p.block_barcode ?? '') === code))
  if (exact || !gtin(code)) return exact

  // An ambiguous padded scan must never silently select a product or package size.
  let match: Product | undefined
  for (const p of products) {
    if (!p.active || p.deleted_at) continue
    for (const saved of [p.barcode, p.block_barcode]) {
      if (!saved || !sameBarcode(saved, code)) continue
      if (match) return undefined
      match = p
    }
  }
  return match
}

/** Another product that already owns this barcode (for the duplicate check when saving). */
export function barcodeOwner(products: Product[], raw: string, exceptId?: string): Product | undefined {
  const code = cleanCode(raw)
  if (!code) return undefined
  return products.find(p => p.id !== exceptId && !p.deleted_at &&
    (sameBarcode(p.barcode ?? '', code) || sameBarcode(p.block_barcode ?? '', code)))
}

let audio: AudioContext | null = null
/** Short beep so the cashier hears a scan landed (high) or failed (low) without looking. */
export function beep(ok: boolean) {
  try {
    audio ??= new AudioContext()
    const o = audio.createOscillator()
    const g = audio.createGain()
    o.frequency.value = ok ? 1800 : 300
    g.gain.value = 0.08
    o.connect(g).connect(audio.destination)
    o.start()
    o.stop(audio.currentTime + (ok ? 0.08 : 0.25))
  } catch { /* no audio available — silent is fine */ }
}

const isEditable =(el: Element | null) =>
  !!el && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement || (el as HTMLElement).isContentEditable)

/**
 * Catches a scan when no text box has focus (the cashier just clicked a button or the page),
 * so the scan is never lost. Human typing is too slow to trigger it: a scanner sends each
 * character within a few milliseconds of the last.
 */
export function useGlobalScanner(
  onScan: (code: string) => void,
  enabled = true,
  /** Called with the code as it is being typed, so the screen can show the scan arriving. */
  onTyping?: (partial: string) => void,
) {
  const cb = useRef(onScan)
  cb.current = onScan
  const typing = useRef(onTyping)
  typing.current = onTyping

  useEffect(() => {
    if (!enabled) return
    let buf = ''
    let last = 0
    // Max pause between characters of one scan. Generous on purpose: many 2D scanners type at
    // 50–150ms per character, and a strict limit silently dropped their scans. Nothing is lost
    // to it either way — this only runs when no text box has focus, where typing goes nowhere.
    const MAX_GAP = 400

    const onKey = (e: KeyboardEvent) => {
      if (isEditable(document.activeElement)) { buf = ''; return }
      if (e.ctrlKey || e.metaKey) return
      const now = performance.now()
      if (now - last > MAX_GAP) buf = ''
      last = now

      // Scanners end a code with Enter (sometimes keypad Enter, sometimes Tab).
      if (e.key === 'Enter' || e.key === 'Tab' || e.code === 'NumpadEnter') {
        const code = cleanCode(buf)
        buf = ''
        if (code.length >= 6) {
          e.preventDefault()
          cb.current(code)
        }
        return
      }
      const ch = keyChar(e)
      if (ch) {
        buf += ch
        typing.current?.(buf)
      }
    }

    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [enabled])
}

/**
 * The character a key press stands for. Safari can report a scanner's keys with
 * `key: "Unidentified"`, which silently dropped every character; the physical `code`
 * (Digit4, Numpad4, KeyA) still says which key it was.
 */
function keyChar(e: KeyboardEvent): string {
  if (e.key && e.key.length === 1) return e.key
  const m = /^(?:Digit|Numpad)(\d)$/.exec(e.code) ?? /^Key([A-Z])$/.exec(e.code)
  if (!m) return ''
  return e.shiftKey ? m[1] : m[1].toLowerCase()
}
